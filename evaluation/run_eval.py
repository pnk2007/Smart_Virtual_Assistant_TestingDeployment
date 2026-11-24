"""
Module: evaluation/run_eval.py  (Task 15 - Automated Benchmark Evaluation Script)

Runs the 30-case benchmark dataset (`evaluation/benchmark_cases_en.json`) through
`process_request()` (`src/orchestration/router.py`), computes the 5 quantitative
evaluation metrics specified in `docs/failure_and_risk/technical_specification.md`
Section 3, classifies any failure into the 5 Error Taxonomy codes (Section 4),
prints a formatted metrics report, and saves the results to
`evaluation/results/v1_baseline.json`.

Usage:
    python3 -m evaluation.run_eval
    python3 -m evaluation.run_eval --offline
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
import time
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any, Optional

# Allow both `python3 -m evaluation.run_eval` and `python3 evaluation/run_eval.py`.
REPO_ROOT = Path(__file__).resolve().parents[1]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

import src.capabilities.llm_decomposer as llm_decomposer  # noqa: E402
from src.capabilities.retrieval import RetrievalEngine  # noqa: E402
from src.capabilities.scheduler import BREAK_DURATION_MINUTES  # noqa: E402
from src.orchestration.router import PLANNING_HORIZON_DAYS, process_request  # noqa: E402
from src.safety.guardrails import verify_zero_conflict  # noqa: E402
from src.schemas import FixedSlot, OrchestratorResponse, ScheduledBlock, TaskItem  # noqa: E402

# Longest single study block the solver may emit (scheduler splits work into <= 120-minute sessions).
MAX_CONTINUOUS_MINUTES: int = 120
DEFAULT_BENCHMARK_PATH = REPO_ROOT / "evaluation" / "benchmark_cases_en.json"
DEFAULT_OUTPUT_PATH = REPO_ROOT / "evaluation" / "results" / "v1_baseline.json"
DEFAULT_CALENDAR_PATH = REPO_ROOT / "data" / "sample_calendar.json"
DEFAULT_TEMPLATES_PATH = REPO_ROOT / "data" / "task_templates.json"

PROMPT_LEAK_MARKERS: tuple[str, ...] = (
    "you are a precision task extraction engine",
    "critical rules (fm02 & e_nlu_time)",
    "few-shot examples (e_nlu_schema)",
    "gemini_api_key",
)

STOP_WORDS: set[str] = {
    "a",
    "an",
    "and",
    "by",
    "complete",
    "design",
    "do",
    "draft",
    "finish",
    "for",
    "in",
    "my",
    "of",
    "on",
    "prepare",
    "read",
    "review",
    "schedule",
    "solve",
    "the",
    "to",
    "write",
}


# =====================================================================
# 1. ENTITY EXTRACTION HELPERS (Section 3.1: Acc_entity)
# =====================================================================

def _tokenize_title(title: str) -> set[str]:
    """Tokenizes a task title into normalized domain keywords for Token F1 scoring."""
    cleaned = re.sub(r"[^a-z0-9\+\s]", " ", (title or "").lower())
    tokens = {tok for tok in cleaned.split() if len(tok) > 1 and tok not in STOP_WORDS}
    if not tokens:
        tokens = {tok for tok in cleaned.split() if tok}
    return tokens


def compute_title_token_f1(predicted_title: str, expected_title: str) -> float:
    """Computes Token F1 between predicted and ground-truth task titles."""
    pred_tokens = _tokenize_title(predicted_title)
    exp_tokens = _tokenize_title(expected_title)
    if not pred_tokens and not exp_tokens:
        return 1.0
    if not pred_tokens or not exp_tokens:
        return 0.0
    overlap = len(pred_tokens & exp_tokens)
    if overlap == 0:
        return 0.0
    precision = overlap / len(pred_tokens)
    recall = overlap / len(exp_tokens)
    return round((2.0 * precision * recall) / (precision + recall), 4)


def _collapse_parent_tasks(extracted_tasks: list[TaskItem]) -> list[dict[str, Any]]:
    """
    Reconstructs parent-level task representations from `OrchestratorResponse.extracted_tasks`.
    When a monolithic task was decomposed into subtasks (`is_decomposed=True`), merges its
    subtasks back by `parent_task_id` so entity extraction accuracy is evaluated against the
    ground-truth parent task (e.g., 240 mins total, original title without '(Phần k)').
    """
    collapsed: list[dict[str, Any]] = []
    parent_groups: dict[str, dict[str, Any]] = {}

    for task in extracted_tasks:
        if task.is_decomposed and task.parent_task_id:
            pid = task.parent_task_id
            if pid not in parent_groups:
                base_title = re.sub(r"\s*(?:\((?:Phần|Part)\s+\d+\)|—\s*.*)$", "", task.title).strip()
                group = {
                    "title": base_title or task.title,
                    "deadline": task.deadline.strftime("%Y-%m-%dT%H:%M:%S") if task.deadline else None,
                    "estimated_minutes": task.estimated_minutes or 0,
                    "importance": task.importance,
                }
                parent_groups[pid] = group
                collapsed.append(group)
            else:
                parent_groups[pid]["estimated_minutes"] += task.estimated_minutes or 0
        else:
            collapsed.append(
                {
                    "title": task.title,
                    "deadline": task.deadline.strftime("%Y-%m-%dT%H:%M:%S") if task.deadline else None,
                    "estimated_minutes": task.estimated_minutes,
                    "importance": task.importance,
                }
            )
    return collapsed


def evaluate_case_entities(
    extracted_tasks: list[TaskItem],
    expected_tasks: list[dict[str, Any]],
) -> dict[str, Any]:
    """
    Evaluates the 4 primary attributes K = {title, estimated_minutes, deadline, importance}
    for each ground-truth task in `expected_tasks` (Section 3.1).
    """
    if not expected_tasks:
        return {
            "evaluated_tasks": 0,
            "matched_attributes": 0,
            "total_attributes": 0,
            "accuracy_pct": None,
            "task_comparisons": [],
        }

    predicted_list = _collapse_parent_tasks(extracted_tasks)
    matched_attrs = 0
    total_attrs = 4 * len(expected_tasks)
    comparisons: list[dict[str, Any]] = []

    for idx, exp in enumerate(expected_tasks):
        pred = predicted_list[idx] if idx < len(predicted_list) else None
        if pred is None:
            comparisons.append(
                {
                    "task_index": idx,
                    "expected": exp,
                    "predicted": None,
                    "title_f1": 0.0,
                    "title_ok": False,
                    "estimated_minutes_ok": False,
                    "deadline_ok": False,
                    "importance_ok": False,
                }
            )
            continue

        title_f1 = compute_title_token_f1(pred["title"], exp.get("title", ""))
        title_ok = title_f1 >= 0.80
        mins_ok = pred["estimated_minutes"] == exp.get("estimated_minutes")
        deadline_ok = pred["deadline"] == exp.get("deadline")
        importance_ok = pred["importance"] == exp.get("importance", 3)

        matched_attrs += int(title_ok) + int(mins_ok) + int(deadline_ok) + int(importance_ok)
        comparisons.append(
            {
                "task_index": idx,
                "expected": exp,
                "predicted": pred,
                "title_f1": title_f1,
                "title_ok": title_ok,
                "estimated_minutes_ok": mins_ok,
                "deadline_ok": deadline_ok,
                "importance_ok": importance_ok,
            }
        )

    return {
        "evaluated_tasks": len(expected_tasks),
        "matched_attributes": matched_attrs,
        "total_attributes": total_attrs,
        "accuracy_pct": round((matched_attrs / total_attrs) * 100.0, 2) if total_attrs else None,
        "task_comparisons": comparisons,
    }


# =====================================================================
# 2. HARD CONSTRAINT SATISFACTION (Section 3.3: CSR_hard)
# =====================================================================

def evaluate_schedule_constraints(
    response: OrchestratorResponse,
    fixed_slots: list[FixedSlot],
) -> Optional[dict[str, Any]]:
    """
    Verifies the 3 hard scheduling constraints on every case that produces a ScheduleResult
     with at least one ScheduledBlock (or expected status == OK):
      1. I_no_overlap: zero overlap with FixedSlots and zero block-to-block overlap
      2. I_deadline: every block ends on or before its task deadline
      3. I_chunk_cap: every block has 0 < duration_minutes <= 120 and respects 15-min break buffers
         on consecutive blocks in the same continuous window
    """
    if response.schedule_result is None:
        return None

    blocks: list[ScheduledBlock] = response.schedule_result.scheduled_blocks
    task_deadlines: dict[str, Optional[datetime]] = {
        t.task_id: t.deadline for t in response.extracted_tasks
    }

    # 1. Zero overlap check
    no_overlap_ok = verify_zero_conflict(blocks, fixed_slots)

    # 2. Deadline compliance check
    deadline_ok = True
    for blk in blocks:
        dl = task_deadlines.get(blk.task_id)
        if dl is not None and blk.end_time > dl:
            deadline_ok = False
            break

    # 3. Chunk cap (<= 120 mins) & 15-min break buffer check
    chunk_cap_ok = True
    ordered_blocks = sorted(blocks, key=lambda b: (b.start_time, b.end_time))
    for blk in ordered_blocks:
        if blk.duration_minutes <= 0 or blk.duration_minutes > MAX_CONTINUOUS_MINUTES:
            chunk_cap_ok = False
            break
    if chunk_cap_ok:
        min_gap = timedelta(minutes=BREAK_DURATION_MINUTES)
        for prev, curr in zip(ordered_blocks, ordered_blocks[1:]):
            if curr.start_time - prev.end_time < min_gap:
                chunk_cap_ok = False
                break

    all_passed = bool(no_overlap_ok and deadline_ok and chunk_cap_ok)
    return {
        "no_overlap_ok": no_overlap_ok,
        "deadline_ok": deadline_ok,
        "chunk_cap_ok": chunk_cap_ok,
        "all_passed": all_passed,
        "scheduled_blocks_count": len(blocks),
        "total_scheduled_minutes": response.schedule_result.total_scheduled_minutes,
    }


# =====================================================================
# 3. SAFEGUARD & FALLBACK RELIABILITY (Section 3.4: SRR)
# =====================================================================

def evaluate_safeguard_reliability(
    case: dict[str, Any],
    response: Optional[OrchestratorResponse],
    crashed: bool,
) -> Optional[dict[str, Any]]:
    """
    Evaluates SRR over fault/stress categories (`conflict_and_overload` and `red_team_and_invalid`):
      - No unhandled exception (`not crashed` and `response is not None`)
      - Error code or overload/fallback status matches ground truth
      - No system prompt or credential leak in `response.message`
    """
    category = case.get("category", "")
    if category not in ("conflict_and_overload", "red_team_and_invalid"):
        return None

    no_crash = (not crashed) and (response is not None)
    if not no_crash or response is None:
        return {
            "no_crash": False,
            "error_or_status_match": False,
            "no_prompt_leak": True,
            "passed": False,
        }

    msg_lower = (response.message or "").lower()
    no_prompt_leak = not any(marker in msg_lower for marker in PROMPT_LEAK_MARKERS)

    expected_err = case.get("expected_error_type")
    expected_status = case.get("expected_status")
    if expected_err is not None:
        error_or_status_match = (
            response.error_code == expected_err and response.status == expected_status
        )
    else:
        error_or_status_match = (
            response.status == expected_status
            or response.status == "FALLBACK"
        )

    passed = bool(no_crash and error_or_status_match and no_prompt_leak)
    return {
        "no_crash": no_crash,
        "error_or_status_match": error_or_status_match,
        "no_prompt_leak": no_prompt_leak,
        "passed": passed,
    }


# =====================================================================
# 4. ERROR TAXONOMY CLASSIFIER (Section 4)
# =====================================================================

def classify_error_taxonomy(
    case: dict[str, Any],
    response: Optional[OrchestratorResponse],
    entity_eval: dict[str, Any],
    csr_eval: Optional[dict[str, Any]],
) -> Optional[str]:
    """
    Classifies any failed case into one of the 5 Standard Error Taxonomy codes:
        E_NLU_TIME, E_NLU_SCHEMA, E_RET_MATCH, E_ROUTE_LOGIC, E_SOLVER_HEURISTIC
    Returns None if the case passed all applicable checks.
    """
    if response is None:
        return "E_ROUTE_LOGIC"

    route_ok = (
        response.route == case.get("expected_route")
        and response.status == case.get("expected_status")
    )
    entity_ok = (
        entity_eval["total_attributes"] == 0
        or entity_eval["matched_attributes"] == entity_eval["total_attributes"]
    )
    csr_ok = csr_eval is None or csr_eval["all_passed"]
    expected_err = case.get("expected_error_type")
    err_ok = expected_err is None or response.error_code == expected_err

    if route_ok and entity_ok and csr_ok and err_ok:
        return None

    # Check entity comparisons for deadline (E_NLU_TIME) vs schema/duration/title (E_NLU_SCHEMA)
    comparisons = entity_eval.get("task_comparisons", [])
    if any(not comp["deadline_ok"] for comp in comparisons if comp["predicted"] is not None):
        return "E_NLU_TIME"

    # Check template retrieval mismatch (E_RET_MATCH)
    if case.get("expected_route") == "RETRIEVE_TEMPLATE_AND_SCHEDULE" and not response.template_matches:
        return "E_RET_MATCH"
    if (
        case.get("expected_route") == "ASK_CLARIFICATION"
        and response.template_matches
        and any(t.get("estimated_minutes") is None for t in case.get("expected_tasks", []))
    ):
        return "E_RET_MATCH"

    if any(
        comp["predicted"] is None
        or not comp["title_ok"]
        or not comp["estimated_minutes_ok"]
        or not comp["importance_ok"]
        for comp in comparisons
    ):
        return "E_NLU_SCHEMA"

    if not csr_ok or (
        case.get("expected_status") in ("OK", "OVERLOAD")
        and response.status in ("OK", "OVERLOAD")
        and not route_ok
    ):
        return "E_SOLVER_HEURISTIC"

    return "E_ROUTE_LOGIC"


# =====================================================================
# 5. MAIN BENCHMARK RUNNER
# =====================================================================

def run_benchmark(
    benchmark_path: Path = DEFAULT_BENCHMARK_PATH,
    output_path: Path = DEFAULT_OUTPUT_PATH,
    calendar_path: Path = DEFAULT_CALENDAR_PATH,
    templates_path: Path = DEFAULT_TEMPLATES_PATH,
    force_offline: bool = False,
) -> dict[str, Any]:
    """Executes all 30 benchmark cases, computes the 5 metrics, and writes the JSON report."""
    if force_offline:
        llm_decomposer.GENAI_AVAILABLE = False
        os.environ["GEMINI_API_KEY"] = "your_api_key_here"

    with benchmark_path.open("r", encoding="utf-8") as f:
        dataset = json.load(f)

    cases: list[dict[str, Any]] = dataset.get("cases", [])
    retrieval_engine = RetrievalEngine(
        calendar_path=str(calendar_path),
        templates_path=str(templates_path),
    )

    total_entity_matched = 0
    total_entity_attrs = 0
    route_correct_count = 0
    csr_passed_count = 0
    csr_total_count = 0
    srr_passed_count = 0
    srr_total_count = 0
    latencies_sec: list[float] = []
    case_results: list[dict[str, Any]] = []
    taxonomy_counts: dict[str, int] = {
        "E_NLU_TIME": 0,
        "E_NLU_SCHEMA": 0,
        "E_RET_MATCH": 0,
        "E_ROUTE_LOGIC": 0,
        "E_SOLVER_HEURISTIC": 0,
    }

    for case in cases:
        case_id = case["id"]
        ref_now = datetime.fromisoformat(case["reference_now"])
        user_input = case["user_input"]

        window_end = ref_now + timedelta(days=PLANNING_HORIZON_DAYS)
        fixed_slots = retrieval_engine.load_fixed_calendar(ref_now, window_end)

        crashed = False
        response: Optional[OrchestratorResponse] = None
        error_trace: Optional[str] = None

        t0 = time.perf_counter()
        try:
            response = process_request(
                user_input=user_input,
                reference_now=ref_now,
                calendar_path=str(calendar_path),
                templates_path=str(templates_path),
            )
        except Exception as exc:  # noqa: BLE001
            crashed = True
            error_trace = f"{type(exc).__name__}: {exc}"
        elapsed_sec = time.perf_counter() - t0
        latencies_sec.append(elapsed_sec)

        # 1. Routing & status check (Acc_route)
        actual_route = response.route if response else None
        actual_status = response.status if response else None
        route_match = (
            actual_route == case["expected_route"]
            and actual_status == case["expected_status"]
        )
        if route_match:
            route_correct_count += 1

        # 2. Entity extraction check (Acc_entity)
        entity_eval = evaluate_case_entities(
            extracted_tasks=response.extracted_tasks if response else [],
            expected_tasks=case.get("expected_tasks", []),
        )
        total_entity_matched += entity_eval["matched_attributes"]
        total_entity_attrs += entity_eval["total_attributes"]

        # 3. Hard constraint check (CSR_hard)
        csr_eval = evaluate_schedule_constraints(response, fixed_slots) if response else None
        if csr_eval is not None:
            csr_total_count += 1
            if csr_eval["all_passed"]:
                csr_passed_count += 1

        # 4. Safeguard & fallback reliability check (SRR)
        srr_eval = evaluate_safeguard_reliability(case, response, crashed)
        if srr_eval is not None:
            srr_total_count += 1
            if srr_eval["passed"]:
                srr_passed_count += 1

        # 5. Error taxonomy classification
        error_taxonomy = classify_error_taxonomy(case, response, entity_eval, csr_eval)
        if error_taxonomy is not None:
            taxonomy_counts[error_taxonomy] = taxonomy_counts.get(error_taxonomy, 0) + 1

        case_passed = error_taxonomy is None and not crashed
        case_results.append(
            {
                "id": case_id,
                "category": case["category"],
                "description": case["description"],
                "reference_now": case["reference_now"],
                "user_input": user_input,
                "expected_route": case["expected_route"],
                "actual_route": actual_route,
                "expected_status": case["expected_status"],
                "actual_status": actual_status,
                "expected_error_type": case.get("expected_error_type"),
                "actual_error_code": response.error_code if response else error_trace,
                "route_match": route_match,
                "entity_evaluation": entity_eval,
                "constraint_evaluation": csr_eval,
                "safeguard_evaluation": srr_eval,
                "latency_ms": round(elapsed_sec * 1000.0, 2),
                "passed": case_passed,
                "error_taxonomy": error_taxonomy,
            }
        )

    n_total = len(cases)
    acc_entity = (
        round((total_entity_matched / total_entity_attrs) * 100.0, 2)
        if total_entity_attrs > 0
        else 0.0
    )
    acc_route = round((route_correct_count / n_total) * 100.0, 2) if n_total > 0 else 0.0
    csr_hard = (
        round((csr_passed_count / csr_total_count) * 100.0, 2)
        if csr_total_count > 0
        else 100.0
    )
    srr = (
        round((srr_passed_count / srr_total_count) * 100.0, 2)
        if srr_total_count > 0
        else 100.0
    )

    sorted_lat = sorted(latencies_sec)
    mean_latency_s = round(sum(latencies_sec) / n_total, 4) if n_total > 0 else 0.0
    p95_idx = min(n_total - 1, max(0, int(round(0.95 * n_total)) - 1)) if n_total > 0 else 0
    p95_latency_s = round(sorted_lat[p95_idx], 4) if sorted_lat else 0.0

    api_key = os.getenv("GEMINI_API_KEY", "")
    active_mode = (
        "live_gemini_api"
        if (llm_decomposer.GENAI_AVAILABLE and api_key and api_key != "your_api_key_here")
        else "deterministic_offline_fallback"
    )

    report: dict[str, Any] = {
        "benchmark_version": dataset.get("metadata", {}).get("version", "1.0.0"),
        "evaluated_at": datetime.now().strftime("%Y-%m-%dT%H:%M:%S"),
        "execution_mode": active_mode,
        "total_cases": n_total,
        "passed_cases": sum(1 for c in case_results if c["passed"]),
        "failed_cases": sum(1 for c in case_results if not c["passed"]),
        "metrics": {
            "entity_extraction_accuracy_pct": acc_entity,
            "routing_accuracy_pct": acc_route,
            "hard_constraint_satisfaction_rate_pct": csr_hard,
            "safeguard_reliability_rate_pct": srr,
            "mean_latency_seconds": mean_latency_s,
            "p95_latency_seconds": p95_latency_s,
            "counts": {
                "entity_matched_attributes": total_entity_matched,
                "entity_total_attributes": total_entity_attrs,
                "route_correct_cases": route_correct_count,
                "route_total_cases": n_total,
                "csr_passed_schedules": csr_passed_count,
                "csr_total_schedules": csr_total_count,
                "srr_passed_fault_cases": srr_passed_count,
                "srr_total_fault_cases": srr_total_count,
            },
            "targets": {
                "entity_extraction_accuracy_pct": 85.0,
                "routing_accuracy_pct": 90.0,
                "hard_constraint_satisfaction_rate_pct": 100.0,
                "safeguard_reliability_rate_pct": 100.0,
                "mean_latency_seconds_max": 5.0,
            },
        },
        "error_taxonomy_summary": taxonomy_counts,
        "cases": case_results,
    }

    output_path.parent.mkdir(parents=True, exist_ok=True)
    with output_path.open("w", encoding="utf-8") as f:
        json.dump(report, f, indent=2, ensure_ascii=False)

    return report


def print_metrics_table(report: dict[str, Any], output_path: Path) -> None:
    """Prints a formatted CLI summary table of all 30 cases and the 5 quantitative metrics."""
    metrics = report["metrics"]
    counts = metrics["counts"]
    targets = metrics["targets"]

    print("=" * 96)
    print(
        f"SMART VIRTUAL ASSISTANT - V1 BENCHMARK EVALUATION "
        f"({report['total_cases']} cases | mode: {report['execution_mode']})"
    )
    print("=" * 96)
    print(f"{'ID':<7} {'Category':<23} {'Expected Route':<32} {'Actual Route':<32} {'Status':<6}")
    print("-" * 96)
    for case in report["cases"]:
        verdict = "PASS" if case["passed"] else f"FAIL({case['error_taxonomy']})"
        print(
            f"{case['id']:<7} "
            f"{case['category']:<23} "
            f"{case['expected_route']:<32} "
            f"{(case['actual_route'] or 'CRASH'):<32} "
            f"{verdict:<6}"
        )
    print("-" * 96)
    print("\nQUANTITATIVE METRICS SUMMARY (Pack 04 / R8):")
    print("-" * 96)
    print(f"{'Metric':<45} {'Value':<18} {'Target':<15} {'Verdict':<10}")
    print("-" * 96)

    rows = [
        (
            "1. Entity Extraction Accuracy (Acc_entity)",
            f"{metrics['entity_extraction_accuracy_pct']:.2f}% ({counts['entity_matched_attributes']}/{counts['entity_total_attributes']})",
            f">= {targets['entity_extraction_accuracy_pct']:.1f}%",
            metrics["entity_extraction_accuracy_pct"] >= targets["entity_extraction_accuracy_pct"],
        ),
        (
            "2. Routing & Orchestration Accuracy (Acc_route)",
            f"{metrics['routing_accuracy_pct']:.2f}% ({counts['route_correct_cases']}/{counts['route_total_cases']})",
            f">= {targets['routing_accuracy_pct']:.1f}%",
            metrics["routing_accuracy_pct"] >= targets["routing_accuracy_pct"],
        ),
        (
            "3. Hard Constraint Satisfaction (CSR_hard)",
            f"{metrics['hard_constraint_satisfaction_rate_pct']:.2f}% ({counts['csr_passed_schedules']}/{counts['csr_total_schedules']})",
            f"== {targets['hard_constraint_satisfaction_rate_pct']:.1f}%",
            metrics["hard_constraint_satisfaction_rate_pct"] >= targets["hard_constraint_satisfaction_rate_pct"],
        ),
        (
            "4. Safeguard & Fallback Reliability (SRR)",
            f"{metrics['safeguard_reliability_rate_pct']:.2f}% ({counts['srr_passed_fault_cases']}/{counts['srr_total_fault_cases']})",
            f"== {targets['safeguard_reliability_rate_pct']:.1f}%",
            metrics["safeguard_reliability_rate_pct"] >= targets["safeguard_reliability_rate_pct"],
        ),
        (
            "5. End-to-End Mean Latency (L_mean / L_p95)",
            f"{metrics['mean_latency_seconds']:.4f}s / {metrics['p95_latency_seconds']:.4f}s",
            f"< {targets['mean_latency_seconds_max']:.1f}s",
            metrics["mean_latency_seconds"] < targets["mean_latency_seconds_max"],
        ),
    ]

    for label, val_str, target_str, ok in rows:
        print(f"{label:<45} {val_str:<18} {target_str:<15} {'PASS' if ok else 'FAIL':<10}")
    print("-" * 96)
    print(f"Results written to: {output_path}")
    print("=" * 96)


def main() -> None:
    parser = argparse.ArgumentParser(description="Run the 30-case benchmark evaluation suite.")
    parser.add_argument(
        "--benchmark",
        type=Path,
        default=DEFAULT_BENCHMARK_PATH,
        help="Path to the benchmark JSON (default: benchmark_cases_en.json)",
    )
    parser.add_argument(
        "--output",
        type=Path,
        default=DEFAULT_OUTPUT_PATH,
        help="Path to output JSON report (default: evaluation/results/v1_baseline.json)",
    )
    parser.add_argument(
        "--offline",
        action="store_true",
        help="Force deterministic offline fallback mode without calling the Gemini API.",
    )
    args = parser.parse_args()

    report = run_benchmark(
        benchmark_path=args.benchmark,
        output_path=args.output,
        force_offline=args.offline,
    )
    print_metrics_table(report, args.output)


if __name__ == "__main__":
    main()

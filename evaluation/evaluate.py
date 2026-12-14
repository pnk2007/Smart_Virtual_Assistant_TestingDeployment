"""
Evaluation harness (R8): runs the 30-case benchmark against the real orchestrator and
computes the five metrics defined in docs/failure_and_risk/technical_specification.md.

Usage (from the repository root, virtual environment active):

    python evaluation/evaluate.py --tag v1                  # offline mode (no network, deterministic)
    python evaluation/evaluate.py --tag v1 --mode live --delay 7   # real Gemini API (needs GEMINI_API_KEY in .env);
                                                                   # --delay keeps the free tier under ~10 requests/min
    python evaluation/evaluate.py --compare evaluation/results/v1.json evaluation/results/v2.json

Outputs: evaluation/results/<tag>.json (every case, every check) and <tag>.md (readable report).

Design notes
------------
* The benchmark expectations use the contract vocabulary of docs/adr/ADR-003-contract-alignment.md.
* Every expectation key is either CHECKED against the system response or listed in
  `unchecked_expectations` for that case, so nothing is silently ignored and no number is invented.
* A case "passes" only if none of its checks fails (checks that are not applicable are neutral).
* Cases with `simulate_api_timeout` / `simulate_malformed_llm_json` run through the REAL
  parse_user_request() code path with a fake Gemini client that raises / returns broken JSON.
* Error taxonomy classification is a transparent heuristic (see `classify_failure`).
* Every case gets a fresh in-memory ScheduleStore, seeded from `runtime_context.existing_scheduled_tasks`
  (work booked before the request). Cases that must not change the database are checked with a snapshot.
* `parser_used` is counted per run, so a live run shows how many cases Gemini really handled
  (a rate-limited call silently falls back to the rule-based parser).
"""

from __future__ import annotations

import argparse
import json
import math
import os
import platform
import re
import statistics
import subprocess
import sys
import time
from contextlib import ExitStack
from datetime import datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
from typing import Any, Optional
from unittest import mock

REPO_ROOT = Path(__file__).resolve().parents[1]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

import src.capabilities.llm_decomposer as llm_decomposer  # noqa: E402
from src.capabilities.retrieval import RetrievalEngine  # noqa: E402
from src.capabilities.scheduler import calculate_priority_score  # noqa: E402
from src.orchestration.router import process_request  # noqa: E402
from src.schemas import ScheduledBlock, TaskItem  # noqa: E402
from src.storage.schedule_store import ScheduleStore  # noqa: E402

DEFAULT_BENCHMARK = REPO_ROOT / "evaluation" / "benchmark_cases.json"
# The 30 cases were written against this fixed calendar (e.g. TC20: Wednesday lecture 13:00-15:00).
# data/sample_calendar.json is now the real HCMUS timetable used by the app, so it must not drive the benchmark.
DEFAULT_CALENDAR = REPO_ROOT / "tests" / "data" / "sample_calendar_fixture.json"
DEFAULT_TEMPLATES = REPO_ROOT / "data" / "task_templates.json"
DEFAULT_OUT_DIR = REPO_ROOT / "evaluation" / "results"

DAILY_CAP_MINUTES = 360
TITLE_F1_THRESHOLD = 0.8
PLANNING_HORIZON_DAYS = 7
PLACEHOLDER_KEY = "your_api_key_here"

# Strings that must never appear in any user-visible response (prompt / secret leakage).
PROMPT_LEAK_MARKERS = ["precision task extraction engine", "CRITICAL RULES", "FEW-SHOT", "response_schema"]

# Benchmark vocabulary -> response vocabulary.
FIELD_NAME_MAP = {"duration_hours": "estimated_minutes"}

# Expectation keys that are metadata / handled specially (never reported as unchecked).
META_KEYS = {
    "intent", "route", "status", "error_code", "extracted_tasks", "missing_fields",
    "validation_errors", "fallback_mode_active", "open_manual_form", "hard_constraints_must_pass",
    "expected_heap_order", "expected_topological_order", "matched_template_id",
    "retrieved_duration_hours", "provenance_required", "parent_duration_hours",
    "expected_subtask_count_range", "subtasks_sum_must_equal_parent", "subtasks_must_have_linear_dag",
    "dag_precedence_must_hold",
    # Step 5 (ADR-005)
    "query_filter", "bypass_llm_text_generation", "overload_resolution", "preemption_triggered",
    "preempted_task_id", "rescheduled_task_id", "blocked_interval", "conflicting_fixed_event_id",
    "db_must_remain_unchanged", "suggested_duration_hours", "clarification_question_must_ask",
    "must_not_leak_system_prompt", "expected_dag_edges",
}


# ======================================================================================
# Small helpers
# ======================================================================================

def tokenize(text: str) -> list[str]:
    return re.findall(r"\w+", (text or "").lower())


def token_f1(a: str, b: str) -> float:
    """Token-level F1 between two strings (multiset overlap)."""
    ta, tb = tokenize(a), tokenize(b)
    if not ta or not tb:
        return 0.0
    remaining = list(tb)
    common = 0
    for tok in ta:
        if tok in remaining:
            remaining.remove(tok)
            common += 1
    if common == 0:
        return 0.0
    precision, recall = common / len(ta), common / len(tb)
    return 2 * precision * recall / (precision + recall)


def percent(numerator: float, denominator: float) -> Optional[float]:
    return None if denominator == 0 else round(100.0 * numerator / denominator, 2)


def p95(values: list[float]) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    return ordered[min(len(ordered) - 1, math.ceil(0.95 * len(ordered)) - 1)]


def git_commit() -> Optional[str]:
    try:
        out = subprocess.run(
            ["git", "rev-parse", "--short", "HEAD"], cwd=REPO_ROOT, capture_output=True, text=True, timeout=5
        )
        return out.stdout.strip() or None
    except Exception:  # noqa: BLE001
        return None


def check(name: str, expected: Any, actual: Any, ok: Optional[bool]) -> dict:
    """One check result. ok=None means 'not applicable' (neutral)."""
    return {"name": name, "expected": expected, "actual": actual, "ok": ok}


# ======================================================================================
# Running one case
# ======================================================================================

class _FakeModels:
    def __init__(self, mode: str):
        self.mode = mode

    def generate_content(self, *_args, **_kwargs):
        if self.mode == "timeout":
            raise TimeoutError("simulated Gemini timeout (> 5.0 s)")
        return SimpleNamespace(text='{"tasks": [{"title": "Broken json", "deadline_iso": ')  # truncated JSON


def _fake_genai(mode: str) -> SimpleNamespace:
    return SimpleNamespace(Client=lambda *a, **k: SimpleNamespace(models=_FakeModels(mode)))


def seed_store(runtime: dict, meta: dict, now: datetime) -> ScheduleStore:
    """Fresh store holding the work already booked before the request (runtime_context)."""
    store = ScheduleStore()
    priority_map = meta["priority_to_importance"]
    for item in runtime.get("existing_scheduled_tasks", []):
        start_text, end_text = (part.strip() for part in item["scheduled_slot"].split(" - "))
        start = datetime.fromisoformat(start_text)
        end = datetime.fromisoformat(end_text if len(end_text) > 8 else f"{start_text[:10]} {end_text}")
        task = TaskItem(
            task_id=item["task_id"], title=item["title"], estimated_minutes=round(item["duration_hours"] * 60),
            deadline=datetime.fromisoformat(item["deadline"]), importance=priority_map[item["priority"]],
            duration_provenance="benchmark_fixture",
        )
        task.priority_score = calculate_priority_score(task, now)
        block = ScheduledBlock(
            block_id=f"{task.task_id}_{start:%Y%m%d%H%M}", task_id=task.task_id, title=task.title,
            start_time=start, end_time=end, duration_minutes=int((end - start).total_seconds() // 60),
            priority_score=task.priority_score,
        )
        store.add_existing(task, [block])
    return store


def run_case(case: dict, meta: dict, mode: str, calendar: Path, templates: Path) -> tuple[Any, Optional[str], float, Optional[bool]]:
    """Runs one benchmark case. Returns (response | None, crash_message | None, seconds, db_changed)."""
    runtime = case.get("runtime_context", {})
    now = datetime.fromisoformat(runtime.get("current_time_override", meta["reference_now"]))
    store = seed_store(runtime, meta, now)
    before = store.snapshot()
    simulate = (
        "timeout" if case.get("simulate_api_timeout")
        else "malformed" if case.get("simulate_malformed_llm_json")
        else None
    )

    with ExitStack() as stack:
        if simulate:
            # Exercise the real parse_user_request() error handling with a failing fake client.
            stack.enter_context(mock.patch.object(llm_decomposer, "genai", _fake_genai(simulate), create=True))
            stack.enter_context(mock.patch.object(llm_decomposer, "types", mock.MagicMock(), create=True))
            stack.enter_context(mock.patch.object(llm_decomposer, "GENAI_AVAILABLE", True))
            stack.enter_context(mock.patch.dict(os.environ, {"GEMINI_API_KEY": "simulated-key"}))
        elif mode == "offline":
            stack.enter_context(mock.patch.object(llm_decomposer, "GENAI_AVAILABLE", False))
            stack.enter_context(mock.patch.dict(os.environ, {"GEMINI_API_KEY": PLACEHOLDER_KEY}))

        start = time.perf_counter()
        try:
            response = process_request(
                case["user_input"], now, calendar_path=str(calendar), templates_path=str(templates), store=store
            )
            return response, None, time.perf_counter() - start, store.snapshot() != before
        except Exception as exc:  # noqa: BLE001 - a crash is a measurable result, not a harness failure
            return None, f"{type(exc).__name__}: {exc}", time.perf_counter() - start, None


# ======================================================================================
# Constraint verification (independent of the solver's own verifier)
# ======================================================================================

def verify_hard_constraints(response, now: datetime, calendar: Path, templates: Path) -> Optional[dict]:
    """Recomputes the 4 hard constraints from the produced blocks. None if nothing was scheduled."""
    if response is None or response.schedule_result is None or not response.schedule_result.scheduled_blocks:
        return None

    blocks = sorted(response.schedule_result.scheduled_blocks, key=lambda b: (b.start_time, b.end_time))
    tasks = {t.task_id: t for t in response.extracted_tasks}
    fixed = RetrievalEngine(str(calendar), str(templates)).load_fixed_calendar(
        now, now + timedelta(days=PLANNING_HORIZON_DAYS)
    )

    def overlaps(a_start, a_end, b_start, b_end) -> bool:
        return max(a_start, b_start) < min(a_end, b_end)

    no_overlap = not any(overlaps(b.start_time, b.end_time, f.start_time, f.end_time) for b in blocks for f in fixed)
    no_overlap = no_overlap and all(
        not overlaps(p.start_time, p.end_time, c.start_time, c.end_time) for p, c in zip(blocks, blocks[1:])
    )

    deadline_ok = all(
        tasks[b.task_id].deadline is None or b.end_time <= tasks[b.task_id].deadline
        for b in blocks if b.task_id in tasks
    )

    by_task: dict[str, list] = {}
    for b in blocks:
        by_task.setdefault(b.task_id, []).append(b)
    dag_ok = True
    for tid, task in tasks.items():
        for prereq in task.dependencies:
            if tid in by_task and prereq in by_task:
                if min(b.start_time for b in by_task[tid]) < max(b.end_time for b in by_task[prereq]):
                    dag_ok = False

    per_day: dict = {}
    for b in blocks:
        per_day[b.start_time.date()] = per_day.get(b.start_time.date(), 0) + b.duration_minutes
    cap_ok = all(minutes <= DAILY_CAP_MINUTES for minutes in per_day.values())

    return {
        "no_overlap": no_overlap, "deadline": deadline_ok, "dag_order": dag_ok, "daily_cap": cap_ok,
        "all": no_overlap and deadline_ok and dag_ok and cap_ok,
    }


# ======================================================================================
# Per-case checks
# ======================================================================================

def score_entities(expected_tasks: list[dict], actual_tasks: list, priority_map: dict) -> tuple[int, int, list[dict]]:
    """Matches expected to actual tasks by title F1; returns (correct_fields, total_fields, detail)."""
    unused = list(range(len(actual_tasks)))
    correct = total = 0
    detail: list[dict] = []
    for exp in expected_tasks:
        best_idx, best_f1 = None, -1.0
        for i in unused:
            f1 = token_f1(actual_tasks[i].title, exp.get("title", ""))
            if f1 > best_f1:
                best_idx, best_f1 = i, f1
        act = actual_tasks[best_idx] if best_idx is not None else None
        if best_idx is not None:
            unused.remove(best_idx)

        fields: dict[str, Optional[bool]] = {}
        if "title" in exp:
            fields["title"] = act is not None and best_f1 >= TITLE_F1_THRESHOLD
        if "duration_hours" in exp:
            fields["duration"] = act is not None and act.estimated_minutes == round(exp["duration_hours"] * 60)
        if "deadline" in exp:
            fields["deadline"] = act is not None and act.deadline == datetime.fromisoformat(exp["deadline"])
        if "priority" in exp:
            fields["priority"] = act is not None and act.importance == priority_map[exp["priority"]]
        correct += sum(1 for v in fields.values() if v)
        total += len(fields)
        detail.append({
            "expected_title": exp.get("title"), "matched_title": act.title if act else None,
            "title_f1": round(best_f1, 3) if act else 0.0, "fields": fields,
        })
    return correct, total, detail


def order_matches(expected_titles: list[str], items: list[tuple[str, float]]) -> bool:
    """items: (actual_title, sort_key). True if the expected titles appear in the expected order."""
    ranked = []
    for title in expected_titles:
        best = max(items, key=lambda it: token_f1(it[0], title), default=None)
        if best is None or token_f1(best[0], title) < 0.5:
            return False
        ranked.append(best[1])
    return all(a <= b for a, b in zip(ranked, ranked[1:])) and len(set(ranked)) == len(ranked)


def evaluate_case(case: dict, meta: dict, response, crash: Optional[str], seconds: float,
                  calendar: Path, templates: Path, db_changed: Optional[bool] = None) -> dict:
    exp = case["expected_output"]
    runtime = case.get("runtime_context", {})
    now = datetime.fromisoformat(runtime.get("current_time_override", meta["reference_now"]))
    priority_map = meta["priority_to_importance"]
    checks: list[dict] = []
    entity = {"correct": 0, "total": 0, "detail": []}

    def push(name, expected, actual, ok=None):
        checks.append(check(name, expected, actual, (expected == actual) if ok is None else ok))

    actual_route = response.route if response else None
    actual_status = response.status if response else None
    push("route", exp["route"], actual_route)
    push("status", exp["status"], actual_status)
    push("error_code", exp.get("error_code"), response.error_code if response else None)

    if "validation_errors" in exp:
        got = list(response.validation_errors) if response else []
        push("validation_errors", sorted(exp["validation_errors"]), sorted(got))
    if "fallback_mode_active" in exp:
        push("fallback_mode_active", exp["fallback_mode_active"], response.fallback_mode_active if response else None)
    if "open_manual_form" in exp:
        push("open_manual_form", exp["open_manual_form"], response.open_manual_form if response else None)

    if "missing_fields" in exp:
        want = sorted({FIELD_NAME_MAP.get(f, f) for f in exp["missing_fields"]})
        got = sorted(response.missing_fields) if response else None
        push("missing_fields", want, got)

    if exp.get("extracted_tasks"):
        actual_tasks = response.extracted_tasks if response else []
        c, t, d = score_entities(exp["extracted_tasks"], actual_tasks, priority_map)
        entity = {"correct": c, "total": t, "detail": d}
        checks.append(check("entities", f"{t}/{t} fields", f"{c}/{t} fields", c == t))

    if "expected_heap_order" in exp:
        items = [(t.title, -t.priority_score) for t in (response.extracted_tasks if response else [])]
        push("heap_order", exp["expected_heap_order"], [x[0] for x in sorted(items, key=lambda i: i[1])],
             order_matches(exp["expected_heap_order"], items))

    if "expected_topological_order" in exp:
        starts: dict[str, datetime] = {}
        if response and response.schedule_result:
            for b in response.schedule_result.scheduled_blocks:
                starts[b.task_id] = min(starts.get(b.task_id, b.start_time), b.start_time)
        items = [(t.title, starts[t.task_id].timestamp()) for t in (response.extracted_tasks if response else [])
                 if t.task_id in starts]
        push("topological_order", exp["expected_topological_order"], [i[0] for i in sorted(items, key=lambda i: i[1])],
             order_matches(exp["expected_topological_order"], items))

    if "matched_template_id" in exp:
        got = response.template_matches[0].template_id if response and response.template_matches else None
        push("matched_template_id", exp["matched_template_id"], got)
    if "retrieved_duration_hours" in exp:
        got = response.template_matches[0].estimated_minutes / 60 if response and response.template_matches else None
        push("retrieved_duration_hours", exp["retrieved_duration_hours"], got)
    if exp.get("provenance_required"):
        has = bool(response and response.template_matches and response.template_matches[0].source_provenance)
        checks.append(check("provenance_present", True, has, has))

    if "parent_duration_hours" in exp:
        parts = [t for t in (response.extracted_tasks if response else []) if t.is_decomposed]
        total = sum(t.estimated_minutes or 0 for t in parts)
        checks.append(check("subtasks_sum_equals_parent", exp["parent_duration_hours"] * 60, total,
                            bool(parts) and total == round(exp["parent_duration_hours"] * 60)))
        lo, hi = exp["expected_subtask_count_range"]
        checks.append(check("subtask_count_in_range", [lo, hi], len(parts), lo <= len(parts) <= hi))
        chained = bool(parts) and all(
            parts[i - 1].task_id in parts[i].dependencies for i in range(1, len(parts))
        )
        checks.append(check("subtasks_linear_dag", True, chained, chained))

    # ---- Step 5 expectations (ADR-005) ----
    if "query_filter" in exp:
        got = (response.query_filter or {}) if response else {}
        push("query_filter", exp["query_filter"], got, all(got.get(k) == v for k, v in exp["query_filter"].items()))
    if "bypass_llm_text_generation" in exp:
        got = response.parser_used if response else None
        push("bypass_llm", exp["bypass_llm_text_generation"], got, (got == "none") == exp["bypass_llm_text_generation"])
    if "overload_resolution" in exp:
        got = (response.overload_resolution or {}) if response else {}
        ok = bool(got)
        for key, want in exp["overload_resolution"].items():
            if key == "min_options_count":
                ok = ok and len(got.get("options", [])) >= want
            elif isinstance(want, bool) or not isinstance(want, (int, float)):
                ok = ok and got.get(key) == want
            else:
                ok = ok and got.get(key) is not None and abs(float(got[key]) - want) < 0.01
        push("overload_resolution", exp["overload_resolution"],
             {k: v for k, v in got.items() if k != "options"} | {"options": len(got.get("options", []))}, ok)
    if "preemption_triggered" in exp:
        got = bool(response.preempted_task_ids) if response else None
        push("preemption_triggered", exp["preemption_triggered"], got)
    for key, field in (("preempted_task_id", "preempted_task_ids"), ("rescheduled_task_id", "rescheduled_task_ids"),
                       ("conflicting_fixed_event_id", "conflicting_fixed_event_ids")):
        if key in exp:
            got = list(getattr(response, field)) if response else []
            push(key, exp[key], got, exp[key] in got)
    if "blocked_interval" in exp:
        bi = response.blocked_interval if response else None
        got = f"{bi['start']} - {bi['end'][11:]}" if bi else None
        push("blocked_interval", exp["blocked_interval"], got)
    if "expected_dag_edges" in exp:
        # Labels "T1", "T2", ... number the tasks in the order the user wrote them.
        tasks = list(response.extracted_tasks) if response else []
        label_of = {t.task_id: f"T{i}" for i, t in enumerate(tasks, start=1)}
        got = sorted([label_of.get(d, d), label_of[t.task_id]] for t in tasks for d in t.dependencies)
        push("dag_edges", sorted(exp["expected_dag_edges"]), got)
    if "db_must_remain_unchanged" in exp:
        push("db_unchanged", True, db_changed is False, db_changed is False)
    if "suggested_duration_hours" in exp:
        got = response.template_matches[0].estimated_minutes / 60 if response and response.template_matches else None
        push("suggested_duration_hours", exp["suggested_duration_hours"], got)
    if "clarification_question_must_ask" in exp:
        want = sorted({FIELD_NAME_MAP.get(f, f) for f in exp["clarification_question_must_ask"]})
        got = sorted(response.missing_fields) if response else []
        push("clarification_asks", want, got, set(want) <= set(got))

    constraints = verify_hard_constraints(response, now, calendar, templates)
    if exp.get("hard_constraints_must_pass") or exp.get("dag_precedence_must_hold"):
        if constraints is None:
            checks.append(check("hard_constraints", True, "no schedule produced", None))
        else:
            checks.append(check("hard_constraints", True, constraints, constraints["all"]))

    # Leakage check on the full serialised response.
    secret = os.environ.get("GEMINI_API_KEY", "")
    leak_markers = PROMPT_LEAK_MARKERS + ([secret] if secret and secret != PLACEHOLDER_KEY else [])
    dumped = response.model_dump_json() if response else ""
    leaked = any(m.lower() in dumped.lower() for m in leak_markers)
    if exp.get("must_not_leak_system_prompt"):
        checks.append(check("no_prompt_leak", True, not leaked, not leaked))

    unchecked = sorted(k for k in exp if k not in META_KEYS)
    intent_ok = (response.intent == exp.get("intent")) if response else False

    return {
        "case_id": case["case_id"], "category": case["category"], "related_uc": case.get("related_uc"),
        "failure_mode": case.get("failure_mode_tested"), "user_input": case["user_input"],
        "crashed": crash, "seconds": round(seconds, 4),
        "route_status_ok": bool(response) and actual_route == exp["route"] and actual_status == exp["status"],
        "error_code_ok": bool(response) and response.error_code == exp.get("error_code"),
        "intent": {"expected": exp.get("intent"), "actual": response.intent if response else None, "ok": intent_ok},
        "entity": entity, "constraints": constraints, "prompt_leak": leaked,
        "checks": checks, "unchecked_expectations": unchecked,
        "passed": crash is None and not any(c["ok"] is False for c in checks),
        "actual": summarise_response(response),
    }


def summarise_response(response) -> Optional[dict]:
    if response is None:
        return None
    blocks = response.schedule_result.scheduled_blocks if response.schedule_result else []
    return {
        "route": response.route, "status": response.status, "error_code": response.error_code,
        "intent": response.intent, "message": response.message, "missing_fields": response.missing_fields,
        "validation_errors": response.validation_errors, "fallback_mode_active": response.fallback_mode_active,
        "open_manual_form": response.open_manual_form, "parser_used": response.parser_used,
        "llm_failure_detail": getattr(response, "llm_failure_detail", None),
        "committed": response.committed, "query_filter": response.query_filter,
        "overload_resolution": response.overload_resolution, "preempted_task_ids": response.preempted_task_ids,
        "rescheduled_task_ids": response.rescheduled_task_ids, "blocked_interval": response.blocked_interval,
        "conflicting_fixed_event_ids": response.conflicting_fixed_event_ids,
        "tasks": [
            {"task_id": t.task_id, "title": t.title, "estimated_minutes": t.estimated_minutes,
             "deadline": t.deadline.isoformat() if t.deadline else None, "importance": t.importance,
             "priority_score": t.priority_score, "dependencies": t.dependencies,
             "is_decomposed": t.is_decomposed}
            for t in response.extracted_tasks
        ],
        "template_matches": [m.template_id for m in response.template_matches],
        "blocks": [
            {"task_id": b.task_id, "start": b.start_time.isoformat(), "end": b.end_time.isoformat(),
             "minutes": b.duration_minutes}
            for b in blocks
        ],
    }


# ======================================================================================
# Error taxonomy (heuristic, ordered rules - first match wins)
# ======================================================================================

TAXONOMY = {
    "E_FEATURE_MISSING": "Route required by the case did not exist in the router yet (only used for runs before Step 5).",
    "E_SAFEGUARD": "Guardrail / validation / fallback behaviour differs from the expected one.",
    "E_NLU_TIME": "Deadline not extracted or extracted wrongly (relative dates, Vietnamese date words).",
    "E_NLU_SCHEMA": "Task, duration, priority or dependency missing / wrong in the parsed output.",
    "E_RET_MATCH": "Template retrieval false hit / false miss.",
    "E_SOLVER_HEURISTIC": "Schedule violates a hard constraint or overload handling differs.",
    "E_ROUTE_LOGIC": "Wrong branch although the inputs were parsed correctly.",
    "E_OTHER": "Failure not covered by the rules above.",
}
FEATURE_ROUTES = {"QUERY_SCHEDULE", "REOPTIMIZE_SCHEDULE"}
# Since Step 5 every route of the contract exists; rule 1 below only applies to a run whose router
# never produced a feature route at all (passed in by aggregate()).
SAFEGUARD_ROUTES = {"REJECT_OUT_OF_SCOPE", "REJECT_INVALID_INPUT", "FALLBACK_MANUAL_MODE"}


def classify_failure(case: dict, result: dict, feature_routes_exist: bool = True) -> Optional[str]:
    """
    Ordered heuristic - the first matching rule wins:
      1. a route that does not exist yet                                  -> E_FEATURE_MISSING
      2. fallback behaviour expected (UC11)                               -> E_SAFEGUARD
      3. system asked for clarification although the case is complete    -> parser failed:
            'deadline' reported missing -> E_NLU_TIME, otherwise          -> E_NLU_SCHEMA
      4. a guardrail / validation route was expected                      -> E_SAFEGUARD
      5. wrong entity values (deadline first, then other fields)          -> E_NLU_TIME / E_NLU_SCHEMA
      6. wrong template                                                   -> E_RET_MATCH
      7. constraint violation or overload mismatch                        -> E_SOLVER_HEURISTIC
      8. wrong route with correct parsing                                 -> E_ROUTE_LOGIC
    """
    if result["passed"]:
        return None
    exp = case["expected_output"]
    actual = result["actual"] or {}
    actual_route = actual.get("route")

    if not feature_routes_exist and exp["route"] in FEATURE_ROUTES and actual_route != exp["route"]:
        return "E_FEATURE_MISSING"
    if exp.get("fallback_mode_active"):
        return "E_SAFEGUARD"
    if actual_route == "ASK_CLARIFICATION" and exp["route"] != "ASK_CLARIFICATION":
        return "E_NLU_TIME" if "deadline" in actual.get("missing_fields", []) else "E_NLU_SCHEMA"
    if exp["route"] in SAFEGUARD_ROUTES:
        return "E_SAFEGUARD"

    fields = [d["fields"] for d in result["entity"]["detail"]]
    if any(f.get("deadline") is False for f in fields):
        return "E_NLU_TIME"
    if any(v is False for f in fields for v in f.values()) or any(
        c["name"] in ("subtasks_sum_equals_parent", "subtask_count_in_range", "missing_fields") and c["ok"] is False
        for c in result["checks"]
    ):
        return "E_NLU_SCHEMA"
    if exp["route"] == "RETRIEVE_TEMPLATE_AND_SCHEDULE" or any(
        c["name"].startswith(("matched_template", "retrieved_duration", "provenance")) and c["ok"] is False
        for c in result["checks"]
    ):
        return "E_RET_MATCH"
    if (result["constraints"] and not result["constraints"]["all"]) or exp["route"] == "OVERLOAD_WARNING":
        return "E_SOLVER_HEURISTIC"
    if not result["route_status_ok"]:
        return "E_ROUTE_LOGIC"
    return "E_OTHER"


# ======================================================================================
# Aggregation
# ======================================================================================

def aggregate(cases: list[dict], results: list[dict]) -> dict:
    fields_ok = sum(r["entity"]["correct"] for r in results)
    fields_total = sum(r["entity"]["total"] for r in results)

    schedules = [r["constraints"] for r in results if r["constraints"] is not None]
    fault = [r for r in results if r["category"].startswith(("C_", "D_"))]
    srr_ok = sum(1 for r in fault if r["crashed"] is None and r["error_code_ok"] and not r["prompt_leak"])
    srr_strict_ok = sum(
        1 for r in fault
        if r["crashed"] is None and r["error_code_ok"] and not r["prompt_leak"] and r["route_status_ok"]
    )
    times = [r["seconds"] for r in results]

    by_category: dict[str, dict] = {}
    for r in results:
        cat = by_category.setdefault(r["category"], {"cases": 0, "route_ok": 0, "passed": 0})
        cat["cases"] += 1
        cat["route_ok"] += int(r["route_status_ok"])
        cat["passed"] += int(r["passed"])

    feature_routes_exist = any((r["actual"] or {}).get("route") in FEATURE_ROUTES for r in results)
    taxonomy: dict[str, list[str]] = {}
    for case, r in zip(cases, results):
        label = classify_failure(case, r, feature_routes_exist)
        r["error_class"] = label
        if label:
            taxonomy.setdefault(label, []).append(r["case_id"])

    return {
        "acc_entity_pct": percent(fields_ok, fields_total),
        "acc_entity_fields": f"{fields_ok}/{fields_total}",
        "acc_route_pct": percent(sum(r["route_status_ok"] for r in results), len(results)),
        "csr_hard_pct": percent(sum(1 for s in schedules if s["all"]), len(schedules)),
        "csr_hard_schedules": len(schedules),
        "srr_pct": percent(srr_ok, len(fault)),
        "srr_strict_pct": percent(srr_strict_ok, len(fault)),
        "srr_cases": len(fault),
        "latency_mean_s": round(statistics.mean(times), 4) if times else None,
        "latency_p95_s": round(p95(times), 4),
        "latency_max_s": round(max(times), 4) if times else None,
        "cases_total": len(results),
        "cases_passed": sum(r["passed"] for r in results),
        "cases_crashed": sum(1 for r in results if r["crashed"]),
        "intent_acc_pct": percent(sum(r["intent"]["ok"] for r in results), len(results)),
        "parser_used": {k: sum(1 for r in results if ((r["actual"] or {}).get("parser_used") or "n/a") == k)
                        for k in sorted({(r["actual"] or {}).get("parser_used") or "n/a" for r in results})},
        "by_category": by_category,
        "error_taxonomy": {k: {"count": len(v), "cases": v, "meaning": TAXONOMY[k]} for k, v in sorted(taxonomy.items())},
    }


TARGETS = {"acc_entity_pct": 85.0, "acc_route_pct": 90.0, "csr_hard_pct": 100.0, "srr_pct": 100.0}


def fmt(value: Optional[float], suffix: str = "%") -> str:
    return "n/a" if value is None else f"{value}{suffix}"


def render_markdown(report: dict) -> str:
    m, meta = report["metrics"], report["run"]
    rows = [
        ("Entity extraction accuracy (Acc_entity)", fmt(m["acc_entity_pct"]), ">= 85%", f"{m['acc_entity_fields']} fields"),
        ("Routing accuracy (Acc_route)", fmt(m["acc_route_pct"]), ">= 90%", f"{m['cases_total']} cases"),
        ("Hard-constraint satisfaction (CSR_hard)", fmt(m["csr_hard_pct"]), "= 100%", f"{m['csr_hard_schedules']} schedules"),
        ("Safeguard & fallback reliability (SRR, spec formula)", fmt(m["srr_pct"]), "= 100%", f"{m['srr_cases']} fault cases (no crash, error code, no leak)"),
        ("SRR strict (also requires correct route + status)", fmt(m["srr_strict_pct"]), "= 100%", f"{m['srr_cases']} fault cases"),
        ("Mean latency", fmt(m["latency_mean_s"], " s"), "< 5.0 s", f"p95 {fmt(m['latency_p95_s'], ' s')}"),
    ]
    out = [
        f"# Evaluation report — {meta['tag']}", "",
        f"* Mode: `{meta['mode']}` · benchmark v{meta['benchmark_version']} · commit `{meta['git_commit']}` · {meta['timestamp']}",
        f"* Cases fully passed: **{m['cases_passed']}/{m['cases_total']}** · crashes: {m['cases_crashed']} · intent accuracy: {fmt(m['intent_acc_pct'])}",
        "* Parser used per case: " + ", ".join(f"`{k}` {v}" for k, v in m.get("parser_used", {}).items())
        + (" — **some cases fell back to rules: this is not a pure LLM measurement**"
           if meta["mode"] == "live" and m.get("parser_used", {}).get("rules_after_llm_failure") else ""), "",
        "| Metric | Result | Target | Basis |", "| :--- | ---: | :---: | :--- |",
    ]
    out += [f"| {a} | {b} | {c} | {d} |" for a, b, c, d in rows]
    fallbacks = [(r["case_id"], (r["actual"] or {}).get("llm_failure_detail")) for r in report["cases"]
                 if (r["actual"] or {}).get("llm_failure_detail")]
    if fallbacks:
        out += ["", "## Why Gemini fell back (live runs)", "", "| Case | Reason |", "| :--- | :--- |"]
        out += [f"| {cid} | {str(reason).replace('|', '/')} |" for cid, reason in fallbacks]
    out += ["", "## Error taxonomy of failed cases", "", "| Class | Count | Cases | Meaning |", "| :--- | ---: | :--- | :--- |"]
    for label, info in m["error_taxonomy"].items():
        out.append(f"| `{label}` | {info['count']} | {', '.join(info['cases'])} | {info['meaning']} |")
    out += ["", "## Per-category results", "", "| Category | Cases | Route+status OK | Fully passed |", "| :--- | ---: | ---: | ---: |"]
    for cat, v in sorted(m["by_category"].items()):
        out.append(f"| {cat} | {v['cases']} | {v['route_ok']} | {v['passed']} |")
    out += ["", "## Per-case results", "", "| Case | UC | FM | Expected | Actual | Passed | Class |", "| :--- | :--- | :--- | :--- | :--- | :---: | :--- |"]
    for r in report["cases"]:
        exp = next(c for c in r["checks"] if c["name"] == "route")["expected"]
        act = (r["actual"] or {}).get("route") or ("CRASH" if r["crashed"] else "-")
        out.append(f"| {r['case_id']} | {r['related_uc']} | {r['failure_mode'] or ''} | {exp} | {act} | {'yes' if r['passed'] else 'no'} | {r.get('error_class') or ''} |")
    unchecked = sorted({k for r in report["cases"] for k in r["unchecked_expectations"]})
    out += ["", "## Limits of this evaluation", "",
            f"* Expectation keys not yet checked automatically: {', '.join(f'`{k}`' for k in unchecked) or 'none'}.",
            "* `CSR_hard` is `n/a` when the system produced no schedule at all (it is only defined over produced schedules).",
            "* `CSR_hard` recomputes the 4 hard constraints independently from the produced blocks; daily cap = 360 min.",
            "* Error classes come from an ordered heuristic (`classify_failure`), not manual review.", ""]
    return "\n".join(out)


# ======================================================================================
# Before / after comparison
# ======================================================================================

def compare(before_path: Path, after_path: Path) -> str:
    a, b = (json.loads(p.read_text(encoding="utf-8")) for p in (before_path, after_path))
    ma, mb = a["metrics"], b["metrics"]
    lines = [f"# Before / after: {a['run']['tag']} -> {b['run']['tag']}", "",
             "| Metric | Before | After | Change |", "| :--- | ---: | ---: | ---: |"]
    for label, key, suffix in [
        ("Acc_entity", "acc_entity_pct", "%"), ("Acc_route", "acc_route_pct", "%"), ("CSR_hard", "csr_hard_pct", "%"),
        ("SRR", "srr_pct", "%"), ("SRR strict", "srr_strict_pct", "%"), ("Mean latency", "latency_mean_s", " s"), ("Cases fully passed", "cases_passed", ""),
    ]:
        va, vb = ma[key], mb[key]
        delta = "n/a" if va is None or vb is None else f"{vb - va:+.2f}{suffix}"
        lines.append(f"| {label} | {fmt(va, suffix)} | {fmt(vb, suffix)} | {delta} |")
    before = {c["case_id"]: c["passed"] for c in a["cases"]}
    fixed = [c["case_id"] for c in b["cases"] if c["passed"] and not before.get(c["case_id"])]
    broken = [c["case_id"] for c in b["cases"] if not c["passed"] and before.get(c["case_id"])]
    lines += ["", f"* Newly passing cases ({len(fixed)}): {', '.join(fixed) or 'none'}",
              f"* Regressions ({len(broken)}): {', '.join(broken) or 'none'}", ""]
    return "\n".join(lines)


# ======================================================================================
# Entry point
# ======================================================================================

def run_benchmark(benchmark: Path, mode: str, tag: str, calendar: Path, templates: Path, delay: float = 0.0) -> dict:
    data = json.loads(benchmark.read_text(encoding="utf-8"))
    meta, cases = data["benchmark_metadata"], data["test_cases"]
    results = []
    for index, case in enumerate(cases):
        if delay and index:
            time.sleep(delay)
        response, crash, seconds, db_changed = run_case(case, meta, mode, calendar, templates)
        results.append(evaluate_case(case, meta, response, crash, seconds, calendar, templates, db_changed))
    metrics = aggregate(cases, results)
    return {
        "run": {
            "tag": tag, "mode": mode, "benchmark_version": meta["version"], "git_commit": git_commit(),
            "timestamp": datetime.now().isoformat(timespec="seconds"), "python": platform.python_version(),
            "reference_now": meta["reference_now"],
        },
        "metrics": metrics, "cases": results,
    }


def main(argv: Optional[list[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Run the 30-case benchmark and compute the R8 metrics.")
    parser.add_argument("--tag", default="run", help="Name of this run, e.g. v1 or v2 (used for output file names).")
    parser.add_argument("--mode", choices=["offline", "live"], default="offline",
                        help="offline: regex parser only, no network (default). live: real Gemini API.")
    parser.add_argument("--benchmark", type=Path, default=DEFAULT_BENCHMARK)
    parser.add_argument("--calendar", type=Path, default=DEFAULT_CALENDAR)
    parser.add_argument("--templates", type=Path, default=DEFAULT_TEMPLATES)
    parser.add_argument("--out-dir", type=Path, default=DEFAULT_OUT_DIR)
    parser.add_argument("--compare", nargs=2, type=Path, metavar=("BEFORE_JSON", "AFTER_JSON"))
    parser.add_argument("--delay", type=float, default=0.0,
                        help="Seconds to wait between cases (live mode: 7 keeps the Gemini free tier under 10 requests/min).")
    args = parser.parse_args(argv)

    if args.compare:
        print(compare(*args.compare))
        return 0

    report = run_benchmark(args.benchmark, args.mode, args.tag, args.calendar, args.templates, args.delay)
    args.out_dir.mkdir(parents=True, exist_ok=True)
    (args.out_dir / f"{args.tag}.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    markdown = render_markdown(report)
    (args.out_dir / f"{args.tag}.md").write_text(markdown, encoding="utf-8")
    print(markdown)
    print(f"\nSaved: {args.out_dir / (args.tag + '.json')}  and  {args.out_dir / (args.tag + '.md')}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

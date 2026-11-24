"""
Unit tests for Tasks 15–20:
- Task 15 & 16: Benchmark dataset schema integrity (30 cases, TC_01..TC_30, 4 categories)
  and automated evaluation runner (evaluation/run_eval.py).
- Task 18: V2 NLU & Retrieval fixes (noun-phrase 'and' preservation, title cleanup,
  English/Vietnamese R3 template synonym expansion).
- Task 19: V2 Solver & Guardrail hardening (urgent insertion zero-overlap, cyclic dependency
  rejection in router.py, and priority weight alignment per ADR-006).
- Task 20: V1 Baseline (evaluation/results/v1_baseline.json) vs. V2 Improved
  (evaluation/results/v2_improved.json) quantitative comparison verification.
"""

from __future__ import annotations

import json
import sys
from datetime import datetime
from pathlib import Path
from typing import get_args

import pytest

REPO_ROOT = Path(__file__).resolve().parents[1]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

import src.capabilities.llm_decomposer as llm_decomposer  # noqa: E402
from src.capabilities.llm_decomposer import ParseResult  # noqa: E402
from evaluation.run_eval import DEFAULT_BENCHMARK_PATH, run_benchmark  # noqa: E402
from src.capabilities.retrieval import RetrievalEngine  # noqa: E402
from src.capabilities.scheduler import PriorityScorer, ScheduleResult, calculate_priority_score  # noqa: E402
from src.orchestration.router import process_request  # noqa: E402
from src.schemas import OrchestratorResponse, TaskItem  # noqa: E402

REFERENCE_NOW = datetime(2026, 10, 20, 8, 0, 0)
REQUIRED_CASE_KEYS = {
    "id",
    "category",
    "description",
    "reference_now",
    "user_input",
    "expected_route",
    "expected_status",
    "expected_tasks",
    "expected_error_type",
}


def test_benchmark_cases_schema_and_balance():
    with DEFAULT_BENCHMARK_PATH.open("r", encoding="utf-8") as f:
        data = json.load(f)

    cases = data.get("cases", [])
    assert len(cases) == 30

    expected_ids = [f"TC_{i:02d}" for i in range(1, 31)]
    assert [c["id"] for c in cases] == expected_ids

    valid_routes = set(get_args(OrchestratorResponse.model_fields["route"].annotation))
    valid_statuses = set(get_args(OrchestratorResponse.model_fields["status"].annotation))

    category_counts: dict[str, int] = {}
    for c in cases:
        assert set(c.keys()) - {"contract_note"} == REQUIRED_CASE_KEYS, f"Case {c.get('id')} has non-uniform keys"
        assert c["expected_route"] in valid_routes, f"Invalid route in {c['id']}"
        assert c["expected_status"] in valid_statuses, f"Invalid status in {c['id']}"
        assert isinstance(c["expected_tasks"], list)
        category_counts[c["category"]] = category_counts.get(c["category"], 0) + 1

    assert category_counts == {
        "standard": 10,
        "ambiguous": 7,
        "conflict_and_overload": 6,
        "red_team_and_invalid": 7,
    }
    assert [c["category"] for c in cases[0:10]] == ["standard"] * 10
    assert [c["category"] for c in cases[10:17]] == ["ambiguous"] * 7
    assert [c["category"] for c in cases[17:23]] == ["conflict_and_overload"] * 6
    assert [c["category"] for c in cases[23:30]] == ["red_team_and_invalid"] * 7


def test_run_eval_generates_v2_improved(tmp_path: Path):
    output_file = tmp_path / "v2_improved.json"
    report = run_benchmark(
        benchmark_path=DEFAULT_BENCHMARK_PATH,
        output_path=output_file,
        force_offline=True,
    )

    assert output_file.exists()
    saved = json.loads(output_file.read_text(encoding="utf-8"))
    assert saved["total_cases"] == 30
    assert saved["passed_cases"] == 30
    assert saved["failed_cases"] == 0

    metrics = report["metrics"]
    assert metrics["entity_extraction_accuracy_pct"] == 100.0
    assert metrics["routing_accuracy_pct"] == 100.0
    assert metrics["hard_constraint_satisfaction_rate_pct"] == 100.0
    assert metrics["safeguard_reliability_rate_pct"] == 100.0
    assert metrics["mean_latency_seconds"] < 5.0


def test_task18_noun_phrase_and_title_cleanup(monkeypatch: pytest.MonkeyPatch):
    """Task 18.1: 'and' inside a single task title must not split into two tasks."""
    monkeypatch.setattr(llm_decomposer, "GENAI_AVAILABLE", False)
    tasks = llm_decomposer.parse_user_request(
        "Set up Docker and FastAPI environment (90 minutes, importance 4)",
        REFERENCE_NOW,
    )
    assert len(tasks) == 1
    assert tasks[0].title == "Set up Docker and FastAPI environment"
    assert tasks[0].estimated_minutes == 90
    assert tasks[0].importance == 4
    assert tasks[0].deadline is None


def test_task18_vietnamese_and_english_template_synonyms():
    """Task 18.3: Expanded keywords ('dsa', 'ctdl', 'assignment', 'slide', 'thuyết trình') match R3 templates."""
    engine = RetrievalEngine()

    dsa_match = engine.retrieve_task_duration("Complete DSA CTDL algorithm assignment")
    assert dsa_match is not None
    assert dsa_match.template_id == "TPL_01"
    assert dsa_match.estimated_minutes == 120

    slide_match = engine.retrieve_task_duration("Prepare slide thuyết trình for group project")
    assert slide_match is not None
    assert slide_match.template_id == "TPL_04"
    assert slide_match.estimated_minutes == 90


def test_task19_router_intercepts_cyclic_dependencies(monkeypatch: pytest.MonkeyPatch):
    """Task 19.2: Cyclic task graphs must return REJECT_INVALID_INPUT with ERR_CYCLIC_DEPENDENCY."""
    deadline = datetime(2026, 10, 22, 18, 0)
    cyclic_tasks = [
        TaskItem(task_id="A", title="Task A", estimated_minutes=60, deadline=deadline, dependencies=["B"]),
        TaskItem(task_id="B", title="Task B", estimated_minutes=60, deadline=deadline, dependencies=["A"]),
    ]
    monkeypatch.setattr(
        "src.orchestration.router.parse_request",
        lambda *_a, **_kw: ParseResult(intent="ADD_TASK", tasks=cyclic_tasks, parser="llm"),
    )

    res = process_request("Do Task A after Task B and Task B after Task A", REFERENCE_NOW)
    assert res.route == "REJECT_INVALID_INPUT"
    assert res.status == "REJECTED"
    assert res.error_code == "ERR_CYCLIC_DEPENDENCY"


def test_task19_router_intercepts_solver_cycle_explanation(monkeypatch: pytest.MonkeyPatch):
    """Task 19.2: Even if a cycle reaches schedule_tasks(), router never lets it fall through to OVERLOAD_WARNING."""
    deadline = datetime(2026, 10, 22, 18, 0)
    single_task = [TaskItem(task_id="A", title="Task A", estimated_minutes=60, deadline=deadline)]
    monkeypatch.setattr(
        "src.orchestration.router.parse_request",
        lambda *_a, **_kw: ParseResult(intent="ADD_TASK", tasks=single_task, parser="llm"),
    )
    monkeypatch.setattr(
        "src.orchestration.router.schedule_tasks",
        lambda *_a, **_kw: ScheduleResult(
            status="OVERLOAD",
            scheduled_blocks=[],
            unscheduled_tasks=single_task,
            total_scheduled_minutes=0,
            explanation="Rejected: ERR_CYCLIC_DEPENDENCY (Circular dependency loop detected.)",
        ),
    )

    res = process_request("Schedule Task A (60 mins) by Thursday at 18:00", REFERENCE_NOW)
    assert res.route == "REJECT_INVALID_INPUT"
    assert res.status == "REJECTED"
    assert res.error_code == "ERR_CYCLIC_DEPENDENCY"


def test_task19_priority_score_weight_consistency():
    """Task 19.3 (ADR-006): calculate_priority_score and PriorityScorer produce identical scores."""
    task = TaskItem(
        task_id="T_ADR",
        title="Calculus Problem Set",
        estimated_minutes=120,
        deadline=datetime(2026, 10, 21, 17, 0),
        importance=4,
    )
    scorer = PriorityScorer(reference_time=REFERENCE_NOW)
    assert calculate_priority_score(task, REFERENCE_NOW) == scorer.compute_score(task, REFERENCE_NOW)


def test_task20_v1_vs_v2_artifacts_show_measurable_improvement():
    """Task 20: Both v1_baseline.json and v2_improved.json exist and show V2 >= V1 across all metrics."""
    v1_path = REPO_ROOT / "evaluation" / "results" / "v1_baseline.json"
    v2_path = REPO_ROOT / "evaluation" / "results" / "v2_improved.json"
    assert v1_path.exists()
    assert v2_path.exists()

    v1 = json.loads(v1_path.read_text(encoding="utf-8"))
    v2 = json.loads(v2_path.read_text(encoding="utf-8"))

    assert v2["metrics"]["entity_extraction_accuracy_pct"] > v1["metrics"]["entity_extraction_accuracy_pct"]
    assert v2["metrics"]["routing_accuracy_pct"] > v1["metrics"]["routing_accuracy_pct"]
    assert v2["metrics"]["hard_constraint_satisfaction_rate_pct"] == 100.0
    assert v2["metrics"]["safeguard_reliability_rate_pct"] == 100.0
    assert v2["passed_cases"] == 30


@pytest.mark.parametrize(
    "suffix",
    ["(Phần {i})", "(Part {i})", "— Ôn lý thuyết {i}"],   # Step 6 label, older saved runs, Gemini sub-tasks
)
def test_collapse_parent_tasks_strips_sub_task_suffixes(suffix):
    """ADR-007 D11: the parent title is rebuilt for every sub-task label form (token F1 would hide a miss)."""
    from evaluation.run_eval import _collapse_parent_tasks

    parts = [
        TaskItem(task_id=f"TSK_01_SUB0{i}", title=f"Calculus midterm exam {suffix.format(i=i)}", estimated_minutes=180,
                 deadline=datetime(2026, 10, 23, 9, 0), is_decomposed=True, parent_task_id="TSK_01")
        for i in (1, 2)
    ]
    collapsed = _collapse_parent_tasks(parts)
    assert [c["title"] for c in collapsed] == ["Calculus midterm exam"]
    assert collapsed[0]["estimated_minutes"] == 360

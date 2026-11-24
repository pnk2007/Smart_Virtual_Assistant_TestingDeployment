"""
Unit tests for Task 15 (evaluation/run_eval.py) and Task 16 (evaluation/benchmark_cases.json).

Verifies:
1. Benchmark dataset schema integrity: 30 cases (TC_01..TC_30), uniform keys,
   category balance (10 standard, 7 ambiguous, 6 conflict_and_overload, 7 red_team_and_invalid),
   and valid OrchestratorResponse route/status literals.
2. Evaluation script execution: computes all 5 quantitative metrics and writes
   evaluation/results/v1_baseline.json meeting target thresholds.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import get_args

REPO_ROOT = Path(__file__).resolve().parents[1]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from evaluation.run_eval import DEFAULT_BENCHMARK_PATH, run_benchmark  # noqa: E402
from src.schemas import OrchestratorResponse  # noqa: E402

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
        assert set(c.keys()) == REQUIRED_CASE_KEYS, f"Case {c.get('id')} has non-uniform keys"
        assert c["expected_route"] in valid_routes, f"Invalid route in {c['id']}"
        assert c["expected_status"] in valid_statuses, f"Invalid status in {c['id']}"
        assert isinstance(c["expected_tasks"], list)
        category_counts[c["category"]] = category_counts.get(c["category"], 0) + 1

    # Task 16 category distribution: 10 Standard, 7 Ambiguous, 6 Conflict/Overload, 7 Red-Team/Invalid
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


def test_run_eval_generates_v1_baseline(tmp_path: Path):
    output_file = tmp_path / "v1_baseline.json"
    report = run_benchmark(
        benchmark_path=DEFAULT_BENCHMARK_PATH,
        output_path=output_file,
        force_offline=True,
    )

    assert output_file.exists()
    saved = json.loads(output_file.read_text(encoding="utf-8"))
    assert saved["total_cases"] == 30

    metrics = report["metrics"]
    assert metrics["entity_extraction_accuracy_pct"] >= 85.0
    assert metrics["routing_accuracy_pct"] >= 90.0
    assert metrics["hard_constraint_satisfaction_rate_pct"] == 100.0
    assert metrics["safeguard_reliability_rate_pct"] == 100.0
    assert metrics["mean_latency_seconds"] < 5.0

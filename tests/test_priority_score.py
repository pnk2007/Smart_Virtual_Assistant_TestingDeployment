"""
Unit tests for the official priority formula P(t) (ADR-003).

The five reference tasks below are the hand-calculated example in
docs/architecture/deterministic_algorithm_and_pseudocode.md, Section 3.
If the formula or its weights change, this test fails and the document must be updated too.

Run:  python -m pytest tests/test_priority_score.py -v
"""

from __future__ import annotations

import sys
from datetime import datetime, timedelta
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[1]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from src.capabilities.scheduler import PriorityScorer, calculate_priority_score  # noqa: E402
from src.schemas import TaskItem  # noqa: E402

NOW = datetime(2026, 10, 26, 8, 0, 0)  # Monday 08:00 (benchmark reference_now)

# (task_id, title, importance 1-5, hours until deadline, duration in minutes, expected P(t))
REFERENCE_TASKS = [
    ("T1", "Urgent Calculus quiz", 5, 10, 120, 78.86),
    ("T2", "DSA lab submission", 4, 36, 120, 55.84),
    ("T3", "CT project report", 4, 120, 120, 43.89),
    ("T4", "Microeconomics homework", 3, 168, 90, 32.91),
    ("T5", "Read Networking slides", 1, 150, 60, 17.69),
]


def _task(task_id: str, title: str, importance: int, hours_left: float, minutes: int) -> TaskItem:
    return TaskItem(
        task_id=task_id,
        title=title,
        importance=importance,
        estimated_minutes=minutes,
        deadline=NOW + timedelta(hours=hours_left),
    )


@pytest.mark.parametrize(("task_id", "title", "importance", "hours_left", "minutes", "expected"), REFERENCE_TASKS)
def test_hand_calculated_scores(task_id, title, importance, hours_left, minutes, expected):
    task = _task(task_id, title, importance, hours_left, minutes)
    assert calculate_priority_score(task, NOW) == pytest.approx(expected, abs=0.01)


def test_heap_order_matches_hand_calculation():
    tasks = [_task(*row[:5]) for row in REFERENCE_TASKS]
    scorer = PriorityScorer(reference_time=NOW)
    ranked = sorted(tasks, key=lambda t: scorer.compute_score(t), reverse=True)
    assert [t.task_id for t in ranked] == ["T1", "T2", "T3", "T4", "T5"]


def test_wrapper_and_class_give_identical_scores():
    task = _task("T", "Any task", 3, 48, 90)
    assert calculate_priority_score(task, NOW) == PriorityScorer(reference_time=NOW).compute_score(task)


def test_each_term_is_capped_so_urgency_cannot_dominate():
    """A LOW task due in 2 h must not outrank a CRITICAL task due in 10 h (design rationale in ADR-003)."""
    low_but_due_soon = _task("L", "Low, due soon", 2, 2, 120)
    critical_later = _task("C", "Critical, due later", 5, 10, 120)
    assert calculate_priority_score(critical_later, NOW) > calculate_priority_score(low_but_due_soon, NOW)


def test_urgency_term_boundaries():
    """U(t) = 100 at H <= 1 h (overdue/imminent tasks are clamped) and halves at H = 25 h."""
    scorer = PriorityScorer(w_importance=0.0, w_effort=0.0, w_urgency=1.0, reference_time=NOW)
    assert scorer.compute_score(_task("A", "a", 3, 1, 60)) == pytest.approx(100.0)
    assert scorer.compute_score(_task("B", "b", 3, 0.5, 60)) == pytest.approx(100.0)
    assert scorer.compute_score(_task("C", "c", 3, 25, 60)) == pytest.approx(50.0)

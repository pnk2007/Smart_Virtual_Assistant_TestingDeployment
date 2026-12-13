"""
"ON Wednesday BY 11pm" vs "BY Wednesday 11pm" (13/12 user report).

"do physic homework on Wednesday by 11pm for 3 hours" was booked Sunday + Monday: "by" made the whole
phrase a deadline. When the day is introduced by "on" / "vào" and the deadline word only bounds the clock,
the work happens that day: window [day 08:00, clock]. A deadline word before the day keeps the old reading.

Run:  python -m pytest tests/test_on_day_by_clock.py -v
"""

from __future__ import annotations

import sys
from datetime import datetime
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[1]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from src.capabilities.llm_decomposer import parse_request  # noqa: E402

NOW = datetime(2026, 12, 13, 11, 0)          # Sunday; Wednesday = 16/12, Friday = 18/12


@pytest.fixture(autouse=True)
def _offline(monkeypatch):
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)


@pytest.mark.parametrize(
    ("text", "start", "deadline"),
    [
        ("do physic homework on Wednesday by 11pm for 3 hours", "2026-12-16 08:00", "2026-12-16 23:00"),
        ("finish OOP lab on friday before 17:00, 2 hours", "2026-12-18 08:00", "2026-12-18 17:00"),
        ("làm bài tập vật lý vào thứ 4 trước 23h trong 3 tiếng", "2026-12-16 08:00", "2026-12-16 23:00"),
    ],
)
def test_on_day_by_clock_is_a_window_on_that_day(text, start, deadline):
    task = parse_request(text, NOW).tasks[0]
    assert task.requested_start == datetime.fromisoformat(start)
    assert task.deadline == datetime.fromisoformat(deadline)


@pytest.mark.parametrize(
    "text",
    [
        "do physics homework by Wednesday 11pm for 3 hours",
        "submit physics homework by Wednesday 11pm, 3 hours",
        "làm bài tập vật lý trước 23h thứ 4 trong 3 tiếng",
    ],
)
def test_deadline_word_before_the_day_stays_a_deadline(text):
    task = parse_request(text, NOW).tasks[0]
    assert task.requested_start is None
    assert task.deadline == datetime(2026, 12, 16, 23, 0)

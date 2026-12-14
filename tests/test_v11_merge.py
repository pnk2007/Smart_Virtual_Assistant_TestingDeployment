"""
Regression tests for the merge of feat/v11-qa-fixes-undo-tabs-and-focus-mode into v11-gemini-live-fixes.

1. Continuous single-session events (mock exam, meeting, gym, movie) are never split, but study work
   that only mentions such an event ("ôn bài kiểm tra", "đọc tài liệu meeting") stays splittable.
2. The English reply localisation in src/ui/server.py keeps the information the router adds:
   the break reminder for a long fixed block (ADR-008 D11) and the time window + shortfall of an
   overload (ADR-008 D13).

Run:  python -m pytest tests/test_v11_merge.py -v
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
from src.capabilities.vi_parser import is_continuous_single_session_title  # noqa: E402

NOW = datetime(2026, 11, 27, 15, 0)


@pytest.fixture(autouse=True)
def _offline(monkeypatch):
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)


@pytest.mark.parametrize(
    "text",
    [
        "làm bài kiểm tra thử 2 tiếng tối mai",
        "họp nhóm đồ án 3 tiếng chiều chủ nhật",
        "tập gym 2 tiếng sáng mai",
        "Xem phim 2 tiếng trước 22h tối mai",
        "Schedule a mock exam 2 hours tomorrow at 21:00",
    ],
)
def test_continuous_events_are_one_sitting(text):
    tasks = parse_request(text, NOW).tasks
    assert len(tasks) == 1
    assert tasks[0].is_splittable is False and tasks[0].splittable is False


@pytest.mark.parametrize(
    "text",
    [
        "ôn bài kiểm tra giữa kỳ 5 tiếng trước thứ 6 tuần sau",
        "đọc tài liệu meeting 3 tiếng tối mai",
        "học tiếng anh với bác sĩ 3 tiếng tối mai",
        "Study for the mock exam 5 hours by Friday",
        "học lý trong 3 tiếng vào sáng thứ năm",
    ],
)
def test_study_work_that_mentions_an_event_stays_splittable(text):
    tasks = parse_request(text, NOW).tasks
    assert len(tasks) == 1
    assert tasks[0].is_splittable is True


def test_study_verb_overrides_event_word():
    assert is_continuous_single_session_title("Họp nhóm đồ án") is True
    assert is_continuous_single_session_title("Ôn bài kiểm tra giữa kỳ") is False


@pytest.fixture
def ui_client(tmp_path):
    from fastapi.testclient import TestClient

    from src.api.settings import Settings
    from src.ui.server import create_ui_app

    return TestClient(
        create_ui_app(
            Settings(
                db_path=tmp_path / "merge.db",
                calendar_path=REPO_ROOT / "data" / "sample_calendar.json",
                templates_path=REPO_ROOT / "data" / "task_templates.json",
            )
        )
    )


def _schedule(client, text, language):
    return client.post(
        "/api/schedule",
        json={"user_input": text, "reference_now": NOW.isoformat(), "language": language},
    ).json()


def test_english_reply_keeps_break_reminder(ui_client):
    resp = _schedule(ui_client, "học vật lý trong 5 tiếng từ 13:00 chủ nhật", "en")
    assert resp["status"] == "OK"
    assert resp["message"].startswith("Scheduled 1 session(s) (5h)")
    assert "runs 5h straight (13:00–18:00)" in resp["message"]


def test_english_reply_keeps_overload_window_and_shortfall(ui_client):
    resp = _schedule(ui_client, "học lý trong 9 tiếng vào sáng thứ năm", "en")
    assert resp["status"] == "OVERLOAD"
    assert "in the window 07:00 03/12–12:00 03/12" in resp["message"]
    assert "h short)" in resp["message"]


def test_vietnamese_reply_is_untouched(ui_client):
    resp = _schedule(ui_client, "học vật lý trong 5 tiếng từ 13:00 chủ nhật", "vi")
    assert resp["status"] == "OK"
    assert "bạn nên nghỉ" in resp["message"]


def test_static_files_are_revalidated(ui_client):
    # An old cached app.js with a new index.html left the calendar empty (user report, 29/11).
    for path in ("/", "/static/app.js", "/static/style.css"):
        resp = ui_client.get(path)
        assert resp.status_code == 200
        assert resp.headers.get("cache-control") == "no-cache", path


def test_go_gym_about_1_hour_daily_extracts_clean_title_and_schedules_7_days():
    from src.orchestration.router import process_request
    from src.storage.schedule_store import ScheduleStore

    ref = datetime(2026, 11, 24, 9, 0)
    parsed = parse_request("go gym about 1 hour daily", ref)
    assert len(parsed.tasks) == 7
    for t in parsed.tasks:
        assert t.title == "Go gym"
        assert "about" not in t.title.lower()
        assert t.entry_type == "personal_commitment"
        assert t.is_splittable is False and t.splittable is False
        assert t.estimated_minutes == 60
        assert t.recurrence_rule == {"frequency": "daily"}
        assert t.series_id is not None

    resp = process_request("go gym about 1 hour daily", ref, store=ScheduleStore())
    assert resp.status == "OK"
    assert resp.route == "SCHEDULE_EXECUTION"
    assert resp.committed is True
    assert resp.schedule_result is not None
    assert len(resp.schedule_result.scheduled_blocks) == 7
    assert all(b.entry_type == "personal_commitment" for b in resp.schedule_result.scheduled_blocks)


def test_go_swim_at_2pm_about_2_hours_parses_1400_and_schedules_without_deadline_clarification():
    from src.orchestration.router import process_request
    from src.storage.schedule_store import ScheduleStore

    ref = datetime(2026, 11, 25, 9, 0)  # Wednesday 09:00
    parsed = parse_request("i want to go swim at 2pm about 2 hours", ref)
    assert len(parsed.tasks) == 1
    task = parsed.tasks[0]
    assert task.title == "Go swim"
    assert task.entry_type == "personal_commitment"
    assert task.estimated_minutes == 120
    assert task.requested_start == datetime(2026, 11, 25, 14, 0)
    assert task.is_splittable is False and task.splittable is False

    resp = process_request("i want to go swim at 2pm about 2 hours", ref, store=ScheduleStore())
    assert resp.status == "OK"
    assert resp.route == "SCHEDULE_EXECUTION"
    assert resp.committed is True
    assert resp.schedule_result is not None
    assert len(resp.schedule_result.scheduled_blocks) == 1
    blk = resp.schedule_result.scheduled_blocks[0]
    assert blk.title == "Go swim"
    assert blk.duration_minutes == 120
    assert blk.entry_type == "personal_commitment"


def test_greedy_vs_anti_greedy_comparison_and_demo_seed(ui_client):
    seed_resp = ui_client.post(
        "/api/schedule/seed-anti-greedy-demo",
        json={"week_start": "2026-12-07", "reference_now": "2026-12-07T07:00:00"},  # fixed clock: seeding never plans in the past
    ).json()
    assert seed_resp["seeded"] is True
    assert seed_resp["tasks_count"] == 4
    assert seed_resp["blocks_count"] >= 8

    cmp_resp = ui_client.get("/api/schedule/compare-greedy?week_start=2026-12-07&reference_now=2026-12-07T07:00:00").json()
    assert cmp_resp["has_tasks"] is True
    assert len(cmp_resp["daily_comparison"]) == 7
    assert len(cmp_resp["greedy_blocks"]) >= 4
    assert len(cmp_resp["anti_greedy_blocks"]) >= 8

    metrics = cmp_resp["metrics"]
    assert metrics["peak_daily_anti_greedy_hours"] < metrics["peak_daily_greedy_hours"]
    assert metrics["variance_reduction_pct"] >= 30.0
    assert metrics["burnout_days_anti_greedy"] < metrics["burnout_days_greedy"]
    assert metrics["active_days_anti_greedy"] > metrics["active_days_greedy"]


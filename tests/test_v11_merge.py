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

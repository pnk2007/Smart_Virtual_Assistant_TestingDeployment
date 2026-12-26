"""
Personal appointments with a clock time (13/12 fix, before the final presentation).

Bugs found while checking slide "Upgrade 2":
1. "dentist appointment tomorrow at 3pm" was read as a 15:00 DEADLINE and booked earlier (12:45 today);
   "dinner with family on friday at 7pm" became 08:00-19:00. A day + clock time with no "by/before/due"
   is the START (ADR-008, same rule as the Vietnamese parser); an appointment is pinned to it (1 h default).
2. An appointment that hits a class/routine was moved silently (often to 08:00). It now moves to the
   NEAREST free slot that day and the reply says what it clashed with and where it went.

Calendar: data/sample_calendar.json (Mon = PE 07:30-11:10 + CT lecture 13:30-17:10; Fri free;
lunch 11:30-12:45, dinner 18:00-19:00, sleep 23:00-07:00 every day).

Run:  python -m pytest tests/test_personal_commitments.py -v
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

THU = datetime(2026, 12, 17, 10, 38)   # "tomorrow" = Friday 18/12 (no classes)
SUN = datetime(2026, 12, 13, 10, 38)   # "tomorrow" = Monday 14/12 (classes all day)


@pytest.fixture(autouse=True)
def _offline(monkeypatch):
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)


@pytest.fixture
def client(tmp_path):
    from fastapi.testclient import TestClient

    from src.api.settings import Settings
    from src.ui.server import create_ui_app

    return TestClient(create_ui_app(Settings(
        db_path=tmp_path / "pc.db",
        calendar_path=REPO_ROOT / "data" / "sample_calendar.json",
        templates_path=REPO_ROOT / "data" / "task_templates.json",
    )))


def _schedule(client, text, now, language="en"):
    return client.post(
        "/api/schedule", json={"user_input": text, "reference_now": now.isoformat(), "language": language}
    ).json()


def _blocks(resp):
    return [(b["start_time"][5:16], b["end_time"][11:16]) for b in resp["schedule_result"]["scheduled_blocks"]]


@pytest.mark.parametrize(
    ("text", "start", "end"),
    [
        ("dentist appointment tomorrow at 3pm", "2026-12-18 15:00", "2026-12-18 16:00"),
        ("dentist appointment tomorrow at 3pm for 30 minutes", "2026-12-18 15:00", "2026-12-18 15:30"),
        ("dinner with family on friday at 7pm", "2026-12-18 19:00", "2026-12-18 20:00"),
        ("khám răng lúc 3 giờ chiều mai", "2026-12-18 15:00", "2026-12-18 16:00"),
        ("ăn tối với gia đình lúc 7 giờ tối thứ 6", "2026-12-18 19:00", "2026-12-18 20:00"),
    ],
)
def test_appointment_is_pinned_to_its_clock_time(text, start, end):
    task = parse_request(text, THU).tasks[0]
    assert task.entry_type == "personal_commitment"
    assert task.requested_start == datetime.fromisoformat(start)
    assert task.deadline == datetime.fromisoformat(end)


def test_deadline_words_still_mean_by_when():
    task = parse_request("submit the report by tomorrow at 3pm", THU).tasks[0]
    assert task.requested_start is None
    assert task.deadline == datetime(2026, 12, 18, 15, 0)


def test_study_task_at_a_clock_time_starts_there():
    task = parse_request("read chapter 4 tomorrow at 3pm", THU).tasks[0]
    assert task.requested_start == datetime(2026, 12, 18, 15, 0)
    assert task.deadline == datetime(2026, 12, 18, 23, 0)


def test_free_day_books_the_exact_time(client):
    resp = _schedule(client, "dentist appointment tomorrow at 3pm", THU)
    assert resp["status"] == "OK"
    assert _blocks(resp) == [("12-18T15:00", "16:00")]
    assert resp["moved_commitments"] == []


def test_clash_with_a_class_moves_to_nearest_free_slot_and_says_so(client):
    resp = _schedule(client, "dentist appointment tomorrow at 3pm", SUN)
    assert resp["status"] == "OK"
    # Mon 15:00 is inside the CT lecture; no free hour is closer than 19:00 (dinner 18:00-19:00).
    assert _blocks(resp) == [("12-14T19:00", "20:00")]
    assert "clashes with Computational Thinking (lecture)" in resp["message"]
    assert "19:00–20:00" in resp["message"]


def test_clash_prefers_the_nearest_slot_not_the_first_one(client):
    # Fri 17:30-18:30 hits dinner: nearest free hour is 17:00 (it used to jump to 08:00).
    resp = _schedule(client, "go to the gym on friday at 5:30pm", THU)
    assert _blocks(resp) == [("12-18T17:00", "18:00")]
    assert "clashes with Dinner" in resp["message"]


def test_vietnamese_reply_explains_the_move(client):
    resp = _schedule(client, "khám răng lúc 3 giờ chiều mai", SUN, language="vi")
    assert _blocks(resp) == [("12-14T19:00", "20:00")]
    assert "trùng Computational Thinking (lecture)" in resp["message"]
    assert "dời sang 19:00–20:00" in resp["message"]


def test_recurring_series_reports_once(client):
    resp = _schedule(client, "go to the gym every day at 6pm for 1 hour", SUN)
    assert len(_blocks(resp)) == 7 and all(s.endswith("19:00") for s, _ in _blocks(resp))
    assert "(and 6 more days) clashes with Dinner" in resp["message"]


# ---------------------------------------------------------------------------
# Appointment phrasing set (EN + VI), "tomorrow" = Friday 18/12, no classes. Quoted on slide "Upgrade 2".
# ---------------------------------------------------------------------------
APPOINTMENT_SET = [
    ("dentist appointment tomorrow at 3pm", "12-18T15:00", "16:00"),
    ("dentist appointment tomorrow at 3pm for 30 minutes", "12-18T15:00", "15:30"),
    ("dinner with family on friday at 7pm", "12-18T19:00", "20:00"),
    ("call mom tomorrow at 9pm", "12-18T21:00", "22:00"),
    ("pick up my sister at 4:30pm tomorrow", "12-18T16:30", "17:30"),
    ("go to the cinema tomorrow night", "12-18T19:00", "20:00"),            # window 18-23, dinner until 19
    ("go to the gym on friday at 5:30pm", "12-18T17:00", "18:00"),           # 17:30 hits dinner -> nearest
    ("go swim tomorrow at 6am for 1 hour", "12-18T07:00", "08:00"),          # 06:00 is sleep -> nearest
    ("part-time job on friday from 4pm to 6pm", "12-18T16:00", "18:00"),
    ("khám răng lúc 3 giờ chiều mai", "12-18T15:00", "16:00"),
    ("mai 3 giờ chiều khám răng", "12-18T15:00", "16:00"),
    ("ăn tối với gia đình lúc 7 giờ tối thứ 6", "12-18T19:00", "20:00"),
    ("đi đá bóng với bạn lúc 5 giờ chiều mai", "12-18T17:00", "18:00"),
    ("hẹn bạn uống cà phê 8 giờ tối mai", "12-18T20:00", "21:00"),
    ("đón em ở trường lúc 4h30 chiều mai", "12-18T16:30", "17:30"),
    ("ăn sinh nhật bạn thứ 7 lúc 7 giờ tối", "12-19T19:00", "20:00"),
    ("đi làm thêm từ 14h đến 17h thứ 6", "12-18T14:00", "17:00"),
    ("đi bơi lúc 6 giờ sáng mai trong 1 tiếng", "12-18T07:00", "08:00"),
    ("đi xem phim tối mai", "12-18T19:00", "20:00"),
    ("tập gym lúc 9 giờ sáng thứ 6", "12-18T09:00", "10:00"),
]


@pytest.mark.parametrize(("text", "start", "end"), APPOINTMENT_SET)
def test_appointment_set(client, text, start, end):
    resp = _schedule(client, text, THU)
    assert resp["status"] == "OK", resp["message"]
    assert _blocks(resp) == [(start, end)]
    assert resp["extracted_tasks"][0]["entry_type"] == "personal_commitment"


def test_subject_word_mon_is_not_monday():
    # "môn" folds to "mon": it made "... môn Tư duy ... Chủ nhật" a Mon+Sun series (benchmark TC03).
    tasks = parse_request(
        "Mình muốn dành 3 tiếng dọn dẹp tài liệu và ghi chú môn Tư duy máy tính trước 20h00 Chủ nhật tuần này",
        datetime(2026, 10, 26, 8, 0),
    ).tasks
    assert len(tasks) == 1 and tasks[0].recurrence_rule is None


def test_buying_a_birthday_cake_is_an_errand_not_an_event():
    task = parse_request("Buy birthday cake for friend by tomorrow at 18:00", THU).tasks[0]
    assert task.entry_type == "academic_task"     # asks for a duration (English benchmark TC_12)


def test_name_mai_is_not_tomorrow():
    task = parse_request("gặp Mai lúc 3 giờ chiều thứ 6", THU).tasks[0]
    assert task.requested_start == datetime(2026, 12, 18, 15, 0)


# ---------------------------------------------------------------------------
# Greedy ghost / demo seed never plan in the past (13/12 user report: an orange greedy block at
# 07:00-08:30 on a Sunday that was already at 12:26).
# ---------------------------------------------------------------------------

def test_greedy_ghost_never_starts_in_the_past(client):
    ref = "2026-12-13T12:26:00"
    r = client.post("/api/schedule", json={"user_input": "learning math for 14 hours by next Sunday",
                                           "reference_now": ref}).json()
    if r.get("proposal_id"):
        client.post("/api/overload/resolve", json={"action": "approve", "proposal_id": r["proposal_id"],
                                                   "reference_now": ref})
    g = client.get("/api/schedule/compare-greedy", params={"week_start": "2026-12-07", "reference_now": ref}).json()
    assert g["greedy_blocks"]
    assert all(b["start_time"] >= "2026-12-13T12:30" for b in g["greedy_blocks"])


def test_demo_seed_next_week_matches_the_slide_numbers(client):
    ref = "2026-12-14T10:00:00"          # presentation day, seeding the NEXT week
    client.post("/api/schedule/seed-anti-greedy-demo", json={"week_start": "2026-12-21", "reference_now": ref})
    m = client.get("/api/schedule/compare-greedy", params={"week_start": "2026-12-21", "reference_now": ref}).json()["metrics"]
    assert (m["peak_daily_greedy_hours"], m["peak_daily_anti_greedy_hours"]) == (7.25, 4.0)
    assert (m["std_dev_greedy"], m["std_dev_anti_greedy"], m["variance_reduction_pct"]) == (3.17, 1.58, 50.0)
    assert (m["burnout_days_greedy"], m["burnout_days_anti_greedy"], m["recovery_breaks_minutes"]) == (2, 0, 150)


def test_demo_seed_current_week_skips_the_past_morning(client):
    ref = "2026-12-14T10:00:00"
    client.post("/api/schedule/seed-anti-greedy-demo", json={"week_start": "2026-12-14", "reference_now": ref})
    g = client.get("/api/schedule/compare-greedy", params={"week_start": "2026-12-14", "reference_now": ref}).json()
    assert all(b["start_time"] >= "2026-12-14T10:00" for b in g["anti_greedy_blocks"] + g["greedy_blocks"])


def test_trailing_priority_note_is_not_part_of_the_title():
    task = parse_request("read Economics chapters 3 hours by Saturday 10pm, low priority", THU).tasks[0]
    assert task.title == "Read Economics chapters"


def test_overload_message_never_says_zero_hours_short(client):
    resp = _schedule(client, "Trước 23h thứ 2 mình phải xong: ôn Giải tích 5 tiếng, làm bài tập Mạng 3 tiếng "
                             "và viết báo cáo Kinh tế 4 tiếng.", SUN.replace(hour=15, minute=30), language="vi")
    assert resp["status"] == "OVERLOAD"
    assert "Thiếu 0 giờ" not in resp["message"]


@pytest.mark.parametrize("joiner", [" và ", "; "])
def test_vietnamese_habit_mixed_with_another_task(joiner):
    # "mỗi ngày" used to merge both tasks into one (with "và") or be dropped (with ";").
    text = f"Khám răng lúc 3 giờ chiều thứ 4{joiner}tập gym mỗi ngày lúc 6 giờ sáng 30 phút"
    tasks = parse_request(text, SUN.replace(hour=15, minute=30)).tasks
    dentist = [t for t in tasks if t.title == "Khám răng"]
    gym = [t for t in tasks if t.title == "Tập gym"]
    assert len(dentist) == 1 and dentist[0].requested_start == datetime(2026, 12, 16, 15, 0)
    assert len(gym) == 7 and all(t.recurrence_rule is not None for t in gym)


def test_habit_title_has_no_orphan_moi():
    assert {t.title for t in parse_request("tập gym mỗi ngày lúc 6 giờ tối", THU).tasks} == {"Tập gym"}


def test_moved_appointment_respects_evening_routines_a_week_ahead(client):
    # The calendar used to stop at the deadline + 1 h, so dinner on 21/12 was invisible and the dentist
    # moved onto it (17:15-18:15).
    resp = _schedule(client, "dentist appointment next Monday at 3pm", datetime(2026, 12, 14, 14, 0))
    assert _blocks(resp) == [("12-21T19:00", "20:00")]

"""
Unit tests for src/capabilities/retrieval.py (R3): weekly calendar expansion and
Vietnamese / English template retrieval (UC03, FM06).

Run:  python -m pytest tests/test_retrieval.py -v
"""

from __future__ import annotations

import json
import sys
from datetime import datetime, timedelta
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[1]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from src.capabilities.retrieval import RetrievalEngine, normalize_text, tokenize  # noqa: E402

CALENDAR = str(REPO_ROOT / "data" / "sample_calendar.json")
TEMPLATES = str(REPO_ROOT / "data" / "task_templates.json")
WEEK = datetime(2026, 10, 26)  # Monday of the benchmark reference week


@pytest.fixture()
def engine() -> RetrievalEngine:
    return RetrievalEngine(CALENDAR, TEMPLATES)


# ---------------------------------------------------------------------------
# Text normalisation
# ---------------------------------------------------------------------------

def test_normalize_removes_vietnamese_diacritics():
    assert normalize_text("Ôn thi Giữa Kỳ") == "on thi giua ky"
    assert normalize_text("Đọc slide ĐẠI SỐ") == "doc slide dai so"


def test_tokenize_keeps_technical_tokens():
    assert tokenize("Lab C++ và TCP/IP, bài C#") == ["lab", "c++", "va", "tcp/ip", "bai", "c#"]


# ---------------------------------------------------------------------------
# Weekly calendar
# ---------------------------------------------------------------------------

def test_reference_week_contains_the_seven_classes(engine):
    slots = engine.load_fixed_calendar(WEEK, WEEK + timedelta(days=7))
    classes = {s.event_id: s for s in slots if s.category in ("lecture", "lab", "meeting")}

    assert sorted(classes) == [f"FIXED_{i:02d}" for i in range(1, 8)]
    pe = classes["FIXED_01"]
    assert (pe.start_time, pe.end_time) == (datetime(2026, 10, 26, 7, 30), datetime(2026, 10, 26, 11, 10))
    assert pe.day_of_week == 2
    assert classes["FIXED_07"].start_time == datetime(2026, 10, 31, 9, 30)  # Saturday = 7


def test_calendar_repeats_every_week(engine):
    """Regression: the old file only covered 2026-10-20, so every other week had no fixed slots."""
    next_week = WEEK + timedelta(days=7)
    slots = engine.load_fixed_calendar(next_week, next_week + timedelta(days=7))
    assert any(s.event_id == "FIXED_01" and s.start_time == datetime(2026, 11, 2, 7, 30) for s in slots)


def test_sleep_crosses_midnight_and_blocks_early_morning(engine):
    slots = engine.load_fixed_calendar(datetime(2026, 10, 27, 0, 0), datetime(2026, 10, 27, 8, 0))
    sleep = [s for s in slots if s.category == "sleep"]
    assert sleep, "sleep window starting the previous evening must be included"
    assert sleep[0].start_time == datetime(2026, 10, 26, 23, 0)
    assert sleep[0].end_time == datetime(2026, 10, 27, 7, 0)


def test_every_day_has_sleep_and_meals(engine):
    slots = engine.load_fixed_calendar(WEEK, WEEK + timedelta(days=7))
    for offset in range(7):
        day = (WEEK + timedelta(days=offset)).date()
        cats = [s.category for s in slots if s.start_time.date() == day]
        assert cats.count("meal") == 2 and "sleep" in cats, day


def test_window_filters_slots(engine):
    slots = engine.load_fixed_calendar(datetime(2026, 10, 26, 10), datetime(2026, 10, 26, 12, 0))
    assert [s.event_id for s in slots] == ["FIXED_01", "ROUTINE_LUNCH"]


def test_default_window_is_reference_week(engine):
    slots = engine.load_fixed_calendar()
    assert min(s.start_time for s in slots if s.event_id == "FIXED_01") == datetime(2026, 10, 26, 7, 30)


def test_one_off_dated_slots_are_still_supported(tmp_path):
    data = {
        "metadata": {"reference_week_start": "2026-10-26"},
        "recurring_slots": [],
        "fixed_slots": [{
            "event_id": "ONE_OFF", "title": "Khám sức khỏe", "category": "personal",
            "start_time": "2026-10-27T14:00:00", "end_time": "2026-10-27T17:00:00",
        }],
    }
    path = tmp_path / "cal.json"
    path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    slots = RetrievalEngine(str(path), TEMPLATES).load_fixed_calendar(WEEK, WEEK + timedelta(days=7))
    assert [s.event_id for s in slots] == ["ONE_OFF"]


def test_classes_never_overlap_each_other(engine):
    slots = sorted(
        (s for s in engine.load_fixed_calendar(WEEK, WEEK + timedelta(days=7)) if s.category != "sleep"),
        key=lambda s: s.start_time,
    )
    for prev, curr in zip(slots, slots[1:]):
        assert prev.end_time <= curr.start_time, (prev.event_id, curr.event_id)


# ---------------------------------------------------------------------------
# Template retrieval - benchmark titles
# ---------------------------------------------------------------------------

@pytest.mark.parametrize(
    ("title", "template_id", "minutes"),
    [
        ("Ôn thi giữa kỳ môn Cấu trúc dữ liệu và Giải thuật", "TPL_DSA_MIDTERM", 360),   # TC11
        ("Đọc slide mạng máy tính bài TCP/IP", "TPL_NETWORKING_READING", 120),           # TC12
        ("Làm bài tập nhóm môn Kinh tế vi mô", "TPL_MICROECON_GROUP", 180),              # TC14
        ("Làm bài tập Đại số tuyến tính", "TPL_LINEAR_ALGEBRA_HW", 180),
        ("Làm Quiz Giải tích", "TPL_CALCULUS_QUIZ", 120),
        ("Hoàn thành bài lab OOP", "TPL_OOP_LAB", 240),
        ("Viết báo cáo đồ án Tư duy máy tính", "TPL_PROJECT_REPORT", 600),
    ],
)
def test_vietnamese_titles_hit_expected_template(engine, title, template_id, minutes):
    match = engine.retrieve_task_duration(title)
    assert match is not None, title
    assert match.template_id == template_id
    assert match.estimated_minutes == minutes
    assert match.source_provenance
    assert len(match.matched_keywords) >= 1


def test_input_without_diacritics_still_matches(engine):
    match = engine.retrieve_task_duration("on thi giua ky mon cau truc du lieu")
    assert match is not None and match.template_id == "TPL_DSA_MIDTERM"


@pytest.mark.parametrize(
    "title",
    [
        "Quay video TikTok giới thiệu câu lạc bộ",   # TC13 - unknown task (FM06)
        "Làm bài tập",                               # one generic keyword is not enough
        "Buy birthday cake for friend",
    ],
)
def test_unknown_or_too_generic_titles_miss(engine, title):
    assert engine.retrieve_task_duration(title) is None


def test_keyword_must_match_whole_words(engine):
    """'lab' must not match inside 'label'; 'report' must not match inside 'reporter'."""
    assert engine.retrieve_task_duration("Weekly label reporter meeting") is None


def test_english_templates_still_work(engine):
    match = engine.retrieve_task_duration("Schedule my Weekly Physics Lab Report")
    assert match.template_id == "TPL_02" and match.estimated_minutes == 90
    match = engine.retrieve_task_duration("Finish C++ pointer lab implementation")
    assert match.template_id == "TPL_01"


def test_best_template_wins_over_partial_overlap(engine):
    """'bài tập' alone also appears in the calculus template; the 2-phrase linear-algebra match must win."""
    match = engine.retrieve_task_duration("Bài tập Đại số tuyến tính chương 3")
    assert match.template_id == "TPL_LINEAR_ALGEBRA_HW"
    assert set(match.matched_keywords) == {"bài tập", "đại số tuyến tính"}


def test_empty_title_returns_none(engine):
    assert engine.retrieve_task_duration("   ") is None


# ---------------------------------------------------------------------------
# Data file integrity
# ---------------------------------------------------------------------------

def test_template_file_integrity(engine):
    templates = engine.load_templates()
    ids = [t["template_id"] for t in templates]
    assert len(ids) == len(set(ids))
    for t in templates:
        assert t["keywords"], t["template_id"]
        assert t["estimated_minutes"] > 0
        assert 1 <= t["default_importance"] <= 5
        assert t["source_provenance"].strip()
        assert t.get("sample_size") is None or t["sample_size"] >= 1


# ---------------------------------------------------------------------------
# Router integration: template durations are not re-decomposed
# ---------------------------------------------------------------------------

def test_template_duration_above_threshold_is_scheduled_not_decomposed(monkeypatch):
    """TC11 behaviour: a 360-min template duration keeps its session plan instead of going to the decomposer."""
    import src.orchestration.router as router
    from src.capabilities.llm_decomposer import ParseResult
    from src.schemas import TaskItem

    now = datetime(2026, 10, 26, 8, 0)
    parsed = [TaskItem(task_id="TSK_01", title="Ôn thi giữa kỳ môn Cấu trúc dữ liệu và Giải thuật",
                       deadline=datetime(2026, 10, 31, 23, 0), importance=4)]
    monkeypatch.setattr(
        router,
        "parse_request",
        lambda *_a, **_k: ParseResult(intent="ADD_TASK", tasks=[t.model_copy() for t in parsed], parser="llm"),
    )

    def _decomposer_must_not_run(*_a, **_k):
        raise AssertionError("template-sized task must not be decomposed")

    monkeypatch.setattr(router, "decompose_large_task", _decomposer_must_not_run)

    res = router.process_request("(parsed by stub)", now, calendar_path=CALENDAR, templates_path=TEMPLATES)

    assert res.route == "RETRIEVE_TEMPLATE_AND_SCHEDULE"
    assert res.status == "OK"
    assert res.template_matches[0].template_id == "TPL_DSA_MIDTERM"
    assert res.schedule_result.total_scheduled_minutes == 360
    # Every block stays inside 07:00-23:00 and outside classes (recurring calendar is respected).
    fixed = RetrievalEngine(CALENDAR, TEMPLATES).load_fixed_calendar(now, now + timedelta(days=7))
    for b in res.schedule_result.scheduled_blocks:
        assert 7 <= b.start_time.hour and (b.end_time.hour < 23 or b.end_time.hour == 23 and b.end_time.minute == 0)
        assert all(max(b.start_time, f.start_time) >= min(b.end_time, f.end_time) for f in fixed)

"""
Time-expression regression tests (v11, ADR-008).

The team's live test showed that "do it AT this time" sentences ("vào thứ 4 từ 8 giờ", "tối mai",
"cuối tuần") were read as deadlines, so the solver booked the earliest free slot - often today.
Each case in tests/data/time_expressions.json runs the full offline pipeline on an empty schedule
and checks the title and where the produced blocks land.

Run:  python -m pytest tests/test_time_expressions.py -v
"""

from __future__ import annotations

import json
import sys
from datetime import datetime
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[1]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

import src.capabilities.llm_decomposer as llm  # noqa: E402
from src.orchestration.router import process_request  # noqa: E402
from src.storage.schedule_store import ScheduleStore  # noqa: E402

DATA = json.loads((REPO_ROOT / "tests" / "data" / "time_expressions.json").read_text(encoding="utf-8"))
NOW = datetime.fromisoformat(DATA["reference_now"])
CALENDAR = str(REPO_ROOT / "tests" / "data" / "sample_calendar_fixture.json")
TEMPLATES = str(REPO_ROOT / "data" / "task_templates.json")


@pytest.fixture(autouse=True)
def offline(monkeypatch):
    monkeypatch.setattr(llm, "GENAI_AVAILABLE", False)
    monkeypatch.setenv("GEMINI_API_KEY", "your_api_key_here")


def _run(text: str, tmp_path: Path):
    store = ScheduleStore(str(tmp_path / "schedule.db"))
    return process_request(text, NOW, calendar_path=CALENDAR, templates_path=TEMPLATES, store=store)


@pytest.mark.parametrize("case", DATA["cases"], ids=[c["id"] for c in DATA["cases"]])
def test_time_expression(case, tmp_path):
    res = _run(case["input"], tmp_path)
    assert res.status == "OK", f"{case['id']}: {res.route}/{res.status} {res.error_code} {res.message}"
    task = res.extracted_tasks[0]
    assert task.title.casefold() == case["title"].casefold(), f"{case['id']}: title {task.title!r}"
    if "minutes" in case:
        assert task.estimated_minutes == case["minutes"], f"{case['id']}: minutes {task.estimated_minutes}"

    blocks = sorted(res.schedule_result.scheduled_blocks, key=lambda b: b.start_time)
    assert blocks, f"{case['id']}: nothing scheduled"

    if case["mode"] == "deadline":
        assert task.requested_start is None, f"{case['id']}: a deadline must not become a start time"
        assert task.deadline == datetime.fromisoformat(case["deadline"]), f"{case['id']}: deadline {task.deadline}"
        assert blocks[-1].end_time <= task.deadline
        return

    start, end = (datetime.fromisoformat(x) for x in case["window"])
    first, last = blocks[0].start_time, blocks[-1].end_time
    shown = f"{first:%a %d/%m %H:%M}-{last:%H:%M}"
    if case.get("exact"):
        assert (first, last) == (start, end), f"{case['id']}: booked {shown}, expected exactly {start:%a %d/%m %H:%M}-{end:%H:%M}"
    else:
        assert start <= first and last <= end, f"{case['id']}: booked {shown}, expected inside {start:%a %d/%m %H:%M}-{end:%a %H:%M}"


def test_reference_day_is_a_friday():
    assert NOW.weekday() == 4  # keeps the weekday arithmetic of the expected windows honest


# ---------------------------------------------------------------------------------------------
# Gemini path (fake client, no network): the start of a "do it at" window must survive mapping.
# ---------------------------------------------------------------------------------------------
from types import SimpleNamespace  # noqa: E402
from unittest import mock  # noqa: E402


def _fake_gemini(monkeypatch, payload: dict) -> None:
    client = SimpleNamespace(models=SimpleNamespace(generate_content=lambda *a, **k: SimpleNamespace(text=json.dumps(payload))))
    monkeypatch.setattr(llm, "genai", SimpleNamespace(Client=lambda *a, **k: client), raising=False)
    monkeypatch.setattr(llm, "types", mock.MagicMock(), raising=False)
    monkeypatch.setattr(llm, "GENAI_AVAILABLE", True)
    monkeypatch.setenv("GEMINI_API_KEY", "test-key")


def _task(title, minutes, deadline, start=None):
    return {"key": "T1", "title": title, "estimated_minutes": minutes, "importance": 3,
            "deadline_iso": deadline, "start_iso": start, "is_splittable": True, "depends_on": []}


def test_gemini_start_is_used_when_the_rules_find_no_window(monkeypatch):
    # A wording the rules do not know ("đầu tuần sau"): Gemini's window is kept.
    _fake_gemini(monkeypatch, {"intent": "ADD_TASK", "tasks": [
        _task("Ôn giải tích", 120, "2026-11-30T18:00:00", "2026-11-30T13:00:00")]})
    result = llm.parse_request("ôn giải tích 2 tiếng lúc nào rảnh đầu tuần sau", NOW)
    assert result.parser == "llm"
    assert (result.tasks[0].requested_start, result.tasks[0].deadline) == (
        datetime(2026, 11, 30, 13, 0), datetime(2026, 11, 30, 18, 0))


def test_gemini_start_without_end_gets_start_plus_duration(monkeypatch):
    _fake_gemini(monkeypatch, {"intent": "ADD_TASK", "tasks": [
        _task("Practice DSA", 120, None, "2026-12-02T08:00:00")]})
    t = llm.parse_request("practice dsa wednesday morning-ish, two hours", NOW).tasks[0]
    assert (t.requested_start, t.deadline) == (datetime(2026, 12, 2, 8, 0), datetime(2026, 12, 2, 10, 0))


def test_rules_window_wins_over_a_wrong_gemini_reading(monkeypatch):
    # Gemini read "vào thứ 4 ... từ 8 giờ" as a deadline only; the deterministic window is used.
    _fake_gemini(monkeypatch, {"intent": "ADD_TASK", "tasks": [
        _task("Thực hành DSA", 120, "2026-12-02T23:59:00")]})
    t = llm.parse_request("thực hành dsa vào thứ 4 trong 2 tiếng từ 8 giờ", NOW).tasks[0]
    assert (t.requested_start, t.deadline) == (datetime(2026, 12, 2, 8, 0), datetime(2026, 12, 2, 10, 0))


def test_deadline_words_drop_a_gemini_start(monkeypatch):
    _fake_gemini(monkeypatch, {"intent": "ADD_TASK", "tasks": [
        _task("Làm bài tập OOP", 120, "2026-12-02T23:59:00", "2026-12-02T07:00:00")]})
    t = llm.parse_request("làm bài tập OOP 2 tiếng trước thứ 4", NOW).tasks[0]
    assert t.requested_start is None and t.deadline == datetime(2026, 12, 2, 23, 59)


def test_gemini_start_sanity_checks():
    f = llm._llm_window_start
    assert f(datetime(2026, 11, 28, 20, 0), datetime(2026, 11, 28, 19, 0), 60, NOW) is None     # after its deadline
    assert f(datetime(2026, 11, 26, 19, 0), datetime(2026, 11, 26, 20, 0), 60, NOW) is None     # window already over
    assert f(datetime(2026, 11, 27, 13, 0), datetime(2026, 11, 27, 18, 0), 60, NOW) == datetime(2026, 11, 27, 15, 0)  # started


def test_prompt_explains_do_at_versus_deadline():
    prompt = llm._build_extraction_instruction(NOW)
    assert "DO-AT vs DEADLINE" in prompt and "start_iso" in prompt
    assert "start_iso" in llm._ExtractedTaskSchema.model_fields


# ---------------------------------------------------------------------------------------------
# A time / duration without a task name must not create "Task 1" (team live test, 2026-11-27).
# ---------------------------------------------------------------------------------------------
@pytest.mark.parametrize("text", ["tonight 7:00pm, 90 minutes", "tối nay 19h, 90 phút", "2 tiếng"])
def test_request_without_a_task_name_is_rejected(text, tmp_path):
    res = _run(text, tmp_path)
    assert (res.route, res.error_code) == ("REJECT_INVALID_INPUT", "ERR_MISSING_TASK_TITLE")
    assert res.committed is False


def test_named_task_with_the_same_time_is_scheduled(tmp_path):
    res = _run("đọc sách tối nay 19h, 90 phút", tmp_path)
    assert res.status == "OK" and res.extracted_tasks[0].title == "Đọc sách"


def test_gemini_failure_reason_is_reported_without_the_key(monkeypatch, tmp_path):
    def boom(*_a, **_k):
        raise RuntimeError("429 RESOURCE_EXHAUSTED for key AIzaSyFAKEFAKEFAKEFAKE123")
    client = SimpleNamespace(models=SimpleNamespace(generate_content=boom))
    monkeypatch.setattr(llm, "genai", SimpleNamespace(Client=lambda *a, **k: client), raising=False)
    monkeypatch.setattr(llm, "types", mock.MagicMock(), raising=False)
    monkeypatch.setattr(llm, "GENAI_AVAILABLE", True)
    monkeypatch.setenv("GEMINI_API_KEY", "AIzaSyFAKEFAKEFAKEFAKE123")
    res = _run("đọc sách tối nay 19h, 90 phút", tmp_path)
    assert res.parser_used == "rules_after_llm_failure"
    assert "429 RESOURCE_EXHAUSTED" in res.llm_failure_detail and "AIza" not in res.llm_failure_detail


# ---------------------------------------------------------------------------------------------
# Live check 28/11 (gemini-3.5-flash-lite): T18 wrong week, T20 "503 high demand".
# ---------------------------------------------------------------------------------------------
def test_rules_deadline_wins_over_a_gemini_deadline_in_the_wrong_week(monkeypatch):
    _fake_gemini(monkeypatch, {"intent": "ADD_TASK", "tasks": [
        _task("Làm lab OOP", 120, "2026-11-25T23:00:00")]})          # last Wednesday
    t = llm.parse_request("Làm lab OOP 2 tiếng trước 23h thứ Tư", NOW).tasks[0]
    assert t.requested_start is None and t.deadline == datetime(2026, 12, 2, 23, 0)


def _counting_client(monkeypatch, errors, payload):
    calls = {"n": 0}

    def generate(*_a, **_k):
        calls["n"] += 1
        if errors:
            raise errors.pop(0)
        return SimpleNamespace(text=json.dumps(payload))

    client = SimpleNamespace(models=SimpleNamespace(generate_content=generate))
    monkeypatch.setattr(llm, "genai", SimpleNamespace(Client=lambda *a, **k: client), raising=False)
    monkeypatch.setattr(llm, "types", mock.MagicMock(), raising=False)
    monkeypatch.setattr(llm, "GENAI_AVAILABLE", True)
    monkeypatch.setattr(llm, "SERVER_BUSY_RETRY_SECONDS", 0)
    monkeypatch.setenv("GEMINI_API_KEY", "test-key")
    return calls


class ServerError(Exception):
    pass


def test_gemini_503_high_demand_is_retried_once(monkeypatch):
    busy = ServerError("503 UNAVAILABLE. This model is currently experiencing high demand.")
    calls = _counting_client(monkeypatch, [busy], {"intent": "ADD_TASK", "tasks": [_task("Đọc sách", 60, None)]})
    result = llm.parse_request("đọc sách lúc 19h tối nay 1 tiếng", NOW)
    assert (result.parser, calls["n"]) == ("llm", 2)


def test_gemini_503_twice_falls_back_with_the_reason(monkeypatch):
    errors = [ServerError("503 UNAVAILABLE high demand"), ServerError("503 UNAVAILABLE high demand")]
    calls = _counting_client(monkeypatch, errors, {})
    result = llm.parse_request("đọc sách lúc 19h tối nay 1 tiếng", NOW)
    assert result.parser == "rules_after_llm_failure" and calls["n"] == 2
    assert "503" in result.failure_detail and result.tasks[0].title == "Đọc sách"


def test_timeout_is_still_not_retried(monkeypatch):
    calls = _counting_client(monkeypatch, [TimeoutError("read timed out")], {})
    result = llm.parse_request("đọc sách lúc 19h tối nay 1 tiếng", NOW)
    assert result.parser == "rules_after_llm_failure" and calls["n"] == 1


def test_rules_continuous_signal_wins_over_gemini_splittable(monkeypatch):
    # v11 live benchmark TC23: Gemini said splittable for "cày liền 8 tiếng"; the rules saw "liền".
    _fake_gemini(monkeypatch, {"intent": "ADD_TASK", "tasks": [
        _task("Bài tập Đại số tuyến tính", 480, "2026-12-02T23:00:00")]})
    t = llm.parse_request("Mình muốn cày liền 8 tiếng bài tập Đại số tuyến tính trong ngày thứ Tư tuần này, "
                          "hạn 23h00 tối thứ Tư.", NOW).tasks[0]
    assert t.is_splittable is False


# ---------------------------------------------------------------------------------------------
# User test 29/11: long work in a soft window is still split; an exact slot stays one block.
# ---------------------------------------------------------------------------------------------
def test_long_task_in_a_soft_window_is_split_and_stays_inside_it(tmp_path):
    res = _run("học vật lý 5 tiếng vào chủ nhật", tmp_path)
    assert res.route == "DECOMPOSE_AND_SCHEDULE"
    blocks = res.schedule_result.scheduled_blocks
    assert sum(b.duration_minutes for b in blocks) == 300
    assert all(datetime(2026, 11, 29, 7, 0) <= b.start_time and b.end_time <= datetime(2026, 11, 29, 23, 0) for b in blocks)
    assert all(b.duration_minutes <= 120 for b in blocks)


def test_evening_window_is_split_into_sessions(tmp_path):
    res = _run("học vật lý 3 tiếng vào tối chủ nhật", tmp_path)
    blocks = res.schedule_result.scheduled_blocks
    assert len(blocks) >= 2 and all(b.start_time >= datetime(2026, 11, 29, 18, 0) for b in blocks)


def test_exact_slot_is_kept_in_one_piece(tmp_path):
    res = _run("học vật lý trong 5 tiếng từ 13:00 chủ nhật", tmp_path)
    blocks = res.schedule_result.scheduled_blocks
    assert [(b.start_time, b.end_time) for b in blocks] == [(datetime(2026, 11, 29, 13, 0), datetime(2026, 11, 29, 18, 0))]
    assert "kéo dài 5 giờ liên tục" in res.message and "nghỉ" in res.message     # D11: kept whole, with a reminder


def test_short_exact_slot_has_no_break_reminder(tmp_path):
    res = _run("lúc 19h tối nay đọc sách 1 tiếng", tmp_path)
    assert "Lưu ý" not in res.message


# ---------------------------------------------------------------------------------------------
# Intra-day anti-greedy (ADR-008 D12, user test 29/11 "tự học 5 tiếng vào chủ nhật tuần sau").
# ---------------------------------------------------------------------------------------------
def _parts(blocks):
    from src.capabilities.scheduler import _part_of_day
    return [_part_of_day(b.start_time) for b in sorted(blocks, key=lambda b: b.start_time)]


def test_sessions_of_a_one_day_window_are_spread_over_the_day(tmp_path):
    res = _run("tự học 5 tiếng vào chủ nhật tuần sau", tmp_path)
    blocks = res.schedule_result.scheduled_blocks
    assert sum(b.duration_minutes for b in blocks) == 300
    assert all(b.start_time.date() == datetime(2026, 12, 6).date() for b in blocks)
    parts = _parts(blocks)
    assert {"MORNING", "AFTERNOON", "EVENING"} <= set(parts), parts          # not 4 sessions in one morning
    assert max(parts.count(p) for p in set(parts)) <= 2
    assert min(b.start_time for b in blocks).hour >= 8                          # a whole day starts at 08:00


def test_a_part_of_day_window_is_not_forced_elsewhere(tmp_path):
    res = _run("học vật lý 3 tiếng vào tối chủ nhật", tmp_path)
    assert set(_parts(res.schedule_result.scheduled_blocks)) == {"EVENING"}


def test_deadline_tasks_keep_the_ordinary_ladder(tmp_path):
    # A deadline (not a one-day window) is untouched by D12: the multi-day anti-greedy rule still applies.
    from src.capabilities.scheduler import _is_single_day_window
    res = _run("làm bài tập OOP 3 tiếng trước thứ 4", tmp_path)
    assert not any(_is_single_day_window(t) for t in res.extracted_tasks)


def test_lien_before_the_duration_means_continuous(tmp_path):
    # user test 29/11: "học vật lý liền 3 tiếng" was split into two sessions and kept "liền" in the title
    res = _run("học vật lý liền 3 tiếng vào thứ 3", tmp_path)
    task = res.extracted_tasks[0]
    assert task.title == "Học vật lý" and task.is_splittable is False
    assert len(res.schedule_result.scheduled_blocks) == 1


# ---------------------------------------------------------------------------------------------
# User test 29/11 (ADR-008 D13): "sáng thứ năm" has only 1.5 h free (classes 07-10, lunch 11:30).
# ---------------------------------------------------------------------------------------------
def test_window_too_small_is_an_overload_never_a_booking_outside_it(tmp_path):
    res = _run("học lý trong 3 tiếng vào sáng thứ năm", tmp_path)
    assert (res.status, res.error_code) == ("OVERLOAD", "ERR_INSUFFICIENT_FREE_SLOTS")
    assert res.schedule_result is None or all(
        b.start_time >= datetime(2026, 12, 3, 7, 0) for b in res.schedule_result.scheduled_blocks)
    resolution = res.overload_resolution
    assert (resolution["required_hours"], resolution["available_free_hours"], resolution["deficit_hours"]) == (3.0, 1.5, 1.5)
    assert "trong khung 07:00 03/12" in res.message
    assert any(o["action"] == "EXTEND_DEADLINE" and "khung" in o["label"] for o in resolution["options"])


def test_work_that_fits_the_small_window_is_booked_inside_it(tmp_path):
    res = _run("học lý 1 tiếng 30 phút vào sáng thứ năm", tmp_path)
    assert [(b.start_time, b.end_time) for b in res.schedule_result.scheduled_blocks] == [
        (datetime(2026, 12, 3, 10, 0), datetime(2026, 12, 3, 11, 30))]


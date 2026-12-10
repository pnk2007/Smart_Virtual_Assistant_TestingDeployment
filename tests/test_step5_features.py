"""
Tests for the Step 5 features (ADR-005): persistence across requests, schedule queries (UC04),
approval of decompositions (UC05), multi-turn clarification (UC06), urgent insertion and busy
time (UC08), overload analysis (UC09), user-fixed times, the hard 6 h/day cap and anti-greedy.

The sentences and data here are NOT the benchmark ones. All offline.
Run:  python -m pytest tests/test_step5_features.py -v
"""

from __future__ import annotations

import sys
from datetime import datetime, timedelta
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[1]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

import src.capabilities.llm_decomposer as llm  # noqa: E402
import src.orchestration.router as router  # noqa: E402
from src.capabilities.query_service import parse_query_filter, run_query  # noqa: E402
from src.capabilities.reoptimizer import free_capacity, insert_urgent  # noqa: E402
from src.capabilities.retrieval import RetrievalEngine  # noqa: E402
from src.capabilities.scheduler import IntervalScheduler, calculate_priority_score, schedule_tasks  # noqa: E402
from src.orchestration.router import approve_proposal, process_request  # noqa: E402
from src.schemas import ScheduledBlock, TaskItem  # noqa: E402
from src.storage.schedule_store import ScheduleStore  # noqa: E402

NOW = datetime(2026, 10, 26, 8, 0)  # Monday 08:00
CALENDAR = str(REPO_ROOT / "tests" / "data" / "sample_calendar_fixture.json")
TEMPLATES = str(REPO_ROOT / "data" / "task_templates.json")


@pytest.fixture(autouse=True)
def offline(monkeypatch):
    monkeypatch.setattr(llm, "GENAI_AVAILABLE", False)
    monkeypatch.setenv("GEMINI_API_KEY", "your_api_key_here")


@pytest.fixture
def store():
    return ScheduleStore()


def run(text, store, now=NOW, **kw):
    return process_request(text, now, calendar_path=CALENDAR, templates_path=TEMPLATES, store=store, **kw)


def fixed(now=NOW, days=8):
    return RetrievalEngine(CALENDAR, TEMPLATES).load_fixed_calendar(now, now + timedelta(days=days))


def seed(store, task_id, title, start, minutes, importance, deadline):
    task = TaskItem(task_id=task_id, title=title, estimated_minutes=minutes, importance=importance, deadline=deadline)
    task.priority_score = calculate_priority_score(task, NOW)
    block = ScheduledBlock(block_id=f"{task_id}_{start:%Y%m%d%H%M}", task_id=task_id, title=title, start_time=start,
                           end_time=start + timedelta(minutes=minutes), duration_minutes=minutes,
                           priority_score=task.priority_score)
    store.add_existing(task, [block])
    return task, block


def no_overlap(blocks):
    ordered = sorted(blocks, key=lambda b: b.start_time)
    return all(a.end_time <= b.start_time for a, b in zip(ordered, ordered[1:]))


# ---------------------------------------------------------------------------
# Store
# ---------------------------------------------------------------------------

def test_commit_assigns_store_ids_and_rewrites_references(store):
    tasks = [TaskItem(task_id="TSK_01", title="A", estimated_minutes=60, deadline=NOW + timedelta(days=1)),
             TaskItem(task_id="TSK_02", title="B", estimated_minutes=60, deadline=NOW + timedelta(days=1),
                      dependencies=["TSK_01"])]
    block = ScheduledBlock(block_id="x", task_id="TSK_02", title="B", start_time=NOW, end_time=NOW + timedelta(hours=1),
                           duration_minutes=60, priority_score=1.0)
    assert store.commit_schedule(tasks, [block]) == {"TSK_01": "T0001", "TSK_02": "T0002"}
    assert store.task("T0002").dependencies == ["T0001"]
    assert store.blocks()[0].task_id == "T0002"
    # A second request numbers on from the last id (the parser restarts at TSK_01 every time).
    assert store.commit_schedule([tasks[0]], []) == {"TSK_01": "T0003"}


# ---------------------------------------------------------------------------
# Persistence across requests + hard daily cap
# ---------------------------------------------------------------------------

def test_later_requests_respect_earlier_blocks_and_the_daily_cap(store):
    first = run("Ôn chương 1 Vật lý 3 tiếng trước 23h tối nay", store)
    second = run("Ôn chương 2 Vật lý 3 tiếng trước 23h tối nay", store)
    assert first.committed and second.committed

    all_blocks = store.blocks()
    assert no_overlap(all_blocks)
    assert sum(b.duration_minutes for b in all_blocks if b.start_time.date() == NOW.date()) == 360

    third = run("Ôn chương 3 Vật lý 1 tiếng trước 23h tối nay", store)
    assert (third.route, third.status, third.error_code) == ("OVERLOAD_WARNING", "OVERLOAD", "ERR_INSUFFICIENT_FREE_SLOTS")
    assert third.overload_resolution["available_free_hours"] == 0
    assert third.committed is False and len(store.blocks()) == len(all_blocks)


def test_option_b_is_not_offered_when_the_partial_plan_is_empty(store):
    # Monday: 270 of the 360 cap minutes already booked -> 1.5 h of capacity left, but the 5 h
    # request gets no session at all, so "schedule only what fits" (B) would commit nothing.
    seed(store, "T0001", "Đọc thêm", datetime(2026, 10, 26, 10, 0), 90, 3, datetime(2026, 11, 1, 23, 0))
    seed(store, "T0002", "Làm lab", datetime(2026, 10, 26, 16, 0), 120, 3, datetime(2026, 11, 1, 23, 0))
    seed(store, "T0003", "Ôn bài", datetime(2026, 10, 26, 19, 0), 60, 3, datetime(2026, 11, 1, 23, 0))
    res = run("Ôn thi cuối kỳ 5 tiếng trước 23h tối nay", store)
    assert (res.status, res.error_code) == ("OVERLOAD", "ERR_INSUFFICIENT_FREE_SLOTS")
    assert res.schedule_result.scheduled_blocks == [] and res.proposal_id is None
    assert res.overload_resolution["available_free_hours"] == 1.5           # the numbers are unchanged
    ids = [o["id"] for o in res.overload_resolution["options"]]
    assert "PARTIAL" not in {o["action"] for o in res.overload_resolution["options"]}
    assert ids == ["A", "C", "D"]                                           # letters keep their UC09 meaning


def test_option_b_is_offered_with_a_proposal_when_part_of_the_plan_fits(store):
    res = run("Ôn thi 3 tiếng trước 23h tối nay, Làm lab 3 tiếng trước 23h tối nay, "
              "Đọc slide 1 tiếng trước 23h tối nay", store)
    assert res.status == "OVERLOAD" and res.schedule_result.scheduled_blocks and res.proposal_id
    assert "PARTIAL" in {o["action"] for o in res.overload_resolution["options"]}
    assert approve_proposal(res.proposal_id, NOW, store).committed


def test_option_b_states_the_hours_of_the_saved_partial_plan(store):
    # Monday has 6 h of capacity, but the solver places whole sessions: only 4 h of the 7 h fit.
    # B used to announce the 6 h capacity although approving it committed 4 h (ADR-007 D12).
    res = run("Ôn thi Giải tích 4 tiếng trước 23h tối nay, Làm bài tập Vật lý 3 tiếng trước 23h tối nay", store)
    assert (res.status, res.error_code) == ("OVERLOAD", "ERR_INSUFFICIENT_FREE_SLOTS") and res.proposal_id
    resolution = res.overload_resolution
    assert (resolution["required_hours"], resolution["available_free_hours"], resolution["deficit_hours"]) == (7.0, 6.0, 1.0)

    planned_minutes = sum(b.duration_minutes for b in res.schedule_result.scheduled_blocks)
    assert planned_minutes == 240
    option_b = next(o for o in resolution["options"] if o["action"] == "PARTIAL")
    assert (option_b["scheduled_hours"], option_b["unscheduled_hours"]) == (4.0, 3.0)
    assert option_b["label"] == "Chỉ xếp 4 giờ trước hạn, để lại 3 giờ chưa xếp"
    assert "6 giờ" not in option_b["label"]

    approved = approve_proposal(res.proposal_id, NOW, store)
    assert approved.committed and approved.schedule_result.total_scheduled_minutes == planned_minutes


def test_non_splittable_task_longer_than_cap_is_not_decomposed(store, monkeypatch):
    monkeypatch.setattr(router, "decompose_large_task", lambda *_a: (_ for _ in ()).throw(AssertionError("no")))
    res = run("Ngồi liền 7 tiếng làm đồ án trước 23h thứ Sáu", store)
    assert res.error_code == "ERR_DAILY_CAP_EXCEEDED"
    assert res.overload_resolution["requested_single_day_hours"] == 7.0
    assert {o["action"] for o in res.overload_resolution["options"]} >= {"SPLIT_ACROSS_DAYS", "RAISE_DAILY_CAP"}


# ---------------------------------------------------------------------------
# UC04 queries
# ---------------------------------------------------------------------------

@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("Liệt kê việc ưu tiên thấp tuần sau", {"query_type": "TASK_LIST", "priority": "LOW", "time_range": "NEXT_WEEK"}),
        ("Ngày mai mình còn rảnh lúc nào?", {"query_type": "FREE_SLOTS", "day_of_week": 3}),
        ("Thống kê giờ học từng ngày tuần này", {"query_type": "WORKLOAD_SUMMARY", "time_range": "CURRENT_WEEK"}),
    ],
)
def test_query_filter(text, expected):
    flt = parse_query_filter(text, NOW)
    assert all(flt.get(k) == v for k, v in expected.items()), flt


def test_queries_answer_from_the_store_without_the_llm(store, monkeypatch):
    seed(store, "T0001", "Làm lab Mạng", datetime(2026, 10, 27, 19, 0), 120, 4, datetime(2026, 10, 29, 23, 0))
    seed(store, "T0002", "Đọc báo", datetime(2026, 10, 27, 14, 0), 60, 2, datetime(2026, 10, 30, 23, 0))
    monkeypatch.setattr(router, "parse_request", lambda *_a, **_k: (_ for _ in ()).throw(AssertionError("LLM called")))

    listing = run("Cho mình xem các việc ưu tiên cao chưa làm tuần này", store)
    assert (listing.route, listing.status, listing.parser_used) == ("QUERY_SCHEDULE", "QUERY_RESULT", "none")
    assert [t["title"] for t in listing.query_result["tasks"]] == ["Làm lab Mạng"]
    assert listing.query_result["remaining_minutes"] == 120

    free = run("Thứ Ba tuần này mình còn trống khung giờ nào?", store)
    slots = [(s["start"], s["end"]) for s in free.query_result["free_slots"]]
    assert ("19:00", "21:00") not in slots and all(not (s <= "19:00" < e) for s, e in slots)

    summary = run("Thống kê số giờ đã xếp từng ngày tuần này", store)
    assert summary.query_result["total_minutes"] == 180
    assert summary.query_result["peak_day"] == "2026-10-27"


# ---------------------------------------------------------------------------
# UC05 approval
# ---------------------------------------------------------------------------

def test_decomposition_waits_for_approval_then_commits(store):
    res = run("Viết luận văn chương 1 khoảng 9 tiếng trước 23h Chủ nhật", store)
    assert (res.route, res.status) == ("DECOMPOSE_AND_SCHEDULE", "PENDING_APPROVAL")
    assert store.blocks() == [] and res.committed is False

    approved = approve_proposal(res.proposal_id, NOW, store)
    assert approved.status == "OK" and approved.committed
    parts = store.tasks()
    assert len(parts) >= 2 and sum(t.estimated_minutes for t in parts) == 540
    assert all(p.dependencies == [prev.task_id] for prev, p in zip(parts, parts[1:]))
    assert approve_proposal(res.proposal_id, NOW, store).error_code == "ERR_PROPOSAL_NOT_FOUND"


def test_outdated_proposal_is_refused(store):
    res = run("Viết luận văn chương 2 khoảng 9 tiếng trước 23h Chủ nhật", store)
    first_block = res.schedule_result.scheduled_blocks[0]
    seed(store, "T0099", "Việc chen vào", first_block.start_time, 30, 3, NOW + timedelta(days=3))
    assert approve_proposal(res.proposal_id, NOW, store).error_code == "ERR_PROPOSAL_OUTDATED"
    assert [t.task_id for t in store.tasks()] == ["T0099"]


# ---------------------------------------------------------------------------
# UC06 multi-turn clarification
# ---------------------------------------------------------------------------

def test_answer_accepting_the_suggestion_completes_the_draft(store):
    ask = run("Nhớ xếp lịch làm bài tập Đại số tuyến tính nhé", store)
    assert ask.status == "CLARIFICATION_NEEDED" and ask.draft_id and store.blocks() == []

    done = run("ok theo gợi ý, hạn tối thứ Sáu", store, draft_id=ask.draft_id)
    assert done.status == "OK" and done.committed
    task = done.extracted_tasks[0]
    assert task.estimated_minutes == 180 and task.deadline == datetime(2026, 10, 30, 23, 59)

    again = run("ok", store, draft_id=ask.draft_id)
    assert again.error_code == "ERR_DRAFT_NOT_FOUND"


def test_answer_with_an_explicit_duration_wins_over_the_suggestion(store):
    ask = run("Nhớ xếp lịch làm bài tập Đại số tuyến tính nhé", store)
    done = run("2 tiếng, trước thứ Năm", store, draft_id=ask.draft_id)
    assert done.extracted_tasks[0].estimated_minutes == 120


def test_partial_answer_asks_again_with_a_new_draft(store):
    ask = run("Quay video giới thiệu đồ án trước thứ Sáu", store)
    assert ask.missing_fields == ["estimated_minutes"]
    still = run("hạn thứ Sáu nhé", store, draft_id=ask.draft_id)
    assert still.status == "CLARIFICATION_NEEDED" and still.draft_id and still.draft_id != ask.draft_id


# ---------------------------------------------------------------------------
# UC08 urgent insertion and busy time
# ---------------------------------------------------------------------------

def test_urgent_task_uses_free_time_before_preempting(store):
    seed(store, "LOW1", "Đọc thêm", datetime(2026, 10, 26, 16, 0), 120, 2, datetime(2026, 11, 1, 23, 0))
    res = run("Khẩn cấp, nộp bài tập Hóa 1 tiếng trước 21h tối nay", store)
    assert res.route == "REOPTIMIZE_SCHEDULE" and res.status == "OK"
    assert res.preempted_task_ids == []                         # free time existed: nothing moved
    low = [b for b in store.blocks() if b.task_id == "LOW1"]
    assert len(low) == 1 and low[0].start_time == datetime(2026, 10, 26, 16, 0)   # LOW1 untouched


def test_urgent_preempts_the_lowest_priority_block_only_when_needed():
    now = datetime(2026, 10, 28, 15, 0)   # Wednesday, lecture until 15:00, dinner 18:00-19:00
    lookup, existing = {}, []
    for task_id, start, imp in (("MID", datetime(2026, 10, 28, 15, 0), 3), ("LOW", datetime(2026, 10, 28, 19, 0), 2)):
        t = TaskItem(task_id=task_id, title=task_id, estimated_minutes=120, importance=imp, deadline=datetime(2026, 11, 1, 23, 0))
        lookup[task_id] = t
        existing.append(ScheduledBlock(block_id=f"b_{task_id}", task_id=task_id, title=task_id, start_time=start,
                                       end_time=start + timedelta(hours=2), duration_minutes=120, priority_score=0))
    urgent = TaskItem(task_id="U", title="Quiz", estimated_minutes=120, importance=5, deadline=datetime(2026, 10, 28, 21, 0))
    plan = insert_urgent(urgent, fixed(now), existing, lookup, now, now + timedelta(days=5))
    assert plan.ok and plan.preempted_task_ids == ["LOW"]           # lowest priority victim, not MID
    assert plan.urgent_blocks[0].start_time == datetime(2026, 10, 28, 19, 0)
    assert "LOW" in plan.moved_task_ids and not plan.unplaced


def test_busy_time_is_locked_and_affects_later_requests(store):
    seed(store, "T0001", "Làm lab", datetime(2026, 10, 26, 19, 0), 120, 3, datetime(2026, 10, 29, 23, 0))
    busy = run("Tối nay từ 19h đến 23h mình bận đột xuất, dời lịch giúp mình", store)
    assert (busy.route, busy.status) == ("REOPTIMIZE_SCHEDULE", "OK")
    assert busy.rescheduled_task_ids == ["T0001"]
    assert busy.blocked_interval == {"start": "2026-10-26 19:00:00", "end": "2026-10-26 23:00:00"}
    moved = store.blocks()[0]
    assert not (moved.start_time < datetime(2026, 10, 26, 23, 0) and datetime(2026, 10, 26, 19, 0) < moved.end_time)

    # The busy time is stored: a later question about today's free time no longer offers 19:00-23:00.
    assert [s.event_id for s in store.busy_slots(NOW, NOW + timedelta(days=1))] == ["BUSY_202610261900"]
    free = run("Hôm nay mình còn trống lúc nào?", store)
    assert all(s["end"] <= "19:00" for s in free.query_result["free_slots"]), free.query_result


def test_busy_report_without_times_asks_for_the_window(store):
    res = run("Mình bận đột xuất, dời lịch giúp mình", store)
    assert res.status == "CLARIFICATION_NEEDED" and res.missing_fields == ["time_window"]


# ---------------------------------------------------------------------------
# User-fixed time (TC24 behaviour, free case)
# ---------------------------------------------------------------------------

def test_user_fixed_time_is_kept_exactly_when_free(store):
    res = run("Học nhóm Giải tích từ 19h đến 21h tối thứ Năm", store)
    assert res.status == "OK" and res.committed
    block = res.schedule_result.scheduled_blocks[0]
    assert (block.start_time, block.end_time) == (datetime(2026, 10, 29, 19, 0), datetime(2026, 10, 29, 21, 0))


def test_user_fixed_time_on_a_booked_block_is_refused(store):
    seed(store, "T0001", "Làm lab", datetime(2026, 10, 29, 20, 0), 60, 3, datetime(2026, 10, 30, 23, 0))
    res = run("Học nhóm Giải tích từ 19h đến 21h tối thứ Năm", store)
    assert res.error_code == "ERR_FIXED_COMMITMENT_CONFLICT"
    assert res.conflicting_fixed_event_ids == ["T0001_202610292000"]


# ---------------------------------------------------------------------------
# UC09 capacity arithmetic (hand-checked)
# ---------------------------------------------------------------------------

def test_free_capacity_counts_cap_and_booked_blocks():
    # Monday 08:00 -> 23:00: free 10:00-11:30, 12:45-13:00, 16:00-18:00, 19:00-23:00 = 465 min, cap 360.
    assert free_capacity(fixed(), [], NOW, datetime(2026, 10, 26, 23, 0))["total_minutes"] == 360
    booked = [ScheduledBlock(block_id="b", task_id="x", title="x", start_time=datetime(2026, 10, 26, 19, 0),
                             end_time=datetime(2026, 10, 26, 21, 0), duration_minutes=120, priority_score=0)]
    # 360 - 120 booked = 240 left under the cap (free time is still larger).
    assert free_capacity(fixed(), booked, NOW, datetime(2026, 10, 26, 23, 0))["total_minutes"] == 240


# ---------------------------------------------------------------------------
# Scheduler fixes
# ---------------------------------------------------------------------------

def test_anti_greedy_spreads_low_priority_far_deadline_tasks():
    # 30-min tasks: without the rule the first two would sit back to back in Monday morning.
    tasks = [TaskItem(task_id=f"L{i}", title=f"Đọc thêm {i}", estimated_minutes=30,
                      deadline=datetime(2026, 11, 1, 23, 0), importance=2) for i in range(3)]
    res = schedule_tasks(tasks, fixed(), NOW, NOW + timedelta(days=7))
    part_of = {b.task_id: (b.start_time.date(), IntervalScheduler._infer_window_type(b.start_time))
               for b in res.scheduled_blocks}
    parts = [part_of["L0"], part_of["L1"]]
    # The rule (P < 55, deadline > 3 days away, fewer than z = 2 tasks that day) keeps the first two
    # tasks out of the same part of the day; without it both land in Monday morning (10:00 and 10:45).
    assert parts[0] != parts[1], parts


def test_router_never_uses_the_8h_soft_ceiling(store, tmp_path):
    # A calendar with only sleep: 15 free hours today, so only the 6 h cap can stop the solver.
    calendar = tmp_path / "empty_day.json"
    calendar.write_text(
        '{"recurring_slots": [{"event_id": "SLEEP", "title": "Ngủ", "category": "sleep", '
        '"days_of_week": [2,3,4,5,6,7,8], "start_time": "23:00", "end_time": "07:00"}], "fixed_slots": []}',
        encoding="utf-8",
    )
    res = process_request("Ôn thi 3 tiếng trước 23h tối nay, Làm lab 3 tiếng trước 23h tối nay, "
                          "Đọc slide 1 tiếng trước 23h tối nay", NOW, calendar_path=str(calendar),
                          templates_path=TEMPLATES, store=store)
    assert (res.status, res.error_code) == ("OVERLOAD", "ERR_INSUFFICIENT_FREE_SLOTS")
    assert res.schedule_result.total_scheduled_minutes == 360
    assert res.overload_resolution["available_free_hours"] == 6.0
    assert any(o["action"] == "RAISE_DAILY_CAP" for o in res.overload_resolution["options"])


def test_daily_cap_verifier_counts_booked_blocks():
    from src.safety.guardrails import verify_daily_cap

    def blk(hour, minutes):
        start = datetime(2026, 10, 26, hour, 0)
        return ScheduledBlock(block_id=f"b{hour}", task_id="t", title="t", start_time=start,
                              end_time=start + timedelta(minutes=minutes), duration_minutes=minutes, priority_score=0)

    assert verify_daily_cap([blk(10, 120)], [blk(14, 240)], 360) is True
    assert verify_daily_cap([blk(10, 121)], [blk(14, 240)], 360) is False


def test_unexpected_error_in_a_branch_is_not_a_crash(store, monkeypatch):
    monkeypatch.setattr(router, "analyse_overload", lambda *_a, **_k: 1 / 0)
    res = run("Ngồi liền 7 tiếng làm đồ án trước 23h thứ Sáu", store)
    assert (res.route, res.status, res.error_code) == ("FALLBACK_MANUAL_MODE", "FALLBACK", "ERR_SOLVER_FAILURE")
    assert store.snapshot() == ScheduleStore().snapshot()

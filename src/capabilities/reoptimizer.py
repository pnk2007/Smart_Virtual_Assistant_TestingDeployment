"""
Module: src/capabilities/reoptimizer.py  (UC08 + UC09 - Step 5, ADR-005)

Deterministic re-planning on top of the existing solver (scheduler.schedule_tasks):

    free_capacity()       how many study minutes are really left before a time (calendar, blocks
                          already booked, 6 h/day cap)
    analyse_overload()    which overload it is (ERR_DAILY_CAP_EXCEEDED / ERR_INSUFFICIENT_FREE_SLOTS)
                          and 2-4 concrete options with numbers (UC09)
    pinned_conflicts()    a user-fixed time ("từ 8h đến 10h") that hits a class (ERR_FIXED_COMMITMENT_CONFLICT)
    insert_urgent()       urgent task: use free time first; ONLY if none is left before its deadline,
                          preempt the lowest-priority block that makes room and re-place it (UC08)
    block_out()           the user is busy in a window: lock it and move the affected blocks (UC08)

All functions are pure: they take data and return results; the router decides what to store.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from typing import Optional

from src.capabilities.scheduler import (
    BREAK_DURATION_MINUTES,
    DAILY_CAP_HARD_MINUTES,
    DAILY_CAP_SOFT_CEILING_MINUTES,
    calculate_priority_score,
    get_free_intervals,
    schedule_tasks,
)
from src.schemas import FixedSlot, ScheduledBlock, ScheduleResult, TaskItem

ERR_INSUFFICIENT_FREE_SLOTS = "ERR_INSUFFICIENT_FREE_SLOTS"
ERR_DAILY_CAP_EXCEEDED = "ERR_DAILY_CAP_EXCEEDED"
ERR_FIXED_COMMITMENT_CONFLICT = "ERR_FIXED_COMMITMENT_CONFLICT"


def _hours(minutes: float) -> float:
    return round(minutes / 60, 2)


def _h(minutes: float) -> str:
    """Hours for Vietnamese text: 3.5 -> '3,5'."""
    return f"{_hours(minutes):g}".replace(".", ",")


def _blocks_as_busy(blocks: list[ScheduledBlock], pad_minutes: int) -> list[FixedSlot]:
    pad = timedelta(minutes=pad_minutes)
    return [
        FixedSlot(event_id=b.block_id, title=b.title, category="busy",
                  start_time=b.start_time - pad, end_time=b.end_time + pad)
        for b in blocks
    ]


# =====================================================================
# CAPACITY
# =====================================================================

def free_capacity(
    fixed_slots: list[FixedSlot],
    existing_blocks: list[ScheduledBlock],
    start: datetime,
    end: datetime,
    daily_cap: int = DAILY_CAP_HARD_MINUTES,
) -> dict:
    """
    Study minutes still available in [start, end): per day, min(free time, cap - already booked).
    Free time excludes the calendar and booked blocks (with the 15-min break around them).
    It is an UPPER bound: breaks between the new sessions themselves are not subtracted.
    """
    if end <= start:
        return {"total_minutes": 0, "per_day": {}}
    busy = list(fixed_slots) + _blocks_as_busy(existing_blocks, BREAK_DURATION_MINUTES)
    free_per_day: dict[date, int] = {}
    for s, e in get_free_intervals(start, end, busy):
        cursor = s
        while cursor < e:
            day_end = datetime.combine(cursor.date() + timedelta(days=1), datetime.min.time())
            piece_end = min(e, day_end)
            free_per_day[cursor.date()] = free_per_day.get(cursor.date(), 0) + int((piece_end - cursor).total_seconds() // 60)
            cursor = piece_end
    booked: dict[date, int] = {}
    for b in existing_blocks:
        booked[b.start_time.date()] = booked.get(b.start_time.date(), 0) + b.duration_minutes
    per_day = {d: max(0, min(free, daily_cap - booked.get(d, 0))) for d, free in free_per_day.items()}
    return {"total_minutes": sum(per_day.values()), "per_day": {d.isoformat(): m for d, m in sorted(per_day.items())}}


# =====================================================================
# OVERLOAD ANALYSIS (UC09)
# =====================================================================

def analyse_overload(
    new_tasks: list[TaskItem],
    fixed_slots: list[FixedSlot],
    existing_blocks: list[ScheduledBlock],
    existing_tasks: dict[str, TaskItem],
    now: datetime,
    partial_plan_minutes: int = 0,
) -> tuple[str, dict, str]:
    """
    Returns (error_code, overload_resolution, Vietnamese message) for an infeasible request.

    partial_plan_minutes  minutes of the partial plan the router saved as a proposal (sum of its
                          blocks' duration_minutes). Option B ("schedule only what fits") is executed
                          by approving that plan, so B is offered only when it is > 0 and states
                          exactly those hours - not the capacity upper bound (ADR-007 D11, D12).
    """
    too_long = [t for t in new_tasks if not t.is_splittable and (t.estimated_minutes or 0) > DAILY_CAP_HARD_MINUTES]
    if too_long:
        task = too_long[0]
        minutes = task.estimated_minutes or 0
        options = [
            {"id": "A", "action": "SPLIT_ACROSS_DAYS",
             "label": f"Chia '{task.title}' thành nhiều buổi, tối đa 6 giờ mỗi ngày"},
            {"id": "B", "action": "REDUCE_DURATION", "label": "Giảm thời lượng xuống còn 6 giờ"},
        ]
        if minutes <= DAILY_CAP_SOFT_CEILING_MINUTES:
            options.append({"id": "C", "action": "RAISE_DAILY_CAP",
                            "label": f"Cho phép hôm đó học {_h(minutes)} giờ (vượt trần 6 giờ, dễ mệt)"})
        resolution = {
            "is_overloaded": True, "reason": "DAILY_CAP", "task_id": task.task_id,
            "daily_cap_hours": _hours(DAILY_CAP_HARD_MINUTES), "requested_single_day_hours": _hours(minutes),
            "options": options,
        }
        message = (
            f"'{task.title}' cần {_h(minutes)} giờ liền trong một ngày, vượt trần 6 giờ/ngày. "
            "Bạn chọn một phương án bên dưới nhé."
        )
        return ERR_DAILY_CAP_EXCEEDED, resolution, message

    deadlines = [t.deadline for t in new_tasks if t.deadline is not None]
    horizon = max(deadlines) if deadlines else now + timedelta(days=7)
    required = sum(t.estimated_minutes or 0 for t in new_tasks)
    # v11 (ADR-008 D13): a "do it at" window only counts the free time inside the window
    # ("sáng thứ năm" = Thursday 07:00-12:00), not everything between now and its end.
    starts = [t.requested_start for t in new_tasks]
    window_start = max(now, min(starts)) if starts and all(x is not None for x in starts) else now
    in_window = window_start > now
    available = free_capacity(fixed_slots, existing_blocks, window_start, horizon)["total_minutes"]
    deficit = max(0, required - available)

    top_score = max((calculate_priority_score(t, now) for t in new_tasks), default=0.0)
    movable = []
    for b in existing_blocks:
        owner = existing_tasks.get(b.task_id)
        if owner is None or not (window_start < b.end_time and b.start_time < horizon):
            continue
        if calculate_priority_score(owner, now) < top_score:
            movable.append(b)
    options = []
    if movable:
        freed = sum(b.duration_minutes for b in movable)
        names = ", ".join(sorted({existing_tasks[b.task_id].title for b in movable}))
        options.append({"id": "A", "action": "MOVE_LOWER_PRIORITY",
                        "label": f"Dời việc ít ưu tiên hơn ({names}) sang sau, giải phóng tối đa {_h(freed)} giờ",
                        "block_ids": [b.block_id for b in movable]})
    if partial_plan_minutes > 0:
        # The capacity (`available`) is an upper bound; the solver places whole sessions, so the
        # saved plan can be smaller. B describes what approving it really commits.
        unscheduled = max(0, required - partial_plan_minutes)
        options.append({"id": "B", "action": "PARTIAL",
                        "label": f"Chỉ xếp {_h(partial_plan_minutes)} giờ trước hạn, để lại {_h(unscheduled)} giờ chưa xếp",
                        "scheduled_hours": _hours(partial_plan_minutes), "unscheduled_hours": _hours(unscheduled)})
    extra = free_capacity(fixed_slots, existing_blocks, window_start, horizon, DAILY_CAP_SOFT_CEILING_MINUTES)["total_minutes"] - available
    if extra > 0:
        options.append({"id": "C", "action": "RAISE_DAILY_CAP",
                        "label": f"Tăng trần lên 8 giờ/ngày, thêm tối đa {_h(extra)} giờ (dễ mệt)"})
    options.append({"id": "D", "action": "EXTEND_DEADLINE",
                    "label": "Chọn khung giờ khác hoặc rộng hơn (ví dụ cả ngày thay vì một buổi)" if in_window
                    else "Lùi hạn chót để có thêm thời gian"})

    resolution = {
        "is_overloaded": True, "reason": "INSUFFICIENT_FREE_SLOTS",
        "window_start": window_start.isoformat() if in_window else None,
        "required_hours": _hours(required), "available_free_hours": _hours(available),
        "deficit_hours": _hours(deficit), "deadline": horizon.isoformat(), "options": options,
    }
    where = (f"trong khung {window_start:%H:%M} {window_start:%d/%m}–{horizon:%H:%M} {horizon:%d/%m}"
             if in_window else "trước hạn")
    if deficit > 0:
        message = (
            f"Không đủ thời gian: cần {_h(required)} giờ nhưng {where} chỉ còn tối đa "
            f"{_h(available)} giờ học (đã tính lịch cố định, việc đã xếp và trần 6 giờ/ngày). "
            f"Thiếu {_h(deficit)} giờ. Bạn chọn một phương án bên dưới nhé."
        )
    else:
        # Capacity covers the hours on paper, but the free gaps are too short or scattered for
        # 60-90 min sessions with 15 min breaks (it used to say "Thiếu 0 giờ").
        message = (
            f"Gần như kín lịch: cần {_h(required)} giờ, {where} còn {_h(available)} giờ trống, nhưng các "
            "khoảng trống quá ngắn hoặc rời rạc cho các buổi học 60–90 phút có nghỉ 15 phút, nên không xếp hết được. "
            "Bạn chọn một phương án bên dưới nhé."
        )
    return ERR_INSUFFICIENT_FREE_SLOTS, resolution, message


# =====================================================================
# PINNED TIME (TC24)
# =====================================================================

def pinned_conflicts(task: TaskItem, fixed_slots: list[FixedSlot], existing_blocks: list[ScheduledBlock]) -> list[str]:
    """Ids of fixed events / booked blocks that overlap the time the user fixed for this task."""
    if task.requested_start is None or not task.estimated_minutes:
        return []
    start = task.requested_start
    end = start + timedelta(minutes=task.estimated_minutes)
    hits = [f.event_id for f in fixed_slots if f.start_time < end and start < f.end_time]
    hits += [b.block_id for b in existing_blocks if b.start_time < end and start < b.end_time]
    return list(dict.fromkeys(hits))


def pinned_block(task: TaskItem, now: datetime) -> ScheduledBlock:
    start = task.requested_start
    return ScheduledBlock(
        block_id=f"BLK_{task.task_id}", task_id=task.task_id, title=task.title,
        start_time=start, end_time=start + timedelta(minutes=task.estimated_minutes or 0),
        duration_minutes=task.estimated_minutes or 0, priority_score=calculate_priority_score(task, now),
        entry_type=task.entry_type,
        group_id=task.group_id,
        group_order=task.group_order,
        recurrence_rule=task.recurrence_rule,
        series_id=task.series_id,
    )


# =====================================================================
# URGENT INSERTION AND BLOCKED TIME (UC08)
# =====================================================================

@dataclass
class ReplanResult:
    ok: bool
    new_blocks: list[ScheduledBlock] = field(default_factory=list)       # blocks to add
    removed_block_ids: list[str] = field(default_factory=list)           # booked blocks to delete
    preempted_task_ids: list[str] = field(default_factory=list)
    moved_task_ids: list[str] = field(default_factory=list)
    unplaced: list[TaskItem] = field(default_factory=list)               # moved work that no longer fits
    urgent_blocks: list[ScheduledBlock] = field(default_factory=list)


def _schedule(tasks, fixed, now, end, existing) -> ScheduleResult:
    return schedule_tasks(tasks, fixed, now, end, existing_blocks=existing, allow_soft_ceiling=False)


def _remaining_work(blocks: list[ScheduledBlock], existing_tasks: dict[str, TaskItem], now: datetime) -> list[TaskItem]:
    """One task per owner of the removed blocks, with only the removed minutes left to do."""
    minutes: dict[str, int] = {}
    for b in blocks:
        minutes[b.task_id] = minutes.get(b.task_id, 0) + b.duration_minutes
    work = []
    for task_id, mins in minutes.items():
        owner = existing_tasks.get(task_id)
        base = owner.model_copy(deep=True) if owner else TaskItem(task_id=task_id, title=task_id)
        base.estimated_minutes = mins
        base.dependencies = []          # prerequisites were already respected by the original plan
        base.requested_start = None
        if base.deadline is None:
            base.deadline = now + timedelta(days=7)
        work.append(base)
    return work


def insert_urgent(
    task: TaskItem,
    fixed_slots: list[FixedSlot],
    existing_blocks: list[ScheduledBlock],
    existing_tasks: dict[str, TaskItem],
    now: datetime,
    window_end: datetime,
) -> ReplanResult:
    first = _schedule([task], fixed_slots, now, window_end, existing_blocks)
    if first.status == "SUCCESS":
        return ReplanResult(ok=True, new_blocks=first.scheduled_blocks, urgent_blocks=first.scheduled_blocks)

    urgent_score = calculate_priority_score(task, now)
    deadline = task.deadline or window_end
    candidates = []
    for b in existing_blocks:
        owner = existing_tasks.get(b.task_id)
        if owner is None or not (now < b.end_time and b.start_time < deadline):
            continue
        score = calculate_priority_score(owner, now)
        if score < urgent_score:
            candidates.append((score, b.start_time, b))
    for _score, _start, victim in sorted(candidates, key=lambda c: (c[0], c[1])):
        remaining = [b for b in existing_blocks if b.block_id != victim.block_id]
        placed = _schedule([task], fixed_slots, now, window_end, remaining)
        if placed.status != "SUCCESS":
            continue
        displaced = _remaining_work([victim], existing_tasks, now)
        moved = _schedule(displaced, fixed_slots, now, window_end, remaining + placed.scheduled_blocks)
        return ReplanResult(
            ok=True,
            new_blocks=placed.scheduled_blocks + moved.scheduled_blocks,
            removed_block_ids=[victim.block_id],
            preempted_task_ids=[victim.task_id],
            moved_task_ids=[t.task_id for t in displaced
                            if t.task_id not in {u.task_id for u in moved.unscheduled_tasks}],
            unplaced=list(moved.unscheduled_tasks),
            urgent_blocks=placed.scheduled_blocks,
        )
    return ReplanResult(ok=False, unplaced=[task])


def block_out(
    start: datetime,
    end: datetime,
    fixed_slots: list[FixedSlot],
    existing_blocks: list[ScheduledBlock],
    existing_tasks: dict[str, TaskItem],
    now: datetime,
    window_end: datetime,
) -> ReplanResult:
    """Moves every booked block that overlaps [start, end); fixed_slots must already contain the busy slot."""
    affected = [b for b in existing_blocks if b.start_time < end and start < b.end_time and b.end_time > now]
    if not affected:
        return ReplanResult(ok=True)
    remaining = [b for b in existing_blocks if b not in affected]
    work = _remaining_work(affected, existing_tasks, now)
    moved = _schedule(work, fixed_slots, now, window_end, remaining)
    unplaced_ids = {t.task_id for t in moved.unscheduled_tasks}
    return ReplanResult(
        ok=not unplaced_ids,
        new_blocks=moved.scheduled_blocks,
        removed_block_ids=[b.block_id for b in affected],
        moved_task_ids=[t.task_id for t in work if t.task_id not in unplaced_ids],
        unplaced=list(moved.unscheduled_tasks),
    )

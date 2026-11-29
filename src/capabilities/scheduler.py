"""
Module: src/capabilities/scheduler.py
Description: Deterministic Scheduling Core (Layer 4 - Service Layer).
             Strictly conforms to:
             1. Team Leader's Pydantic contracts (src/schemas.py)
             2. Component & Flowchart Architecture (scheduling_assistant_diagrams.drawio)
             3. Technical Specification (Deterministic Scheduling Core.docx)
"""

from __future__ import annotations

import copy
import heapq
import time
from collections import deque
from dataclasses import dataclass, field
from datetime import date, datetime, time as dt_time, timedelta
from typing import Dict, List, Literal, Optional, Set, Tuple

# Locked Pydantic data contracts (single source of truth: src/schemas.py).
from src.capabilities.vi_parser import looks_vietnamese
from src.schemas import (
    FixedSlot,
    ScheduledBlock,
    ScheduleResult,
    TaskItem,
)


# =====================================================================
# SYSTEM CONSTANTS & INTERNAL MODELS (Section 3 & Section 6 of Spec)
# =====================================================================

MAX_TASK_DURATION_MINUTES: int = 240
DAILY_CAP_HARD_MINUTES: int = 360
DAILY_CAP_SOFT_CEILING_MINUTES: int = 480
BREAK_DURATION_MINUTES: int = 15

ANTI_GREEDY_X_PRIORITY_THRESHOLD: float = 55.0
ANTI_GREEDY_Y_DAYS_THRESHOLD: int = 3
ANTI_GREEDY_Z_DAILY_TASK_LIMIT: int = 2

ERR_INVALID_DURATION: str = "ERR_INVALID_DURATION"
ERR_PAST_DEADLINE: str = "ERR_PAST_DEADLINE"
ERR_CYCLIC_DEPENDENCY: str = "ERR_CYCLIC_DEPENDENCY"


class CyclicDependencyException(Exception):
    """Raised by DAGResolver when a cycle is detected in task dependencies."""

    def __init__(self, message: str = ERR_CYCLIC_DEPENDENCY):
        self.error_code = ERR_CYCLIC_DEPENDENCY
        super().__init__(message)


@dataclass
class TimeSlot:
    """Free Time Slot Model (Section 3.3 of Implementation Guide)."""
    start_time: datetime
    end_time: datetime
    window_type: str = "GENERAL"  # "MORNING", "AFTERNOON", "EVENING", or "GENERAL"

    @property
    def available_duration_minutes(self) -> int:
        return max(0, int((self.end_time - self.start_time).total_seconds() // 60))


@dataclass
class OverloadPayload:
    """Overload Payload Model (Section 3.5 of Implementation Guide)."""
    shortfall_minutes: int
    resolution_options: List[str] = field(
        default_factory=lambda: [
            "OPTION_A: Move lower-priority task",
            "OPTION_B: Accept partial schedule",
            "OPTION_C: Raise daily cap limit",
        ]
    )


def _clone_task(task: TaskItem) -> TaskItem:
    """Clones a TaskItem to guarantee Data Immutability (Section 7 Directive 3)."""
    if hasattr(task, "model_copy"):
        return task.model_copy(deep=True)
    return copy.deepcopy(task)


# =====================================================================
# PREPARATION STAGE: WORKING WINDOWS & FREE SLOT CONSTRUCTION
# =====================================================================

def ceil_to_15_minutes(dt: datetime) -> datetime:
    """Rounds a datetime UP to the next clean 15-minute grid boundary (:00, :15, :30, :45)."""
    if dt == datetime.min or dt == datetime.max:
        return dt
    base = dt.replace(second=0, microsecond=0)
    rem = base.minute % 15
    if rem == 0 and dt.second == 0 and dt.microsecond == 0:
        return base
    delta = (15 - rem) if rem != 0 else 15
    return base + timedelta(minutes=delta)


def get_free_intervals(
    window_start: datetime,
    window_end: datetime,
    fixed_slots: List[FixedSlot],
) -> List[Tuple[datetime, datetime]]:
    """
    Slices out all busy FixedSlot intervals from [window_start, window_end]
    to produce a chronologically sorted list of clean (free_start, free_end) tuples.
    """
    window_start = ceil_to_15_minutes(window_start)
    if window_end <= window_start:
        return []

    free_intervals: List[Tuple[datetime, datetime]] = [(window_start, window_end)]
    sorted_fixed = sorted(fixed_slots, key=lambda s: s.start_time)

    for busy in sorted_fixed:
        if busy.end_time <= busy.start_time:
            continue
        if busy.end_time <= window_start or busy.start_time >= window_end:
            continue

        updated_free: List[Tuple[datetime, datetime]] = []
        for free_start, free_end in free_intervals:
            if busy.end_time <= free_start or busy.start_time >= free_end:
                updated_free.append((free_start, free_end))
            else:
                if busy.start_time > free_start:
                    updated_free.append((free_start, busy.start_time))
                if busy.end_time < free_end:
                    updated_free.append((busy.end_time, free_end))
        free_intervals = updated_free

    return free_intervals


def _subtract_busy_blocks(
    slots: List[TimeSlot],
    busy_blocks: List[ScheduledBlock],
    break_minutes: int = 0,
) -> List[TimeSlot]:
    """Removes [block.start - break, block.end + break) from every free TimeSlot."""
    pad = timedelta(minutes=max(break_minutes, 0))
    free = [TimeSlot(s.start_time, s.end_time, s.window_type) for s in slots]
    for blk in busy_blocks:
        busy_s, busy_e = blk.start_time - pad, blk.end_time + pad
        updated: List[TimeSlot] = []
        for s in free:
            if busy_e <= s.start_time or busy_s >= s.end_time:
                updated.append(s)
                continue
            if busy_s > s.start_time:
                updated.append(TimeSlot(s.start_time, busy_s, s.window_type))
            if busy_e < s.end_time:
                updated.append(TimeSlot(busy_e, s.end_time, s.window_type))
        free = updated
    free.sort(key=lambda s: s.start_time)
    return free


def build_working_time_slots(
    window_start: datetime,
    window_end: datetime,
    fixed_slots: List[FixedSlot],
    use_working_windows: bool = True,
) -> List[TimeSlot]:
    """
    Maps working windows (MORNING: 07:00-11:00, AFTERNOON: 13:00-16:00,
    EVENING: 17:00-21:00) and subtracts fixed commitments to form continuous
    TimeSlot objects (Section 4.1 of Implementation Guide).
    """
    raw_free = get_free_intervals(window_start, window_end, fixed_slots)
    if not use_working_windows:
        return [
            TimeSlot(start_time=s, end_time=e, window_type="GENERAL")
            for s, e in raw_free
            if e > s
        ]

    window_defs = [
        ("MORNING", dt_time(7, 0), dt_time(11, 0)),
        ("AFTERNOON", dt_time(13, 0), dt_time(16, 0)),
        ("EVENING", dt_time(17, 0), dt_time(21, 0)),
    ]

    slots: List[TimeSlot] = []
    cur_date = window_start.date()
    end_date = window_end.date()

    while cur_date <= end_date:
        for w_name, w_start_t, w_end_t in window_defs:
            w_start = max(window_start, datetime.combine(cur_date, w_start_t))
            w_end = min(window_end, datetime.combine(cur_date, w_end_t))
            if w_end <= w_start:
                continue

            for free_s, free_e in raw_free:
                inter_s = max(w_start, free_s)
                inter_e = min(w_end, free_e)
                if inter_e > inter_s:
                    slots.append(
                        TimeSlot(
                            start_time=inter_s,
                            end_time=inter_e,
                            window_type=w_name,
                        )
                    )
        cur_date += timedelta(days=1)

    slots.sort(key=lambda s: s.start_time)
    return slots


def _intervals_overlap(a_start: datetime, a_end: datetime, b_start: datetime, b_end: datetime) -> bool:
    return max(a_start, b_start) < min(a_end, b_end)


def _blocks_have_overlap(blocks: List[ScheduledBlock]) -> bool:
    """True if any two ScheduledBlocks intersect in time."""
    ordered = sorted(blocks, key=lambda b: (b.start_time, b.end_time))
    return any(
        _intervals_overlap(p.start_time, p.end_time, c.start_time, c.end_time)
        for p, c in zip(ordered, ordered[1:])
    )


def _enforce_zero_overlap(
    blocks: List[ScheduledBlock],
    fixed_slots: List[FixedSlot],
    task_lookup: Optional[Dict[str, TaskItem]] = None,
) -> Tuple[List[ScheduledBlock], Set[str]]:
    """
    Final safety net (V2 / E_SOLVER_HEURISTIC): removes every task whose blocks collide with a
    FixedSlot or with an earlier-starting block, plus any task that depends on a removed task.
    Guarantees the returned schedule has zero overlap on every code path.
    """
    task_lookup = task_lookup or {}
    dropped: Set[str] = set()
    kept: List[ScheduledBlock] = []
    for blk in sorted(blocks, key=lambda b: (b.start_time, b.end_time)):
        if blk.task_id in dropped:
            continue
        clash_fixed = any(
            _intervals_overlap(blk.start_time, blk.end_time, f.start_time, f.end_time)
            for f in fixed_slots
        )
        clash_block = any(
            _intervals_overlap(blk.start_time, blk.end_time, k.start_time, k.end_time)
            for k in kept
        )
        if clash_fixed or clash_block:
            dropped.add(blk.task_id)
        else:
            kept.append(blk)

    # Transitively drop dependents of removed tasks so DAG order is never violated.
    changed = bool(dropped)
    while changed:
        changed = False
        for tid, task in task_lookup.items():
            if tid not in dropped and any(dep in dropped for dep in task.dependencies):
                dropped.add(tid)
                changed = True

    return [b for b in kept if b.task_id not in dropped], dropped


def _split_into_chunks(task: TaskItem) -> List[int]:
    """
    Splits any splittable task with estimated_minutes > 120 into 60- or 90-minute
    chunks. Tasks <= 120 minutes or non-splittable tasks remain intact.
    """
    total_mins = task.estimated_minutes or 0
    if total_mins <= 120 or not task.is_splittable:
        return [total_mins]

    chunks: List[int] = []
    remaining = total_mins
    while remaining > 0:
        if remaining >= 90 and (remaining - 90 >= 60 or remaining == 90):
            chunks.append(90)
            remaining -= 90
        elif remaining >= 60:
            chunks.append(60)
            remaining -= 60
        else:
            if chunks and (chunks[-1] + remaining <= 120):
                chunks[-1] += remaining
            else:
                chunks.append(remaining)
            remaining = 0
    return chunks


# =====================================================================
# COMPONENT 1: DAGResolver (Section 4.2 - Kahn's Topological Sort)
# =====================================================================

class DAGResolver:
    """
    Resolves task execution order according to prerequisites using Kahn's
    Topological Sort algorithm and detects circular dependencies.
    """

    def resolve_order(self, tasks: List[TaskItem]) -> List[TaskItem]:
        task_map: Dict[str, TaskItem] = {t.task_id: t for t in tasks}
        in_degree: Dict[str, int] = {t.task_id: 0 for t in tasks}
        adj_list: Dict[str, List[str]] = {t.task_id: [] for t in tasks}

        for task in tasks:
            for prereq_id in task.dependencies:
                if prereq_id == task.task_id:
                    raise CyclicDependencyException(
                        f"{ERR_CYCLIC_DEPENDENCY}: Self-dependency on task '{task.task_id}'."
                    )
                if prereq_id in task_map:
                    adj_list[prereq_id].append(task.task_id)
                    in_degree[task.task_id] += 1

        queue: deque[str] = deque(
            [t.task_id for t in tasks if in_degree[t.task_id] == 0]
        )
        ordered_tasks: List[TaskItem] = []

        while queue:
            curr_id = queue.popleft()
            ordered_tasks.append(task_map[curr_id])

            for neighbor_id in adj_list[curr_id]:
                in_degree[neighbor_id] -= 1
                if in_degree[neighbor_id] == 0:
                    queue.append(neighbor_id)

        if len(ordered_tasks) != len(tasks):
            raise CyclicDependencyException(
                f"{ERR_CYCLIC_DEPENDENCY}: Circular dependency loop detected."
            )

        return ordered_tasks


# =====================================================================
# COMPONENT 2: PriorityScorer (Section 4.3 - Formula & Max-Heap)
# =====================================================================

class PriorityScorer:
    """
    Calculates the scalar priority score (ADR-003, the single official formula):

        P(t) = w_importance * I(t) + w_effort * E(t) + w_urgency * U(t)

    where each term is first normalised to the range [0, 100]:
        I(t) = importance / 5 * 100                    (importance 1..5  -> 20..100)
        E(t) = min(100, minutes / 240 * 100)           (0 min -> 0, >= 4 h -> 100)
        U(t) = 100 * 24 / (max(H, 1) + 23)             (H = hours until deadline;
                                                        H <= 1 h -> 100, H = 25 h -> 50,
                                                        H = 1 week -> ~12.6)
    Default weights: w_importance = 0.35, w_effort = 0.15, w_urgency = 0.50.

    Because every term is capped at 100, no single factor can dominate: an urgent
    low-importance task cannot overtake a critical task by urgency alone.
    Tasks are organised into a Max-Heap for O(log N) extraction.
    """

    def __init__(
        self,
        w_importance: float = 0.35,
        w_effort: float = 0.15,
        w_urgency: float = 0.50,
        reference_time: Optional[datetime] = None,
    ):
        self.w_importance = w_importance
        self.w_effort = w_effort
        self.w_urgency = w_urgency
        self.reference_time = reference_time or datetime.now()

    def compute_score(
        self, task: TaskItem, reference_time: Optional[datetime] = None
    ) -> float:
        ref_time = reference_time or self.reference_time

        if task.deadline is None:
            hours_until_deadline = 168.0
        else:
            hours_until_deadline = (
                task.deadline - ref_time
            ).total_seconds() / 3600.0

        est_minutes = (
            task.estimated_minutes if task.estimated_minutes is not None else 60
        )
        h_clamped = max(hours_until_deadline, 1.0)

        # I(t): Importance term [20.0, 100.0]
        importance_term = (task.importance / 5.0) * 100.0

        # E(t): Effort / duration term [0.0, 100.0]
        effort_term = min(100.0, (max(est_minutes, 0) / float(MAX_TASK_DURATION_MINUTES)) * 100.0)

        # U(t): Urgency (deadline proximity) term [0.0, 100.0]
        urgency_term = 100.0 * (24.0 / (h_clamped + 23.0))

        score = (
            (self.w_importance * importance_term)
            + (self.w_effort * effort_term)
            + (self.w_urgency * urgency_term)
        )
        return round(score, 4)

    def build_max_heap(
        self,
        tasks: List[TaskItem],
        topo_rank: Optional[Dict[str, int]] = None,
    ) -> List[Tuple[int, float, float, str, TaskItem]]:
        """
        Computes priority scores and transforms task list into a Max-Heap.
        Tuple format: (topo_level, -priority_score, deadline_ts, task_id, task)
        """
        max_heap: List[Tuple[int, float, float, str, TaskItem]] = []
        for task in tasks:
            score = self.compute_score(task)
            task.priority_score = score
            level = topo_rank.get(task.task_id, 0) if topo_rank else 0
            deadline_ts = (
                task.deadline.timestamp() if task.deadline else float("inf")
            )
            heapq.heappush(
                max_heap,
                (level, -score, deadline_ts, task.task_id, task),
            )
        return max_heap


def calculate_priority_score(
    task: TaskItem,
    reference_now: datetime,
    w_importance: float = 0.35,
    w_effort: float = 0.15,
    w_urgency: float = 0.50,
) -> float:
    """Standalone wrapper around PriorityScorer (router contract). Same formula, same defaults."""
    scorer = PriorityScorer(
        w_importance=w_importance,
        w_effort=w_effort,
        w_urgency=w_urgency,
        reference_time=reference_now,
    )
    return scorer.compute_score(task, reference_time=reference_now)


def _part_of_day(dt: datetime) -> str:
    """Morning < 12:00 <= afternoon < 18:00 <= evening (intra-day spreading, ADR-008 D12)."""
    return "MORNING" if dt.hour < 12 else ("AFTERNOON" if dt.hour < 18 else "EVENING")


def _is_single_day_window(task: TaskItem) -> bool:
    """A soft "do it on <day>" window (start and end on the same day, longer than the work itself)."""
    if task.requested_start is None or task.deadline is None or not task.estimated_minutes:
        return False
    if task.requested_start.date() != task.deadline.date():
        return False
    span = (task.deadline - task.requested_start).total_seconds() / 60
    return span > task.estimated_minutes and task.estimated_minutes > 120 or (
        task.parent_task_id is not None and span > task.estimated_minutes
    )


# =====================================================================
# COMPONENT 3: IntervalScheduler (Section 4.4 - Semi-Greedy Placement)
# =====================================================================

class IntervalScheduler:
    """
    Takes topologically sorted tasks and consumes the Max-Heap to assign each task
    into the earliest feasible TimeSlot, enforcing:
    1. Daily Workload Cap (6h hard cap -> 8h soft ceiling when deadline is tight)
    2. Mandatory 15-minute break buffer after every scheduled block
    3. Temporal Anti-Greedy rule (spreads tasks across Morning/Afternoon/Evening)
    4. User preferred windows (if provided)
    """

    def __init__(
        self,
        daily_cap_hard: int = DAILY_CAP_HARD_MINUTES,
        daily_cap_soft_ceiling: int = DAILY_CAP_SOFT_CEILING_MINUTES,
        break_duration: int = BREAK_DURATION_MINUTES,
        anti_greedy_x: float = ANTI_GREEDY_X_PRIORITY_THRESHOLD,
        anti_greedy_y: int = ANTI_GREEDY_Y_DAYS_THRESHOLD,
        anti_greedy_z: int = ANTI_GREEDY_Z_DAILY_TASK_LIMIT,
        preferred_windows: Optional[List[str]] = None,
    ):
        self.daily_cap_hard = daily_cap_hard
        self.daily_cap_soft_ceiling = daily_cap_soft_ceiling
        # Minutes already booked per day by blocks scheduled in EARLIER requests (Step 5, ADR-005);
        # they count towards the daily cap of new placements.
        self.initial_daily_minutes: Dict[date, int] = {}
        self.break_duration = break_duration
        self.anti_greedy_x = anti_greedy_x
        self.anti_greedy_y = anti_greedy_y
        self.anti_greedy_z = anti_greedy_z
        self.preferred_windows = preferred_windows or []

    def _check_anti_greedy_conditions(
        self,
        task: TaskItem,
        slot: TimeSlot,
        x: float,
        y: int,
        z: int,
        daily_task_count: int = 0,
    ) -> bool:
        """
        Evaluates the 3 temporal anti-greedy conditions (Section 4.4):
        - P(t) < x (priority score is low)
        - (deadline - current_date) > y days (deadline is distant)
        - scheduled_tasks_for_day < z (day density is low)
        """
        # ADR-005: the solver runs with use_working_windows=False, so every slot is "GENERAL".
        # The rule used to return False for GENERAL slots and therefore never ran; the window is now
        # inferred from the slot's clock time by the caller, so only the deadline guard stays here.
        if task.deadline is None:
            return False
        days_remaining = (task.deadline.date() - slot.start_time.date()).days
        return (
            task.priority_score < x
            and days_remaining > y
            and daily_task_count < z
        )

    def schedule_interval(
        self,
        ordered_tasks: List[TaskItem],
        task_heap: List[Tuple[int, float, float, str, TaskItem]],
        available_slots: List[TimeSlot],
    ) -> Tuple[List[ScheduledBlock], List[TaskItem], List[TimeSlot]]:
        working_slots = [
            TimeSlot(s.start_time, s.end_time, s.window_type)
            for s in available_slots
        ]
        scheduled_blocks: List[ScheduledBlock] = []
        unplaced_tasks: List[TaskItem] = []

        daily_used_minutes: Dict[date, int] = dict(self.initial_daily_minutes)
        daily_task_counts: Dict[date, int] = {}
        family_part_counts: Dict[Tuple[date, str, str], int] = {}
        window_task_tracker: Dict[Tuple[date, str], Set[str]] = {}
        completed_end_times: Dict[str, datetime] = {}

        heap_copy = list(task_heap)
        heapq.heapify(heap_copy)

        while heap_copy:
            _, neg_score, _, _, current_task = heapq.heappop(heap_copy)
            score = -neg_score

            # Verify prerequisite completion & find earliest allowed start time
            prereq_failed = False
            earliest_allowed_start = datetime.min
            if current_task.requested_start is not None:
                earliest_allowed_start = max(earliest_allowed_start, ceil_to_15_minutes(current_task.requested_start))
            for prereq_id in current_task.dependencies:
                if prereq_id not in completed_end_times:
                    prereq_failed = True
                    break
                if completed_end_times[prereq_id] > earliest_allowed_start:
                    earliest_allowed_start = completed_end_times[prereq_id]

            if prereq_failed:
                current_task.status = "PENDING"
                unplaced_tasks.append(current_task)
                continue

            # Placement strategy ladder:
            # 1. Hard Cap (6h) + Anti-Greedy active + Max 1 chunk/day (balanced multi-day distribution)
            # 2. Hard Cap (6h) + Anti-Greedy active + Max 2 chunks/day
            # 3. Hard Cap (6h) + Anti-Greedy active
            # 4. Hard Cap (6h) + Fallback ordinary earliest-slot
            # 5. Soft Ceiling (8h) when deadline pressure prevents 6h placement
            attempt_configs = [
                (self.daily_cap_hard, True, 1, None),
                (self.daily_cap_hard, True, 2, None),
                (self.daily_cap_hard, True, None, None),
                (self.daily_cap_hard, False, None, None),
                (self.daily_cap_soft_ceiling, False, None, None),
            ]
            # v11 (ADR-008 D12): intra-day anti-greedy. A "do it on <day>" window cannot be spread over days
            # (the day rule above needs a deadline > 3 days away), so its sessions are spread over the parts
            # of that day first: at most 1, then 2 sessions of the same task family per morning / afternoon /
            # evening, before the ordinary earliest-slot ladder.
            if _is_single_day_window(current_task):
                attempt_configs = [
                    (self.daily_cap_hard, False, None, 1),
                    (self.daily_cap_hard, False, None, 2),
                ] + attempt_configs

            placed = False
            for active_cap, use_anti_greedy, max_chunks_day, max_per_part in attempt_configs:
                success, new_blocks, updated_slots, new_daily_mins = (
                    self._try_allocate_task(
                        task=current_task,
                        score=score,
                        earliest_start=earliest_allowed_start,
                        slots=working_slots,
                        daily_used_minutes=daily_used_minutes,
                        daily_task_counts=daily_task_counts,
                        window_task_tracker=window_task_tracker,
                        active_daily_cap=active_cap,
                        enforce_anti_greedy=use_anti_greedy,
                        max_chunks_per_day=max_chunks_day,
                        family_part_counts=family_part_counts,
                        max_family_per_part=max_per_part,
                    )
                )
                if success:
                    family = current_task.parent_task_id or current_task.task_id
                    for b in new_blocks:
                        key = (b.start_time.date(), _part_of_day(b.start_time), family)
                        family_part_counts[key] = family_part_counts.get(key, 0) + 1
                    working_slots = updated_slots
                    daily_used_minutes = new_daily_mins
                    scheduled_blocks.extend(new_blocks)
                    last_end = max(b.end_time for b in new_blocks)
                    completed_end_times[current_task.task_id] = last_end

                    first_day = new_blocks[0].start_time.date()
                    daily_task_counts[first_day] = (
                        daily_task_counts.get(first_day, 0) + 1
                    )
                    for b in new_blocks:
                        w_type = self._infer_window_type(b.start_time)
                        key = (b.start_time.date(), w_type)
                        window_task_tracker.setdefault(key, set()).add(
                            current_task.task_id
                        )

                    current_task.status = "SCHEDULED"
                    placed = True
                    break

            if not placed:
                current_task.status = "PENDING"
                unplaced_tasks.append(current_task)

        return scheduled_blocks, unplaced_tasks, working_slots

    def _try_allocate_task(
        self,
        task: TaskItem,
        score: float,
        earliest_start: datetime,
        slots: List[TimeSlot],
        daily_used_minutes: Dict[date, int],
        daily_task_counts: Dict[date, int],
        window_task_tracker: Dict[Tuple[date, str], Set[str]],
        active_daily_cap: int,
        enforce_anti_greedy: bool,
        max_chunks_per_day: Optional[int] = None,
        family_part_counts: Optional[Dict[Tuple[date, str, str], int]] = None,
        max_family_per_part: Optional[int] = None,
    ) -> Tuple[bool, List[ScheduledBlock], List[TimeSlot], Dict[date, int]]:
        family = task.parent_task_id or task.task_id
        part_counts: Dict[Tuple[date, str, str], int] = dict(family_part_counts or {})
        snapshot_slots = [
            TimeSlot(s.start_time, s.end_time, s.window_type) for s in slots
        ]
        snapshot_daily = dict(daily_used_minutes)
        snapshot_window = {
            k: set(v) for k, v in window_task_tracker.items()
        }
        task_chunks_on_day: Dict[date, int] = {}

        chunk_durations = _split_into_chunks(task)
        total_chunks = len(chunk_durations)
        temp_blocks: List[ScheduledBlock] = []
        buffer_delta = timedelta(minutes=self.break_duration)
        part_label = "Buổi" if looks_vietnamese(task.title) else "Part"

        for idx, chunk_mins in enumerate(chunk_durations, start=1):
            chunk_allocated = False
            chunk_delta = timedelta(minutes=chunk_mins)

            # Order candidate slot indices: preferred windows first (if configured)
            slot_indices = list(range(len(snapshot_slots)))
            if self.preferred_windows:
                slot_indices.sort(
                    key=lambda i: (
                        0
                        if snapshot_slots[i].window_type in self.preferred_windows
                        else 1,
                        snapshot_slots[i].start_time,
                    )
                )

            for slot_idx in slot_indices:
                slot = snapshot_slots[slot_idx]
                effective_start = ceil_to_15_minutes(max(slot.start_time, earliest_start))
                candidate_end = effective_start + chunk_delta
                if candidate_end > slot.end_time:
                    continue

                slot_day = effective_start.date()
                if (
                    max_chunks_per_day is not None
                    and total_chunks > 1
                    and task_chunks_on_day.get(slot_day, 0) >= max_chunks_per_day
                ):
                    continue
                if max_family_per_part is not None and part_counts.get(
                    (slot_day, _part_of_day(effective_start), family), 0
                ) >= max_family_per_part:
                    continue                    # intra-day spreading (D12): try another part of the day
                used_today = snapshot_daily.get(slot_day, 0)
                tasks_today = daily_task_counts.get(slot_day, 0)
                # Part of day used by the anti-greedy rule (same key as the tracker update below).
                window_key = (
                    slot.window_type
                    if slot.window_type != "GENERAL"
                    else self._infer_window_type(effective_start)
                )

                # Anti-Greedy Check: max 1 distinct task per working window
                if enforce_anti_greedy and self._check_anti_greedy_conditions(
                    task,
                    slot,
                    self.anti_greedy_x,
                    self.anti_greedy_y,
                    self.anti_greedy_z,
                    daily_task_count=tasks_today,
                ):
                    existing_tasks_in_win = snapshot_window.get(
                        (slot_day, window_key), set()
                    )
                    if (
                        existing_tasks_in_win
                        and task.task_id not in existing_tasks_in_win
                    ):
                        continue

                if (
                    task.deadline is not None
                    and candidate_end <= task.deadline
                    and (used_today + chunk_mins <= active_daily_cap)
                ):
                    block_id = (
                        f"BLK_{task.task_id}"
                        if total_chunks == 1
                        else f"BLK_{task.task_id}_P{idx}"
                    )
                    block_title = (
                        task.title
                        if total_chunks == 1
                        else f"{task.title} ({part_label} {idx}/{total_chunks})"
                    )

                    temp_blocks.append(
                        ScheduledBlock(
                            block_id=block_id,
                            task_id=task.task_id,
                            title=block_title,
                            start_time=effective_start,
                            end_time=candidate_end,
                            duration_minutes=chunk_mins,
                            priority_score=score,
                            entry_type=task.entry_type,
                            group_id=task.group_id,
                            group_order=task.group_order,
                            recurrence_rule=task.recurrence_rule,
                            series_id=task.series_id,
                        )
                    )

                    snapshot_daily[slot_day] = used_today + chunk_mins
                    task_chunks_on_day[slot_day] = task_chunks_on_day.get(slot_day, 0) + 1
                    part_key = (slot_day, _part_of_day(effective_start), family)
                    part_counts[part_key] = part_counts.get(part_key, 0) + 1
                    snapshot_window.setdefault(
                        (slot_day, window_key), set()
                    ).add(task.task_id)
                    earliest_start = candidate_end + buffer_delta

                    # Slice remaining free slot and insert 15-minute break buffer
                    updated_pieces: List[TimeSlot] = []
                    if effective_start > slot.start_time:
                        updated_pieces.append(
                            TimeSlot(
                                slot.start_time,
                                effective_start,
                                slot.window_type,
                            )
                        )
                    new_free_start = candidate_end + buffer_delta
                    if new_free_start < slot.end_time:
                        updated_pieces.append(
                            TimeSlot(
                                new_free_start,
                                slot.end_time,
                                slot.window_type,
                            )
                        )

                    snapshot_slots[slot_idx : slot_idx + 1] = updated_pieces
                    chunk_allocated = True
                    break

            if not chunk_allocated:
                return False, [], slots, daily_used_minutes

        return True, temp_blocks, snapshot_slots, snapshot_daily

    @staticmethod
    def _infer_window_type(dt: datetime) -> str:
        hour = dt.hour
        if 7 <= hour < 11:
            return "MORNING"
        if 13 <= hour < 16:
            return "AFTERNOON"
        if 17 <= hour < 21:
            return "EVENING"
        return "GENERAL"


# =====================================================================
# COMPONENT 4: BacktrackingSolver (Section 4.5 - Recursive Backtracking)
# =====================================================================

class BacktrackingSolver:
    """
    Invoked when IntervalScheduler encounters an unplaceable task (local conflict).
    Uses recursive Depth-First Search (DFS) backtracking to undo recent non-critical
    placements, place the conflicting task, and re-allocate displaced tasks into
    alternative free slots.
    """

    def __init__(
        self,
        break_duration: int = BREAK_DURATION_MINUTES,
        daily_cap_ceiling: int = DAILY_CAP_SOFT_CEILING_MINUTES,
        max_depth: int = 2,
    ):
        self.break_duration = break_duration
        self.daily_cap_ceiling = daily_cap_ceiling
        self.max_depth = max_depth
        self.initial_daily_minutes: Dict[date, int] = {}  # load from earlier requests (ADR-005)

    def resolve_conflict(
        self,
        unplaced_task: TaskItem,
        current_schedule: List[ScheduledBlock],
        free_slots: List[TimeSlot],
        task_lookup: Optional[Dict[str, TaskItem]] = None,
    ) -> Tuple[bool, List[ScheduledBlock], int]:
        req_mins = unplaced_task.estimated_minutes or 0
        if req_mins <= 0 or unplaced_task.deadline is None:
            return False, current_schedule, max(req_mins, 0)

        task_lookup = task_lookup or {}

        # Try recursive backtracking up to self.max_depth
        success, updated_schedule, updated_slots = self._backtrack_dfs(
            target_task=unplaced_task,
            schedule=list(current_schedule),
            slots=[
                TimeSlot(s.start_time, s.end_time, s.window_type)
                for s in free_slots
            ],
            task_lookup=task_lookup,
            visited_evictions=set(),
            depth=0,
        )

        if success:
            free_slots[:] = updated_slots
            unplaced_task.status = "SCHEDULED"
            updated_schedule.sort(key=lambda b: b.start_time)
            return True, updated_schedule, 0

        # Backtracking failed -> return shortfall Δ in minutes
        return False, current_schedule, req_mins

    def _backtrack_dfs(
        self,
        target_task: TaskItem,
        schedule: List[ScheduledBlock],
        slots: List[TimeSlot],
        task_lookup: Dict[str, TaskItem],
        visited_evictions: Set[str],
        depth: int,
    ) -> Tuple[bool, List[ScheduledBlock], List[TimeSlot]]:
        """
        Recursive DFS backtracking:
        Base Case: target_task fits directly into current `slots`.
        Recursive Step: Evict a scheduled task, reclaim its time slots, place
                        target_task, and recursively re-place the evicted task.
        """
        # Base Case: Attempt direct placement of target_task into available slots
        direct_ok, new_sched, new_slots = self._try_place_on_slots(
            target_task, schedule, slots, task_lookup
        )
        if direct_ok:
            return True, new_sched, new_slots

        if depth >= self.max_depth:
            return False, schedule, slots

        # Group scheduled blocks by task_id
        blocks_by_task: Dict[str, List[ScheduledBlock]] = {}
        for blk in schedule:
            blocks_by_task.setdefault(blk.task_id, []).append(blk)

        # Sort eviction candidates: prefer tasks with later deadlines or lower priority
        candidate_ids = [
            tid
            for tid in blocks_by_task
            if tid not in visited_evictions
            and tid not in target_task.dependencies
            and not self._depends_on(tid, target_task.task_id, task_lookup)
        ]
        candidate_ids.sort(
            key=lambda tid: (
                blocks_by_task[tid][0].priority_score,
                -(
                    task_lookup[tid].deadline.timestamp()
                    if (tid in task_lookup and task_lookup[tid].deadline)
                    else float("inf")
                ),
            )
        )

        for evict_id in candidate_ids:
            evicted_blocks = blocks_by_task[evict_id]
            evicted_task = task_lookup.get(
                evict_id,
                TaskItem(
                    task_id=evict_id,
                    title=evicted_blocks[0].title,
                    estimated_minutes=sum(
                        b.duration_minutes for b in evicted_blocks
                    ),
                    priority_score=evicted_blocks[0].priority_score,
                    deadline=datetime.max,
                ),
            )

            # 1. Undo (remove) evicted_blocks and reclaim their time into slots
            reduced_schedule = [
                b for b in schedule if b.task_id != evict_id
            ]
            reclaimed_slots = self._reclaim_slots(slots, evicted_blocks)

            # 2. Try placing target_task now that space is freed
            placed_target, sched_with_target, slots_after_target = (
                self._try_place_on_slots(
                    target_task, reduced_schedule, reclaimed_slots, task_lookup
                )
            )
            if not placed_target:
                continue

            # 3. Recursively place the evicted_task into remaining slots
            new_visited = set(visited_evictions) | {evict_id, target_task.task_id}
            sub_ok, final_sched, final_slots = self._backtrack_dfs(
                target_task=evicted_task,
                schedule=sched_with_target,
                slots=slots_after_target,
                task_lookup=task_lookup,
                visited_evictions=new_visited,
                depth=depth + 1,
            )
            if sub_ok:
                return True, final_sched, final_slots

        return False, schedule, slots

    def _try_place_on_slots(
        self,
        task: TaskItem,
        schedule: List[ScheduledBlock],
        slots: List[TimeSlot],
        task_lookup: Dict[str, TaskItem],
    ) -> Tuple[bool, List[ScheduledBlock], List[TimeSlot]]:
        if task.deadline is None or (task.estimated_minutes or 0) <= 0:
            return False, schedule, slots

        # Respect DAG prerequisite completion times and dependent start times
        earliest_start = datetime.min
        # v11 fix (ADR-008 D13): the backtracking fallback must keep a "do it at" window too. Without this,
        # "học lý 3 tiếng vào sáng thứ năm" (only 1.5 h free that morning) was booked on Sunday evening.
        if task.requested_start is not None:
            earliest_start = task.requested_start
        latest_end = task.deadline

        for b in schedule:
            if b.task_id in task.dependencies:
                earliest_start = max(
                    earliest_start,
                    b.end_time + timedelta(minutes=self.break_duration),
                )
            b_task = task_lookup.get(b.task_id)
            if b_task and task.task_id in b_task.dependencies:
                latest_end = min(
                    latest_end,
                    b.start_time - timedelta(minutes=self.break_duration),
                )

        daily_used: Dict[date, int] = dict(self.initial_daily_minutes)
        for b in schedule:
            d = b.start_time.date()
            daily_used[d] = daily_used.get(d, 0) + b.duration_minutes

        temp_slots = [
            TimeSlot(s.start_time, s.end_time, s.window_type) for s in slots
        ]
        temp_blocks: List[ScheduledBlock] = []
        chunks = _split_into_chunks(task)
        total_chunks = len(chunks)
        buffer_delta = timedelta(minutes=self.break_duration)

        for idx, chunk_mins in enumerate(chunks, start=1):
            allocated = False
            chunk_delta = timedelta(minutes=chunk_mins)

            for s_idx, slot in enumerate(temp_slots):
                eff_start = max(slot.start_time, earliest_start)
                cand_end = eff_start + chunk_delta
                day = eff_start.date()

                if (
                    cand_end <= slot.end_time
                    and cand_end <= latest_end
                    and daily_used.get(day, 0) + chunk_mins
                    <= self.daily_cap_ceiling
                ):
                    block_id = (
                        f"BLK_{task.task_id}"
                        if total_chunks == 1
                        else f"BLK_{task.task_id}_P{idx}"
                    )
                    part_label = "Buổi" if looks_vietnamese(task.title) else "Part"
                    block_title = (
                        task.title
                        if total_chunks == 1
                        else f"{task.title} ({part_label} {idx}/{total_chunks})"
                    )
                    temp_blocks.append(
                        ScheduledBlock(
                            block_id=block_id,
                            task_id=task.task_id,
                            title=block_title,
                            start_time=eff_start,
                            end_time=cand_end,
                            duration_minutes=chunk_mins,
                            priority_score=task.priority_score,
                            entry_type=task.entry_type,
                            group_id=task.group_id,
                            group_order=task.group_order,
                            recurrence_rule=task.recurrence_rule,
                            series_id=task.series_id,
                        )
                    )
                    daily_used[day] = daily_used.get(day, 0) + chunk_mins
                    earliest_start = cand_end + buffer_delta

                    pieces: List[TimeSlot] = []
                    if eff_start > slot.start_time:
                        pieces.append(
                            TimeSlot(
                                slot.start_time, eff_start, slot.window_type
                            )
                        )
                    next_free = cand_end + buffer_delta
                    if next_free < slot.end_time:
                        pieces.append(
                            TimeSlot(
                                next_free, slot.end_time, slot.window_type
                            )
                        )
                    temp_slots[s_idx : s_idx + 1] = pieces
                    allocated = True
                    break

            if not allocated:
                return False, schedule, slots

        return True, schedule + temp_blocks, temp_slots

    def _reclaim_slots(
        self, slots: List[TimeSlot], removed_blocks: List[ScheduledBlock]
    ) -> List[TimeSlot]:
        buffer_delta = timedelta(minutes=self.break_duration)
        combined = [
            TimeSlot(s.start_time, s.end_time, s.window_type) for s in slots
        ]
        for b in removed_blocks:
            w_type = IntervalScheduler._infer_window_type(b.start_time)
            combined.append(
                TimeSlot(
                    start_time=b.start_time,
                    end_time=b.end_time + buffer_delta,
                    window_type=w_type,
                )
            )
        combined.sort(key=lambda s: s.start_time)

        # Merge overlapping or contiguous slots in the same window
        merged: List[TimeSlot] = []
        for s in combined:
            if (
                merged
                and merged[-1].window_type == s.window_type
                and s.start_time <= merged[-1].end_time
            ):
                merged[-1].end_time = max(merged[-1].end_time, s.end_time)
            else:
                merged.append(s)
        return merged

    @staticmethod
    def _depends_on(
        task_a: str, task_b: str, task_lookup: Dict[str, TaskItem]
    ) -> bool:
        obj_a = task_lookup.get(task_a)
        return bool(obj_a and task_b in obj_a.dependencies)


# =====================================================================
# COMPONENT 5: ReoptimizationEngine (Section 4.6 - Urgent Insertion)
# =====================================================================

class ReoptimizationEngine:
    """
    Handles dynamic preemption when an urgent task is inserted into an already
    finalized schedule (UC08).

    Not used by the router since Step 5: it always preempts, even when free time is left.
    The router uses src/capabilities/reoptimizer.insert_urgent (free time first, preemption
    only if needed, lowest priority first) - see docs/adr/ADR-005.
    """

    def __init__(self, scheduler: Optional[IntervalScheduler] = None):
        self.scheduler = scheduler or IntervalScheduler()

    def insert_urgent_task(
        self,
        urgent_task: TaskItem,
        existing_schedule: List[ScheduledBlock],
        available_slots: List[TimeSlot],
        task_lookup: Optional[Dict[str, TaskItem]] = None,
    ) -> Tuple[List[ScheduledBlock], List[TaskItem]]:
        urgent_clone = _clone_task(urgent_task)
        if urgent_clone.priority_score <= 0.0:
            ref_t = (
                existing_schedule[0].start_time
                if existing_schedule
                else datetime.now()
            )
            urgent_clone.priority_score = PriorityScorer(
                reference_time=ref_t
            ).compute_score(urgent_clone)

        req_mins = urgent_clone.estimated_minutes or 60
        urgent_delta = timedelta(minutes=req_mins)

        # Identify lower-priority scheduled blocks where P(existing) < P(urgent)
        candidates = sorted(
            existing_schedule, key=lambda b: (b.priority_score, b.start_time)
        )
        for blk in candidates:
            if blk.priority_score >= urgent_clone.priority_score:
                continue
            candidate_end = blk.start_time + urgent_delta
            if blk.duration_minutes >= req_mins and (
                urgent_clone.deadline is None
                or candidate_end <= urgent_clone.deadline
            ):
                remaining_schedule = [
                    b for b in existing_schedule if b.block_id != blk.block_id
                ]
                urgent_block = ScheduledBlock(
                    block_id=f"BLK_{urgent_clone.task_id}",
                    task_id=urgent_clone.task_id,
                    title=urgent_clone.title,
                    start_time=blk.start_time,
                    end_time=candidate_end,
                    duration_minutes=req_mins,
                    priority_score=urgent_clone.priority_score,
                )
                remaining_schedule.append(urgent_block)
                urgent_clone.status = "SCHEDULED"

                displaced_task = (
                    _clone_task(task_lookup[blk.task_id])
                    if (task_lookup and blk.task_id in task_lookup)
                    else TaskItem(
                        task_id=blk.task_id,
                        title=blk.title,
                        estimated_minutes=blk.duration_minutes,
                        priority_score=blk.priority_score,
                        deadline=blk.end_time + timedelta(days=3),
                    )
                )

                # If urgent task was shorter than evicted block, return leftover piece
                slots_copy = [
                    TimeSlot(s.start_time, s.end_time, s.window_type)
                    for s in available_slots
                ]
                leftover_start = candidate_end + timedelta(
                    minutes=self.scheduler.break_duration
                )
                if leftover_start < blk.end_time:
                    slots_copy.append(
                        TimeSlot(
                            leftover_start,
                            blk.end_time,
                            IntervalScheduler._infer_window_type(leftover_start),
                        )
                    )
                    slots_copy.sort(key=lambda s: s.start_time)

                # Callers may pass raw free slots that still include time already taken by
                # other scheduled blocks; carve those out (plus break buffers) so the displaced
                # task can never be re-placed on top of an existing block.
                slots_copy = _subtract_busy_blocks(
                    slots_copy, remaining_schedule, self.scheduler.break_duration
                )

                re_heap = [
                    (
                        0,
                        -displaced_task.priority_score,
                        displaced_task.deadline.timestamp()
                        if displaced_task.deadline
                        else float("inf"),
                        displaced_task.task_id,
                        displaced_task,
                    )
                ]
                re_blocks, unplaced, _ = self.scheduler.schedule_interval(
                    [displaced_task], re_heap, slots_copy
                )
                remaining_schedule.extend(re_blocks)
                remaining_schedule.sort(key=lambda b: b.start_time)
                # Zero-overlap guarantee: never return a schedule with colliding blocks.
                if _blocks_have_overlap(remaining_schedule):
                    return existing_schedule, [urgent_clone]
                return remaining_schedule, unplaced

        return existing_schedule, [urgent_clone]


# =====================================================================
# COMPONENT 6: ConstraintValidator (Section 4.7 - Verification Pass)
# =====================================================================

class ConstraintValidator:
    """
    Shared Validation & Guardrail verifier (Layer 2 / Section 4.7):
    - validate_task_input: Checks duration > 0 and deadline > window_start
    - verify_schedule: Final pass checking overlap, deadlines, DAG order, daily cap
    """

    @staticmethod
    def validate_task_input(
        task: TaskItem, window_start: datetime
    ) -> Tuple[bool, Optional[str]]:
        if (
            task.estimated_minutes is None
            or task.estimated_minutes <= 0
            or task.estimated_minutes > MAX_TASK_DURATION_MINUTES * 4
        ):
            return False, ERR_INVALID_DURATION
        if task.deadline is None or task.deadline <= window_start:
            return False, ERR_PAST_DEADLINE
        return True, None

    @staticmethod
    def verify_schedule(
        candidate_schedule: List[ScheduledBlock],
        fixed_slots: Optional[List[FixedSlot]] = None,
        tasks: Optional[List[TaskItem]] = None,
        daily_cap_limit: int = DAILY_CAP_SOFT_CEILING_MINUTES,
    ) -> Tuple[bool, str]:
        fixed_slots = fixed_slots or []
        task_map: Dict[str, TaskItem] = (
            {t.task_id: t for t in tasks} if tasks else {}
        )

        sorted_blocks = sorted(candidate_schedule, key=lambda b: b.start_time)

        # 1. Overlap verification (between tasks and against FixedSlots)
        for i, blk in enumerate(sorted_blocks):
            if i > 0 and blk.start_time < sorted_blocks[i - 1].end_time:
                return False, "ERR_TASK_OVERLAP"
            for fixed in fixed_slots:
                if (
                    blk.start_time < fixed.end_time
                    and blk.end_time > fixed.start_time
                ):
                    return False, "ERR_FIXED_SLOT_OVERLAP"

        # 2. Deadline verification & Daily workload accumulation
        daily_totals: Dict[date, int] = {}
        first_start_by_task: Dict[str, datetime] = {}
        last_end_by_task: Dict[str, datetime] = {}

        for blk in sorted_blocks:
            day = blk.start_time.date()
            daily_totals[day] = daily_totals.get(day, 0) + blk.duration_minutes

            if blk.task_id not in first_start_by_task:
                first_start_by_task[blk.task_id] = blk.start_time
            last_end_by_task[blk.task_id] = max(
                last_end_by_task.get(blk.task_id, datetime.min), blk.end_time
            )

            if blk.task_id in task_map:
                t_obj = task_map[blk.task_id]
                if t_obj.deadline and blk.end_time > t_obj.deadline:
                    return False, ERR_PAST_DEADLINE

        # 3. DAG order verification
        for t_id, t_obj in task_map.items():
            if t_id not in first_start_by_task:
                continue
            for prereq_id in t_obj.dependencies:
                if prereq_id in last_end_by_task:
                    if first_start_by_task[t_id] < last_end_by_task[prereq_id]:
                        return False, "ERR_DAG_ORDER_VIOLATION"

        # 4. Daily Cap verification
        for day, total_mins in daily_totals.items():
            if total_mins > daily_cap_limit:
                return False, "ERR_DAILY_CAP_EXCEEDED"

        return True, "OK"


def verify_schedule(
    candidate_schedule: List[ScheduledBlock],
    fixed_slots: Optional[List[FixedSlot]] = None,
    tasks: Optional[List[TaskItem]] = None,
) -> Tuple[bool, str]:
    """Module-level verification function matching Section 4.7 interface."""
    return ConstraintValidator.verify_schedule(
        candidate_schedule=candidate_schedule,
        fixed_slots=fixed_slots,
        tasks=tasks,
    )


def _verify_zero_overlap(
    scheduled_blocks: List[ScheduledBlock],
    fixed_slots: List[FixedSlot],
) -> bool:
    """Returns True if any scheduled block overlaps with any FixedSlot; False otherwise."""
    is_valid, reason = ConstraintValidator.verify_schedule(
        candidate_schedule=scheduled_blocks, fixed_slots=fixed_slots
    )
    return not is_valid and "OVERLAP" in reason


# =====================================================================
# MAIN FACADE: ScheduleSolver (Section 5 - Unified Entry Point)
# =====================================================================

class ScheduleSolver:
    """
    Single unified Facade into the Deterministic Scheduling Core:
    1. Input validation & cloning (Data Immutability)
    2. DAGResolver.resolve_order() (Kahn's Topological Sort)
    3. PriorityScorer.build_max_heap()
    4. IntervalScheduler.schedule_interval() (Semi-Greedy + Anti-Greedy + Soft Cap)
    5. BacktrackingSolver.resolve_conflict() (Recursive DFS Backtracking)
    6. Overload Guard (Shortfall Δ + Options A, B, C)
    7. ConstraintValidator.verify_schedule()
    """

    def __init__(
        self,
        daily_cap_hard: int = DAILY_CAP_HARD_MINUTES,
        daily_cap_soft_ceiling: int = DAILY_CAP_SOFT_CEILING_MINUTES,
        break_duration: int = BREAK_DURATION_MINUTES,
        use_working_windows: bool = False,
        preferred_windows: Optional[List[str]] = None,
    ):
        self.dag_resolver = DAGResolver()
        self.interval_scheduler = IntervalScheduler(
            daily_cap_hard=daily_cap_hard,
            daily_cap_soft_ceiling=daily_cap_soft_ceiling,
            break_duration=break_duration,
            preferred_windows=preferred_windows,
        )
        self.backtracking_solver = BacktrackingSolver(
            break_duration=break_duration,
            daily_cap_ceiling=daily_cap_soft_ceiling,
        )
        self.reopt_engine = ReoptimizationEngine(
            scheduler=self.interval_scheduler
        )
        self.use_working_windows = use_working_windows

    def solve(
        self,
        tasks: List[TaskItem],
        fixed_slots: List[FixedSlot],
        window_start: datetime,
        window_end: datetime,
        existing_blocks: Optional[List[ScheduledBlock]] = None,
    ) -> ScheduleResult:
        """
        existing_blocks: blocks committed by earlier requests. They are busy time (with the
        break buffer around them) and their minutes count towards each day's cap.
        """
        start_perf = time.perf_counter()
        existing_blocks = list(existing_blocks or [])
        existing_load: Dict[date, int] = {}
        for b in existing_blocks:
            existing_load[b.start_time.date()] = existing_load.get(b.start_time.date(), 0) + b.duration_minutes
        self.interval_scheduler.initial_daily_minutes = dict(existing_load)
        self.backtracking_solver.initial_daily_minutes = dict(existing_load)

        # Clone inputs to guarantee strict Data Immutability (Section 7 Directive 3)
        cloned_tasks = [_clone_task(t) for t in tasks]

        valid_tasks: List[TaskItem] = []
        unscheduled_tasks: List[TaskItem] = []
        validation_errors: List[str] = []

        for task in cloned_tasks:
            ok, err_code = ConstraintValidator.validate_task_input(
                task, window_start
            )
            if not ok:
                task.status = "PENDING"
                unscheduled_tasks.append(task)
                if err_code:
                    validation_errors.append(f"{task.task_id}:{err_code}")
            else:
                valid_tasks.append(task)

        # Step 1: DAG Topological Sort & Cycle Detection
        try:
            ordered_tasks = self.dag_resolver.resolve_order(valid_tasks)
        except CyclicDependencyException as exc:
            for t in valid_tasks:
                t.status = "PENDING"
                unscheduled_tasks.append(t)
            return ScheduleResult(
                status="OVERLOAD",
                scheduled_blocks=[],
                unscheduled_tasks=unscheduled_tasks,
                total_scheduled_minutes=0,
                explanation=f"Rejected: {exc.error_code} ({exc})",
            )

        # Compute DAG topological depth so prerequisites always precede dependents
        task_map: Dict[str, TaskItem] = {t.task_id: t for t in ordered_tasks}
        topo_level: Dict[str, int] = {}
        for t in ordered_tasks:
            prereq_levels = [
                topo_level[p] for p in t.dependencies if p in topo_level
            ]
            topo_level[t.task_id] = (
                (max(prereq_levels) + 1) if prereq_levels else 0
            )

        # Step 2: Priority Scoring & Max-Heap Construction
        scorer = PriorityScorer(reference_time=window_start)
        task_heap = scorer.build_max_heap(ordered_tasks, topo_rank=topo_level)

        # Preparation: Build free TimeSlots around FixedSlots
        available_slots = build_working_time_slots(
            window_start=window_start,
            window_end=window_end,
            fixed_slots=fixed_slots,
            use_working_windows=self.use_working_windows,
        )
        if existing_blocks:
            available_slots = _subtract_busy_blocks(
                available_slots, existing_blocks, self.interval_scheduler.break_duration
            )

        # Step 3: Semi-Greedy Interval Scheduling
        scheduled_blocks, conflict_tasks, remaining_slots = (
            self.interval_scheduler.schedule_interval(
                ordered_tasks=ordered_tasks,
                task_heap=task_heap,
                available_slots=available_slots,
            )
        )

        # Step 4: Recursive Backtracking & Overload Shortfall Calculation (Δ)
        shortfall_delta = sum(
            max(t.estimated_minutes or 0, 0) for t in unscheduled_tasks
        )
        for conflict_task in conflict_tasks:
            resolved, scheduled_blocks, delta = (
                self.backtracking_solver.resolve_conflict(
                    unplaced_task=conflict_task,
                    current_schedule=scheduled_blocks,
                    free_slots=remaining_slots,
                    task_lookup=task_map,
                )
            )
            if not resolved:
                conflict_task.status = "PENDING"
                unscheduled_tasks.append(conflict_task)
                shortfall_delta += delta

        scheduled_blocks.sort(key=lambda b: b.start_time)

        # Step 4b: Zero-overlap safety net - drop (and report as overload) any task whose
        # blocks collide with a FixedSlot or another block, instead of returning them.
        scheduled_blocks, overlap_dropped = _enforce_zero_overlap(
            scheduled_blocks, fixed_slots, task_map
        )
        already_unscheduled = {t.task_id for t in unscheduled_tasks}
        for tid in overlap_dropped:
            dropped_task = task_map.get(tid)
            if dropped_task is not None and tid not in already_unscheduled:
                dropped_task.status = "PENDING"
                unscheduled_tasks.append(dropped_task)
                shortfall_delta += max(dropped_task.estimated_minutes or 0, 0)

        # Step 5: Final Verification Pass (ConstraintValidator)
        is_valid, verify_msg = ConstraintValidator.verify_schedule(
            candidate_schedule=scheduled_blocks,
            fixed_slots=fixed_slots,
            tasks=valid_tasks,
            daily_cap_limit=self.interval_scheduler.daily_cap_soft_ceiling,
        )

        elapsed_ms = round((time.perf_counter() - start_perf) * 1000.0, 3)
        total_scheduled_minutes = sum(
            b.duration_minutes for b in scheduled_blocks
        )
        has_overlap = not is_valid and "OVERLAP" in verify_msg

        if unscheduled_tasks or not is_valid:
            overload_payload = OverloadPayload(
                shortfall_minutes=shortfall_delta
            )
            options_str = " | ".join(overload_payload.resolution_options)
            err_note = (
                f" | Input Errors: {','.join(validation_errors)}"
                if validation_errors
                else ""
            )
            explanation = (
                f"Scheduled {len(scheduled_blocks)} block(s) ({total_scheduled_minutes} mins) "
                f"in {elapsed_ms} ms | Unscheduled (Overload) tasks: {len(unscheduled_tasks)} "
                f"(Shortfall Δ = {shortfall_delta} mins) | Verification: {verify_msg} | "
                f"FixedSlot overlap: {has_overlap}{err_note} | "
                f"Resolution Options: [{options_str}]"
            )
            return ScheduleResult(
                status="OVERLOAD",
                scheduled_blocks=scheduled_blocks,
                unscheduled_tasks=unscheduled_tasks,
                total_scheduled_minutes=total_scheduled_minutes,
                explanation=explanation,
            )

        explanation = (
            f"Scheduled {len(scheduled_blocks)} block(s) ({total_scheduled_minutes} mins) "
            f"in {elapsed_ms} ms | Unscheduled (Overload) tasks: 0 | "
            f"Verification: {verify_msg} | FixedSlot overlap: {has_overlap}."
        )
        return ScheduleResult(
            status="SUCCESS",
            scheduled_blocks=scheduled_blocks,
            unscheduled_tasks=[],
            total_scheduled_minutes=total_scheduled_minutes,
            explanation=explanation,
        )


def schedule_tasks(
    tasks: List[TaskItem],
    fixed_slots: List[FixedSlot],
    window_start: datetime,
    window_end: datetime,
    break_buffer_minutes: int = BREAK_DURATION_MINUTES,
    daily_max_minutes: int = DAILY_CAP_HARD_MINUTES,
    use_working_windows: bool = False,
    existing_blocks: Optional[List[ScheduledBlock]] = None,
    allow_soft_ceiling: bool = True,
) -> ScheduleResult:
    """
    Top-level function delegating to ScheduleSolver facade.

    allow_soft_ceiling=False keeps the daily cap at daily_max_minutes (the router does this:
    going above 6 h/day is an overload option the USER must choose, ADR-005).
    """
    solver = ScheduleSolver(
        daily_cap_hard=daily_max_minutes,
        daily_cap_soft_ceiling=(
            max(daily_max_minutes, DAILY_CAP_SOFT_CEILING_MINUTES)
            if allow_soft_ceiling
            else daily_max_minutes
        ),
        break_duration=break_buffer_minutes,
        use_working_windows=use_working_windows,
    )
    return solver.solve(
        tasks=tasks,
        fixed_slots=fixed_slots,
        window_start=window_start,
        window_end=window_end,
        existing_blocks=existing_blocks,
    )


# =====================================================================
# COMPREHENSIVE MAIN TEST SUITE (5 SCENARIOS FOR LIVE VERIFICATION)
# =====================================================================

def _print_result(title: str, res: ScheduleResult) -> None:
    print("=" * 78)
    print(f"TEST SCENARIO: {title}")
    print("=" * 78)
    print(f"Overall Status          : {res.status}")
    print(f"Total Scheduled Minutes : {res.total_scheduled_minutes} mins")
    print(f"Explanation             : {res.explanation}\n")

    if res.scheduled_blocks:
        print("  [SCHEDULED BLOCKS]")
        for b in res.scheduled_blocks:
            win = IntervalScheduler._infer_window_type(b.start_time)
            print(
                f"   + [{b.block_id:<10}] {b.start_time.strftime('%a %d/%m %H:%M')} -> "
                f"{b.end_time.strftime('%H:%M')} ({win:<9}) | "
                f"{b.title} ({b.duration_minutes}m, Score={b.priority_score})"
            )
    else:
        print("  [SCHEDULED BLOCKS] None")

    if res.unscheduled_tasks:
        print("\n  [UNSCHEDULED / OVERLOAD TASKS]")
        for u in res.unscheduled_tasks:
            due = u.deadline.strftime("%a %d/%m %H:%M") if u.deadline else "None"
            print(
                f"   - [{u.status}] {u.task_id}: {u.title} "
                f"(Est: {u.estimated_minutes}m, Due: {due})"
            )
    print("\n")


if __name__ == "__main__":
    base_time = datetime(2026, 11, 2, 7, 0)  # Monday 07:00 AM
    window_end = base_time + timedelta(days=7)

    fixed_commitments = [
        FixedSlot(
            event_id="FIX_LEC_1",
            title="Computer Networks Lecture",
            category="lecture",
            start_time=datetime(2026, 11, 2, 7, 0),
            end_time=datetime(2026, 11, 2, 9, 0),
        ),
        FixedSlot(
            event_id="FIX_SLEEP_1",
            title="Night Sleep",
            category="sleep",
            start_time=datetime(2026, 11, 2, 23, 0),
            end_time=datetime(2026, 11, 3, 7, 0),
        ),
    ]

    solver = ScheduleSolver(use_working_windows=True)

    # -----------------------------------------------------------------
    # SCENARIO 1: Full 4-Step Pipeline (DAG + Max-Heap + Anti-Greedy)
    # -----------------------------------------------------------------
    # T1 must finish before T2 starts (DAG).
    # T3 & T4 have low importance and far deadlines -> Anti-Greedy spreads them
    # across different working windows (Morning / Afternoon / Evening).
    scenario_1_tasks = [
        TaskItem(
            task_id="T1",
            title="Database Schema Design (Prereq)",
            estimated_minutes=90,
            deadline=base_time + timedelta(hours=28),
            importance=4,
        ),
        TaskItem(
            task_id="T2",
            title="Backend API Implementation (Depends on T1)",
            estimated_minutes=180,  # Will be split into [90m, 90m]
            deadline=base_time + timedelta(hours=38),
            importance=5,
            dependencies=["T1"],
        ),
        TaskItem(
            task_id="T3",
            title="Read History Chapter (Low Priority - Anti-Greedy)",
            estimated_minutes=60,
            deadline=base_time + timedelta(days=6),
            importance=1,
        ),
        TaskItem(
            task_id="T4",
            title="Practice Guitar Chords (Low Priority - Anti-Greedy)",
            estimated_minutes=60,
            deadline=base_time + timedelta(days=6),
            importance=1,
        ),
    ]
    res_1 = solver.solve(
        tasks=scenario_1_tasks,
        fixed_slots=fixed_commitments,
        window_start=base_time,
        window_end=window_end,
    )
    _print_result(
        "1. Full Pipeline (DAG Order + Chunking + Anti-Greedy Window Spreading)",
        res_1,
    )

    # -----------------------------------------------------------------
    # SCENARIO 2: Recursive Backtracking (Conflict Resolution)
    # -----------------------------------------------------------------
    # Morning only has 90 mins free (09:00 - 10:30) due to FixedSlots.
    # T_HIGH (higher score due to importance=5 & 120m effort, due Tuesday) takes
    # Monday 09:00-10:30 first.
    # T_TIGHT (lower score due to importance=1, but strict deadline Monday 11:00)
    # gets popped second and fails Monday Morning!
    # BacktrackingSolver evicts T_HIGH to Monday Afternoon and places T_TIGHT in Morning!
    bt_fixed = [
        FixedSlot(
            event_id="FIX_MORNING_CLASS",
            title="Morning Lab",
            category="lab",
            start_time=datetime(2026, 11, 2, 7, 0),
            end_time=datetime(2026, 11, 2, 9, 0),
        ),
    ]
    scenario_2_tasks = [
        TaskItem(
            task_id="T_HIGH",
            title="Major Essay Draft (High Score, Flexible Tuesday Deadline)",
            estimated_minutes=90,
            deadline=datetime(2026, 11, 3, 18, 0),
            importance=5,
        ),
        TaskItem(
            task_id="T_TIGHT",
            title="Quick Online Quiz (Low Score, Strict Monday 11:00 Deadline)",
            estimated_minutes=60,
            deadline=datetime(2026, 11, 2, 11, 0),
            importance=1,
        ),
    ]
    res_2 = solver.solve(
        tasks=scenario_2_tasks,
        fixed_slots=bt_fixed,
        window_start=base_time,
        window_end=window_end,
    )
    _print_result(
        "2. Recursive Backtracking (Evicts T_HIGH to Afternoon so T_TIGHT meets 11:00 Deadline)",
        res_2,
    )

    # -----------------------------------------------------------------
    # SCENARIO 3: Overload Detection & Shortfall Δ (UC09)
    # -----------------------------------------------------------------
    scenario_3_tasks = [
        TaskItem(
            task_id="T_OK",
            title="Calculus Review",
            estimated_minutes=90,
            deadline=base_time + timedelta(hours=12),
            importance=4,
        ),
        TaskItem(
            task_id="T_IMPOSSIBLE",
            title="Impossible 3-Hour Project Due in 1 Hour",
            estimated_minutes=180,
            deadline=base_time + timedelta(hours=1),
            importance=5,
        ),
    ]
    res_3 = solver.solve(
        tasks=scenario_3_tasks,
        fixed_slots=fixed_commitments,
        window_start=base_time,
        window_end=window_end,
    )
    _print_result(
        "3. Overload Detection & Shortfall Delta (UC09 - Options A, B, C)",
        res_3,
    )

    # -----------------------------------------------------------------
    # SCENARIO 4: Cyclic Dependency Rejection (ERR_CYCLIC_DEPENDENCY - UC10)
    # -----------------------------------------------------------------
    scenario_4_tasks = [
        TaskItem(
            task_id="CYCLE_A",
            title="Module A (Waits for B)",
            estimated_minutes=60,
            deadline=base_time + timedelta(days=2),
            dependencies=["CYCLE_B"],
        ),
        TaskItem(
            task_id="CYCLE_B",
            title="Module B (Waits for A)",
            estimated_minutes=60,
            deadline=base_time + timedelta(days=2),
            dependencies=["CYCLE_A"],
        ),
    ]
    res_4 = solver.solve(
        tasks=scenario_4_tasks,
        fixed_slots=fixed_commitments,
        window_start=base_time,
        window_end=window_end,
    )
    _print_result(
        "4. Kahn's Algorithm Cycle Detection (ERR_CYCLIC_DEPENDENCY - UC10)",
        res_4,
    )

    # -----------------------------------------------------------------
    # SCENARIO 5: Urgent Task Preemption via ReoptimizationEngine (UC08)
    # -----------------------------------------------------------------
    print("=" * 78)
    print("TEST SCENARIO: 5. Urgent Task Preemption (ReoptimizationEngine - UC08)")
    print("=" * 78)
    urgent_task = TaskItem(
        task_id="T_URGENT",
        title="Hotfix Production Bug (Urgent Insertion)",
        estimated_minutes=60,
        deadline=datetime(2026, 11, 2, 16, 0),
        importance=5,
    )
    remaining_slots = build_working_time_slots(
        base_time, window_end, fixed_commitments, use_working_windows=True
    )
    reopt_blocks, unplaced_after_reopt = solver.reopt_engine.insert_urgent_task(
        urgent_task=urgent_task,
        existing_schedule=res_1.scheduled_blocks,
        available_slots=remaining_slots,
        task_lookup={t.task_id: t for t in scenario_1_tasks},
    )
    for b in reopt_blocks:
        print(
            f"   * [{b.block_id:<12}] {b.start_time.strftime('%a %d/%m %H:%M')} -> "
            f"{b.end_time.strftime('%H:%M')} | {b.title} ({b.duration_minutes}m)"
        )
    print("=" * 78)

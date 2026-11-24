"""
Module: src/capabilities/query_service.py  (UC04 - Step 5, ADR-005)

Answers questions about the stored schedule WITHOUT an LLM call: the filter is read with rules,
the answer is computed with SQL (ScheduleStore) and the free-interval routine of the scheduler,
and the reply is a Vietnamese template. Three query types:

    TASK_LIST         "Cho mình xem các việc ưu tiên cao chưa làm tuần này"   -> rows + remaining hours
    FREE_SLOTS        "Thứ Tư tuần này mình còn trống khung giờ nào?"        -> free intervals of one day
    WORKLOAD_SUMMARY  "Thống kê số giờ đã xếp từng ngày, ngày nào nặng nhất" -> minutes per day + peak day
"""

from __future__ import annotations

import re
from datetime import date, datetime, time, timedelta
from typing import Optional

from src.capabilities.scheduler import DAILY_CAP_HARD_MINUTES, get_free_intervals
from src.capabilities.vi_parser import PRIORITY_PHRASES, _find_day_tokens, fold
from src.schemas import FixedSlot
from src.storage.schedule_store import ScheduleStore

PRIORITY_LABELS = {2: "LOW", 3: "MEDIUM", 4: "HIGH", 5: "CRITICAL", 1: "LOW"}
MIN_FREE_SLOT_MINUTES = 30            # shorter gaps are not worth listing
PEAK_DAY_RATIO = 0.8                  # a day at >= 80 % of the 6 h cap is flagged "gần chạm trần"
DAY_START, DAY_END = time(7, 0), time(23, 0)
VI_DAY_NAMES = ["Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu", "Thứ Bảy", "Chủ nhật"]

_FREE_RE = re.compile(r"\b(?:con trong|trong (?:khung|gio|buoi)|ranh|khung gio nao|free)\b")
_SUMMARY_RE = re.compile(r"\b(?:thong ke|tong so gio .{0,30}tung ngay|tung ngay|ngay nao (?:nang|ban|nhieu)|workload)\b")
_PENDING_RE = re.compile(r"\b(?:chua lam|chua xong|chua hoan thanh|con lai|chua bat dau|pending|unfinished)\b")
_PRIORITY_RE = re.compile(
    r"\b(" + "|".join(re.escape(p) for p in sorted(PRIORITY_PHRASES, key=len, reverse=True)) + r")\b"
)


def _week_bounds(day: date, next_week: bool = False) -> tuple[datetime, datetime]:
    monday = day - timedelta(days=day.weekday()) + timedelta(days=7 if next_week else 0)
    start = datetime.combine(monday, time.min)
    return start, start + timedelta(days=7)


def parse_query_filter(text: str, now: datetime) -> dict:
    """Rule-based filter. Keys follow the benchmark vocabulary (day_of_week: 2 = Monday ... 8 = Sunday)."""
    folded = fold(text)
    flt: dict = {}
    if _FREE_RE.search(folded):
        flt["query_type"] = "FREE_SLOTS"
    elif _SUMMARY_RE.search(folded):
        flt["query_type"] = "WORKLOAD_SUMMARY"
    else:
        flt["query_type"] = "TASK_LIST"

    pm = _PRIORITY_RE.search(folded)
    if pm:
        flt["priority"] = PRIORITY_LABELS[PRIORITY_PHRASES[pm.group(1)]]
    if _PENDING_RE.search(folded):
        flt["status"] = "PENDING"
    if re.search(r"\btuan (?:sau|toi)\b", folded):
        flt["time_range"] = "NEXT_WEEK"
    elif re.search(r"\btuan nay\b", folded):
        flt["time_range"] = "CURRENT_WEEK"

    day_tokens = _find_day_tokens(folded, 0, len(folded), now)
    rel = next((t for t in day_tokens if t.kind == "rel"), None)
    weekday = next((t for t in day_tokens if t.kind == "weekday"), None)
    if weekday is not None:
        flt["day_of_week"] = weekday.value + 2
    elif rel is not None:
        flt["day_of_week"] = (now.weekday() + rel.value) % 7 + 2
    if flt["query_type"] == "WORKLOAD_SUMMARY" and "time_range" not in flt:
        flt["time_range"] = "CURRENT_WEEK"
    return flt


def _target_day(flt: dict, now: datetime) -> date:
    if "day_of_week" not in flt:
        return now.date()
    monday = now.date() - timedelta(days=now.weekday())
    if flt.get("time_range") == "NEXT_WEEK":
        monday += timedelta(days=7)
    return monday + timedelta(days=flt["day_of_week"] - 2)


def _hours(minutes: int) -> str:
    value = round(minutes / 60, 2)
    return f"{value:g}".replace(".", ",")


def run_query(flt: dict, store: ScheduleStore, fixed_slots_for, now: datetime) -> tuple[dict, str]:
    """
    Executes the filter. `fixed_slots_for(start, end)` returns the hard FixedSlots of a window
    (calendar + user-reported busy times). Returns (query_result, Vietnamese message).
    """
    qtype = flt["query_type"]

    if qtype == "FREE_SLOTS":
        day = _target_day(flt, now)
        start = max(datetime.combine(day, DAY_START), now)
        end = datetime.combine(day, DAY_END)
        busy = list(fixed_slots_for(start, end))
        busy += [
            FixedSlot(event_id=b.block_id, title=b.title, category="busy", start_time=b.start_time, end_time=b.end_time)
            for b in store.blocks(start, end)
        ]
        intervals = [
            (s, e) for s, e in get_free_intervals(start, end, busy)
            if (e - s).total_seconds() / 60 >= MIN_FREE_SLOT_MINUTES
        ] if start < end else []
        used = sum(b.duration_minutes for b in store.blocks(datetime.combine(day, time.min), datetime.combine(day, time.max)))
        result = {
            "query_type": qtype, "date": day.isoformat(),
            "free_slots": [{"start": s.strftime("%H:%M"), "end": e.strftime("%H:%M"),
                            "minutes": int((e - s).total_seconds() // 60)} for s, e in intervals],
            "study_minutes_left_under_cap": max(0, DAILY_CAP_HARD_MINUTES - used),
        }
        name = f"{VI_DAY_NAMES[day.weekday()]} {day:%d/%m}"
        if not intervals:
            return result, f"{name} không còn khung trống nào từ 30 phút trở lên."
        slots = ", ".join(f"{s:%H:%M}–{e:%H:%M}" for s, e in intervals)
        return result, (
            f"{name} còn trống: {slots}. Trần học trong ngày còn {_hours(result['study_minutes_left_under_cap'])} giờ."
        )

    week_start, week_end = _week_bounds(now.date(), flt.get("time_range") == "NEXT_WEEK")

    if qtype == "WORKLOAD_SUMMARY":
        per_day = store.minutes_per_day(week_start, week_end)
        days = [week_start.date() + timedelta(days=i) for i in range(7)]
        rows = [{"date": d.isoformat(), "day": VI_DAY_NAMES[i], "minutes": per_day.get(d, 0)} for i, d in enumerate(days)]
        peak = max(rows, key=lambda r: r["minutes"])
        near_cap = [r["day"] for r in rows if r["minutes"] >= PEAK_DAY_RATIO * DAILY_CAP_HARD_MINUTES]
        result = {"query_type": qtype, "days": rows, "total_minutes": sum(per_day.values()),
                  "peak_day": peak["date"] if peak["minutes"] else None, "near_cap_days": near_cap}
        if not result["total_minutes"]:
            return result, "Tuần này chưa có giờ học nào được xếp."
        message = (
            f"Tổng {_hours(result['total_minutes'])} giờ đã xếp. Ngày nặng nhất: {peak['day']} "
            f"({_hours(peak['minutes'])} giờ)."
        )
        if near_cap:
            message += f" Gần chạm trần 6 giờ: {', '.join(near_cap)}."
        return result, message

    # TASK_LIST
    importance = {"LOW": (None, 2), "MEDIUM": (3, 3), "HIGH": (4, None), "CRITICAL": (5, None)}.get(flt.get("priority"), (None, None))
    tasks = store.tasks(status=flt.get("status"), min_importance=importance[0], max_importance=importance[1])
    rows = []
    remaining_total = 0
    all_blocks = store.blocks()
    for task in tasks:
        blocks = [b for b in all_blocks if b.task_id == task.task_id]
        in_range = any(week_start <= b.start_time < week_end for b in blocks) or (
            task.deadline is not None and week_start <= task.deadline < week_end
        )
        if "time_range" in flt and not in_range:
            continue
        remaining = sum(b.duration_minutes for b in blocks if b.end_time > now)
        remaining_total += remaining
        rows.append({
            "task_id": task.task_id, "title": task.title, "importance": task.importance,
            "deadline": task.deadline.isoformat() if task.deadline else None, "remaining_minutes": remaining,
            "next_block": min((b.start_time for b in blocks if b.end_time > now), default=None),
        })
    for r in rows:
        r["next_block"] = r["next_block"].isoformat() if r["next_block"] else None
    result = {"query_type": "TASK_LIST", "tasks": rows, "remaining_minutes": remaining_total}
    if not rows:
        return result, "Không có công việc nào khớp với yêu cầu."
    listing = "; ".join(
        f"{r['title']} (hạn {datetime.fromisoformat(r['deadline']):%H:%M %d/%m})" if r["deadline"] else r["title"]
        for r in rows
    )
    return result, f"{len(rows)} việc: {listing}. Tổng thời gian còn lại: {_hours(remaining_total)} giờ."

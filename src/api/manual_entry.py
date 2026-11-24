"""
Module: src/api/manual_entry.py  (Step 6 - ADR-007, decision E2)

Manual task form (UC11) -> the existing pipeline, without changing the router.

`process_request` only accepts text, but its clarification branch (UC06) already continues from a
stored draft of structured tasks: validation -> decomposition -> scheduling -> verification ->
commit. The form therefore stores its tasks as a "clarification" draft with `save_pending` and
sends a neutral confirmation ("ok") with that `draft_id`. Every task already has the fields the
user typed, so the confirmation fills nothing; missing fields are asked for exactly as in chat.

The draft payload format belongs to the router (`_plan_and_respond` writes it, `process_request`
reads it). `tests/test_api.py` locks it: the keys must match a draft the router itself saved.

Titles never pass through the chat guardrail on this path, so each title is screened here with the
same `validate_raw_input` before anything is stored (a long title could reach the LLM decomposer).
"""

from __future__ import annotations

from datetime import datetime
from pathlib import Path

from src.api.deps import to_local_naive
from src.api.models import ManualTaskIn
from src.orchestration.router import process_request
from src.safety.guardrails import ERR_INPUT_LENGTH, validate_raw_input
from src.schemas import OrchestratorResponse, TaskItem
from src.storage.schedule_store import ScheduleStore

MANUAL_CONFIRMATION_TEXT = "ok"
MANUAL_PROVENANCE = "user_manual_form"
DRAFT_PAYLOAD_KEYS = ("tasks", "suggestions", "provenance")


def build_draft_payload(rows: list[ManualTaskIn]) -> dict:
    """Same shape as the draft the router saves in its clarification branch."""
    tasks = [
        TaskItem(
            task_id=f"TSK_{index:02d}",
            title=row.title,
            estimated_minutes=row.estimated_minutes,
            deadline=to_local_naive(row.deadline) if row.deadline else None,
            importance=row.importance,
            is_splittable=row.is_splittable,
            duration_provenance=MANUAL_PROVENANCE if row.estimated_minutes is not None else None,
        )
        for index, row in enumerate(rows, start=1)
    ]
    return {"tasks": [t.model_dump(mode="json") for t in tasks], "suggestions": {}, "provenance": {}}


def _screen_titles(rows: list[ManualTaskIn]) -> OrchestratorResponse | None:
    """Same rejection as the router's Step 1 if any title fails the raw-input guardrail."""
    for row in rows:
        is_safe, code, reason = validate_raw_input(row.title)
        if is_safe:
            continue
        if code == ERR_INPUT_LENGTH:
            return OrchestratorResponse(
                route="REJECT_INVALID_INPUT", status="REJECTED", message=reason or "Yêu cầu không hợp lệ.",
                error_code=code, intent="ADD_TASK", parser_used="none",
            )
        return OrchestratorResponse(
            route="REJECT_OUT_OF_SCOPE", status="REJECTED",
            message=reason or "Yêu cầu bị từ chối: trợ lý chỉ hỗ trợ lập lịch học tập.",
            error_code=code, intent="OUT_OF_SCOPE", parser_used="none",
        )
    return None


def submit_manual_tasks(
    rows: list[ManualTaskIn],
    reference_now: datetime,
    store: ScheduleStore,
    calendar_path: Path,
    templates_path: Path,
) -> OrchestratorResponse:
    rejection = _screen_titles(rows)
    if rejection is not None:
        return rejection
    draft_id = store.save_pending("clarification", build_draft_payload(rows), reference_now)
    return process_request(
        MANUAL_CONFIRMATION_TEXT, reference_now,
        calendar_path=str(calendar_path), templates_path=str(templates_path),
        store=store, draft_id=draft_id,
    )

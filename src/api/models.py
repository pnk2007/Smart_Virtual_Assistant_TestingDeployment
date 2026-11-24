"""
Module: src/api/models.py  (Step 6 - ADR-007)

Transport models of the HTTP API. Domain answers are always the core's `OrchestratorResponse`
(src/schemas.py); the models here only describe what the client sends and the few endpoints that
do not go through the router (health, week view, discarding pending work, demo reset).

Validation here is structural only (types, lengths). Domain rules - negative durations, past
deadlines, prompt injection, cycles - stay in the core so error codes keep the ADR-003 vocabulary.
"""

from __future__ import annotations

from datetime import date, datetime
from typing import Literal, Optional

from pydantic import BaseModel, Field, field_validator

from src.schemas import FixedSlot, ScheduledBlock, TaskItem

# Transport limit only; the guardrail's own limit (2000 chars) still produces ERR_INPUT_LENGTH.
MAX_MESSAGE_CHARS = 10_000
MAX_MANUAL_TASKS = 10


class ChatRequest(BaseModel):
    message: str = Field(..., max_length=MAX_MESSAGE_CHARS)
    reference_now: Optional[datetime] = None
    draft_id: Optional[str] = Field(default=None, max_length=64)


class ReferenceNowRequest(BaseModel):
    reference_now: Optional[datetime] = None


class ManualTaskIn(BaseModel):
    """One row of the manual entry form (UC11). Missing duration / deadline -> the core asks for it."""
    title: str = Field(..., max_length=255)
    estimated_minutes: Optional[int] = None
    deadline: Optional[datetime] = None
    importance: int = Field(default=3, ge=1, le=5)
    is_splittable: bool = True

    @field_validator("title")
    @classmethod
    def _title_not_blank(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("title must not be blank")
        return value


class ManualTasksRequest(BaseModel):
    reference_now: Optional[datetime] = None
    tasks: list[ManualTaskIn] = Field(..., min_length=1, max_length=MAX_MANUAL_TASKS)


class HealthResponse(BaseModel):
    status: Literal["ok"] = "ok"
    llm_mode: Literal["gemini", "rules_offline"]
    model_name: str
    default_demo_now: datetime       # value the UI pre-fills in its "demo time" switch
    server_demo_now: Optional[datetime]  # DEMO_NOW, used when a request has no reference_now
    allow_demo_reset: bool
    single_user_local: bool = True


class WeekView(BaseModel):
    week_start: date
    week_end: date                   # exclusive
    reference_now: datetime
    fixed_slots: list[FixedSlot]     # timetable (lectures, labs, meals, sleep ...)
    busy_slots: list[FixedSlot]      # times the user reported as busy (UC08)
    blocks: list[ScheduledBlock]     # committed study blocks
    tasks: list[TaskItem]            # every stored task (status, importance, deadline for the UI)


class DiscardResponse(BaseModel):
    id: str
    kind: Literal["proposal", "clarification"]
    discarded: bool
    message: str


class ResetResponse(BaseModel):
    reset: bool
    message: str


# ---------------------------------------------------------------- task lifecycle (decision E6)
class CancelTaskRequest(ReferenceNowRequest):
    # Cancelling a task that others depend on first returns the chain; the UI asks the user and
    # repeats the call with confirm_cascade = true to cancel the whole chain.
    confirm_cascade: bool = False


class TaskActionResponse(BaseModel):
    action: Literal["complete", "cancel"]
    done: bool                                   # False only while a cascade waits for confirmation
    requires_confirmation: bool = False
    task_ids: list[str]                          # the task, then (cancel) the dependents in the chain
    removed_block_ids: list[str] = Field(default_factory=list)
    tasks: list[TaskItem]                        # same order as task_ids; full data to pre-fill "edit"
    message: str

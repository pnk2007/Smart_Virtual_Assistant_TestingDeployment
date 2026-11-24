"""
Module: src/api/routes.py  (Step 6 - ADR-007)

HTTP endpoints. Each one resolves `reference_now`, opens the file-backed store and calls an
existing core function; no scheduling, routing or safety logic lives here.

HTTP status policy:
    200  every OrchestratorResponse, including REJECTED / OVERLOAD (they are domain answers)
    404  discarding a proposal / draft that does not exist
    403  demo reset while ALLOW_DEMO_RESET is off
    422  malformed request (FastAPI validation)
    503  the fixed timetable cannot be read for the week view
"""

from __future__ import annotations

import os
from datetime import date, datetime, time, timedelta
from typing import Optional

from fastapi import APIRouter, Body, HTTPException, Query, Request

import src.capabilities.llm_decomposer as llm_decomposer
from src.api import deps
from src.api.manual_entry import submit_manual_tasks
from src.api.models import (
    ChatRequest,
    DiscardResponse,
    HealthResponse,
    ManualTasksRequest,
    ReferenceNowRequest,
    ResetResponse,
    WeekView,
)
from src.api.settings import DEFAULT_DEMO_NOW, Settings
from src.capabilities.retrieval import RetrievalEngine
from src.orchestration.router import approve_proposal, process_request
from src.schemas import OrchestratorResponse

router = APIRouter(prefix="/api")

PLACEHOLDER_API_KEY = "your_api_key_here"   # same placeholder llm_decomposer treats as "no key"


def _settings(request: Request) -> Settings:
    return request.app.state.settings


def _now(request: Request, value: Optional[datetime]) -> datetime:
    return deps.resolve_reference_now(value, _settings(request))


def llm_mode() -> str:
    """Mirrors the check in llm_decomposer.parse_request: Gemini only with the SDK and a real key."""
    key = os.getenv("GEMINI_API_KEY")
    if llm_decomposer.GENAI_AVAILABLE and key and key != PLACEHOLDER_API_KEY:
        return "gemini"
    return "rules_offline"


# ---------------------------------------------------------------------------------------- health
@router.get("/health", response_model=HealthResponse)
def health(request: Request) -> HealthResponse:
    settings = _settings(request)
    return HealthResponse(
        llm_mode=llm_mode(),
        model_name=llm_decomposer.DEFAULT_MODEL,
        default_demo_now=settings.demo_now or DEFAULT_DEMO_NOW,
        server_demo_now=settings.demo_now,
        allow_demo_reset=settings.allow_demo_reset,
    )


# ------------------------------------------------------------------------------------------ chat
@router.post("/chat", response_model=OrchestratorResponse)
def chat(request: Request, body: ChatRequest) -> OrchestratorResponse:
    settings = _settings(request)
    now = _now(request, body.reference_now)
    with deps.open_store(settings) as store:
        return process_request(
            body.message, now,
            calendar_path=str(settings.calendar_path), templates_path=str(settings.templates_path),
            store=store, draft_id=body.draft_id or None,
        )


# ------------------------------------------------------------------------------ proposals (UC05)
@router.post("/proposals/{proposal_id}/approve", response_model=OrchestratorResponse)
def approve(request: Request, proposal_id: str, body: Optional[ReferenceNowRequest] = Body(default=None)):
    now = _now(request, body.reference_now if body else None)
    with deps.open_store(_settings(request)) as store:
        return approve_proposal(proposal_id, now, store)


@router.post("/proposals/{proposal_id}/reject", response_model=DiscardResponse)
def reject(request: Request, proposal_id: str) -> DiscardResponse:
    with deps.open_store(_settings(request)) as store:
        payload = store.pop_pending(proposal_id, "proposal")
    if payload is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy đề xuất này (có thể đã được duyệt hoặc hủy).")
    return DiscardResponse(id=proposal_id, kind="proposal", discarded=True,
                           message="Đã bỏ đề xuất. Lịch của bạn không thay đổi.")


# --------------------------------------------------------------------------------- drafts (UC06)
@router.delete("/drafts/{draft_id}", response_model=DiscardResponse)
def discard_draft(request: Request, draft_id: str) -> DiscardResponse:
    with deps.open_store(_settings(request)) as store:
        payload = store.pop_pending(draft_id, "clarification")
    if payload is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy bản nháp này (có thể đã được xử lý).")
    return DiscardResponse(id=draft_id, kind="clarification", discarded=True,
                           message="Đã hủy câu hỏi bổ sung. Lịch của bạn không thay đổi.")


# ------------------------------------------------------------------------------ manual form (UC11)
@router.post("/tasks/manual", response_model=OrchestratorResponse)
def manual_tasks(request: Request, body: ManualTasksRequest) -> OrchestratorResponse:
    settings = _settings(request)
    now = _now(request, body.reference_now)
    with deps.open_store(settings) as store:
        return submit_manual_tasks(body.tasks, now, store, settings.calendar_path, settings.templates_path)


# ------------------------------------------------------------------------------------- week view
@router.get("/schedule/week", response_model=WeekView)
def week(
    request: Request,
    week_start: Optional[date] = Query(default=None, description="Any day of the week; normalised to Monday."),
    reference_now: Optional[datetime] = Query(default=None),
) -> WeekView:
    settings = _settings(request)
    now = _now(request, reference_now)
    monday = (week_start or now.date())
    monday -= timedelta(days=monday.weekday())
    start = datetime.combine(monday, time.min)
    end = start + timedelta(days=7)
    try:
        fixed = RetrievalEngine(str(settings.calendar_path), str(settings.templates_path)).load_fixed_calendar(start, end)
    except (OSError, ValueError) as exc:
        raise HTTPException(status_code=503, detail=f"Không đọc được thời khóa biểu cố định ({type(exc).__name__}).")
    with deps.open_store(settings) as store:
        return WeekView(
            week_start=monday, week_end=end.date(), reference_now=now,
            fixed_slots=fixed, busy_slots=store.busy_slots(start, end),
            blocks=store.blocks(start, end), tasks=store.tasks(),
        )


# ------------------------------------------------------------------------------------ demo reset
@router.post("/demo/reset", response_model=ResetResponse)
def demo_reset(request: Request) -> ResetResponse:
    settings = _settings(request)
    if not settings.allow_demo_reset:
        raise HTTPException(status_code=403, detail="Chức năng làm mới dữ liệu đang tắt (ALLOW_DEMO_RESET=1 để bật).")
    deps.reset_store(settings)
    return ResetResponse(reset=True, message="Đã xóa toàn bộ lịch đã lưu.")

"""
Module: src/ui/server.py  (V6 Notion-Style Consumer Productivity Server + Full Task CRUD)

Serves the Notion-inspired workspace (`src/ui/static/index.html`,
`src/ui/static/style.css`, `src/ui/static/app.js`) while mounting all backend
`/api/*` orchestration routes from `src/api/routes.py` plus user-facing
endpoints:
    POST   /api/schedule
    POST   /api/clarify
    POST   /api/clarify/cancel
    POST   /api/manual
    POST   /api/overload/resolve
    POST   /api/block/pin
    POST   /api/block/complete
    POST   /api/block/update
    POST   /api/block/delete
    DELETE /api/block/{block_id}
    POST   /api/tasks/clear-completed
    POST   /api/fixed-slot/toggle
    POST   /api/fixed-slot/restore
    POST   /api/disrupt

Run:
    uvicorn src.ui.server:app --reload
"""

from __future__ import annotations

import logging
import mimetypes
import uuid
from datetime import date, datetime, time, timedelta
from pathlib import Path
from typing import Any, Optional

from fastapi import Body, FastAPI, HTTPException, Query, Request
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from src.api import deps
from src.api.manual_entry import submit_manual_tasks
from src.api.models import ManualTaskIn, ManualTasksRequest
from src.api.routes import router as api_router
from src.api.settings import Settings
from src.capabilities.reoptimizer import block_out, free_capacity
from src.capabilities.retrieval import RetrievalEngine
from src.capabilities.scheduler import (
    ANTI_GREEDY_X_PRIORITY_THRESHOLD,
    ANTI_GREEDY_Y_DAYS_THRESHOLD,
    ANTI_GREEDY_Z_DAILY_TASK_LIMIT,
    BREAK_DURATION_MINUTES,
    DAILY_CAP_HARD_MINUTES,
    DAGResolver,
    PriorityScorer,
    calculate_priority_score,
    get_free_intervals,
    schedule_tasks,
)
from src.orchestration.router import PLANNING_HORIZON_DAYS, _remap, approve_proposal, process_request
from src.orchestration.state import SESSION_MANAGER
from src.schemas import FixedSlot, OrchestratorResponse, ScheduledBlock, ScheduleResult, TaskItem

logger = logging.getLogger("src.ui")

UI_STATIC_DIR: Path = Path(__file__).resolve().parent / "static"

for _type, _ext in (("text/javascript", ".js"), ("text/css", ".css"), ("font/woff2", ".woff2")):
    mimetypes.add_type(_type, _ext)


class SchedulePromptRequest(BaseModel):
    user_input: Optional[str] = None
    message: Optional[str] = None
    reference_now: Optional[str] = None
    draft_id: Optional[str] = None
    language: Optional[str] = None


class ClarifyPromptRequest(BaseModel):
    reply: Optional[str] = None
    message: Optional[str] = None
    draft_id: Optional[str] = None
    reference_now: Optional[str] = None
    language: Optional[str] = None


class OverloadResolveRequest(BaseModel):
    action: str = Field(default="partial_fit")
    proposal_id: Optional[str] = None
    reference_now: Optional[str] = None


class BlockPinRequest(BaseModel):
    block_id: str
    task_id: Optional[str] = None
    start_time: Optional[str] = None
    end_time: Optional[str] = None
    title: Optional[str] = None
    reference_now: Optional[str] = None


class BlockCompleteRequest(BaseModel):
    block_id: str
    task_id: Optional[str] = None
    reference_now: Optional[str] = None


class BlockDeleteRequest(BaseModel):
    block_id: str
    task_id: Optional[str] = None
    delete_mode: str = Field(default="single")  # single | sequence | series_following | series_all
    group_id: Optional[str] = None
    series_id: Optional[str] = None
    reference_now: Optional[str] = None


class BlockCreateRequest(BaseModel):
    title: str
    date: Optional[str] = None
    start_time: str = Field(default="auto")
    duration_minutes: int = Field(default=60, ge=15, le=720)
    importance: int = Field(default=3, ge=1, le=5)
    group_id: Optional[str] = None
    group_order: Optional[int] = None
    recurrence_rule: Optional[str] = None
    recurrence_count: int = Field(default=4, ge=1, le=30)
    series_id: Optional[str] = None
    allow_overlap: bool = False
    auto_slot: bool = False
    reference_now: Optional[str] = None


class BlockUpdateRequest(BaseModel):
    block_id: str
    task_id: Optional[str] = None
    title: str
    date: Optional[str] = None
    start_time: str
    duration_minutes: int = Field(default=60, ge=15, le=720)
    group_id: Optional[str] = None
    group_order: Optional[int] = None
    recurrence_rule: Optional[str] = None
    series_id: Optional[str] = None
    scope: str = Field(default="this")  # this | following | all
    ripple_group: bool = True
    allow_overlap: bool = False
    reference_now: Optional[str] = None


class BlockGroupRequest(BaseModel):
    action: str = Field(default="link")  # link | unlink
    block_ids: list[str] = Field(default_factory=list)
    group_id: Optional[str] = None
    reference_now: Optional[str] = None


class NotesSyncRequest(BaseModel):
    notes: list[dict[str, Any]] = Field(default_factory=list)


class FixedSlotToggleRequest(BaseModel):
    event_id: Optional[str] = None
    start_time: str
    title: Optional[str] = None


class DisruptBusyRequest(BaseModel):
    title: str = Field(default="Busy Time")
    label: Optional[str] = None
    date: Optional[str] = None
    day: Optional[str] = None
    start_time: str
    end_time: Optional[str] = None
    duration_minutes: int = Field(default=60, ge=15, le=720)
    reference_now: Optional[str] = None


class ScheduleRestoreSnapshotRequest(BaseModel):
    blocks: list[dict[str, Any]] = Field(default_factory=list)
    busy_slots: list[dict[str, Any]] = Field(default_factory=list)
    pinned_block_ids: list[str] = Field(default_factory=list)
    completed_block_ids: list[str] = Field(default_factory=list)
    hidden_fixed_slot_keys: list[str] = Field(default_factory=list)
    reference_now: Optional[str] = None


def _localize_response_message(resp: OrchestratorResponse, language: Optional[str]) -> OrchestratorResponse:
    lang = (language or "").strip().lower()
    if lang != "en":
        return resp
    blocks = (resp.schedule_result.scheduled_blocks if resp.schedule_result else []) or []
    total_mins = (resp.schedule_result.total_scheduled_minutes if resp.schedule_result else 0) or sum(
        b.duration_minutes for b in blocks
    )
    hours, mins = divmod(int(total_mins), 60)
    dur_str = f"{hours}h {mins}m" if hours and mins else (f"{hours}h" if hours else f"{mins}m")

    msg = resp.message or ""
    if resp.status == "OK" and resp.committed and blocks:
        msg = f"Scheduled {len(blocks)} session(s) ({dur_str}) without conflicts."
        # Keep the router's break reminder for a long fixed block (ADR-008 D11).
        if "nên nghỉ" in (resp.message or ""):
            long_blk = max(blocks, key=lambda b: b.duration_minutes)
            lh, lm = divmod(int(long_blk.duration_minutes), 60)
            long_str = f"{lh}h {lm}m" if lh and lm else (f"{lh}h" if lh else f"{lm}m")
            msg += (
                f" Note: '{long_blk.title}' runs {long_str} straight "
                f"({long_blk.start_time:%H:%M}–{long_blk.end_time:%H:%M}); "
                "take a 10–15 min break every 60–90 minutes."
            )
        # A personal appointment that hit a class was moved to the nearest free slot: say so.
        for mv in resp.moved_commitments or []:
            try:
                rs, re_, ns, ne = (datetime.fromisoformat(mv[k]) for k in ("requested_start", "requested_end", "new_start", "new_end"))
            except (KeyError, ValueError):
                continue
            msg += (
                f" '{mv.get('title')}' at {rs:%H:%M}–{re_:%H:%M} on {rs:%a %d/%m}"
                + (f" (and {mv['days'] - 1} more days)" if mv.get("days", 1) > 1 else "")
                + " clashes with "
                + f"{', '.join(mv.get('conflicts') or [])}, so it was moved to the nearest free slot "
                + f"{ns:%H:%M}–{ne:%H:%M}. If the appointment cannot move, drag it back."
            )
    elif resp.status == "CLARIFICATION_NEEDED":
        field_en = {
            "deadline": "deadline",
            "estimated_minutes": "estimated duration",
            "time_window": "busy time window (start/end time and day)",
            "tasks": "task title, duration, and deadline",
        }
        missing_en = ", ".join(field_en.get(f, f) for f in (resp.missing_fields or [])) or "deadline or duration"
        task_names = ", ".join(f"'{t.title}'" for t in (resp.extracted_tasks or []) if t.title)
        prefix = f"For {task_names}: " if task_names else ""
        msg = f"More details needed. {prefix}Please specify the {missing_en}."
    elif resp.status == "PENDING_APPROVAL":
        parts = [t for t in (resp.extracted_tasks or []) if t.is_decomposed]
        n_parts = len(parts) or len(blocks)
        sessions = f" across {len(blocks)} sessions" if blocks and len(blocks) != n_parts else ""
        msg = (
            f"Large task split into {n_parts} parts ({dur_str}){sessions}. "
            "Click 'Save Study Sessions' to commit to your calendar."
        )
    elif resp.status == "OVERLOAD":
        ov = resp.overload_resolution or {}
        if resp.error_code == "ERR_FIXED_COMMITMENT_CONFLICT":
            msg = "Requested time conflicts with a fixed university class or commitment. Please choose a resolution option."
        elif resp.error_code == "ERR_DAILY_CAP_EXCEEDED":
            msg = "Requested duration exceeds the 6.0-hour daily study limit. Choose an option below to adjust."
        else:
            req_h = ov.get("required_hours")
            avail_h = ov.get("available_free_hours")
            if req_h is not None and avail_h is not None:
                # Keep the requested time window and the shortfall (ADR-008 D13).
                where = "before the deadline"
                w_start, w_end = ov.get("window_start"), ov.get("deadline")
                if w_start and w_end:
                    try:
                        ws, we = datetime.fromisoformat(w_start), datetime.fromisoformat(w_end)
                        where = f"in the window {ws:%H:%M %d/%m}–{we:%H:%M %d/%m}"
                    except ValueError:
                        pass
                deficit = ov.get("deficit_hours")
                if deficit:
                    msg = (f"Schedule overload: {req_h}h needed {where}, but only {avail_h}h of open "
                           f"capacity remains ({deficit}h short).")
                else:
                    msg = (f"Almost full: {req_h}h needed {where} and {avail_h}h is free on paper, but the gaps "
                           "are too short or scattered for 60–90 min sessions with 15 min breaks.")
                msg += " Choose an option below."
            else:
                msg = "Not enough open study slots before the deadline. Please select a resolution strategy below."
    elif resp.status == "REJECTED":
        if resp.error_code == "ERR_DUPLICATE_TASK":
            msg = msg.split(" / ")[0]
        elif resp.error_code == "ERR_INVALID_DURATION":
            msg = "Invalid duration: task duration must be a positive number of minutes."
        elif resp.error_code == "ERR_PAST_DEADLINE":
            msg = "Invalid deadline: the deadline cannot be in the past."
        elif resp.error_code == "ERR_CYCLIC_DEPENDENCY":
            msg = "Circular dependency detected between tasks. Please remove the loop."
        elif resp.error_code in ("SECURITY_PROMPT_INJECTION", "SECURITY_DESTRUCTIVE_OR_OUT_OF_SCOPE", "ERR_INPUT_REJECTED"):
            msg = "Request declined: this assistant is dedicated to academic scheduling and productivity."
    return resp.model_copy(update={"message": msg})


def _get_cfg(request: Request) -> Settings:
    return request.app.state.settings


def _resolve_ref_now(request: Request, raw_iso: Optional[str]) -> datetime:
    cfg = _get_cfg(request)
    if raw_iso and raw_iso.strip():
        try:
            dt = datetime.fromisoformat(raw_iso.strip().replace("Z", "")).replace(tzinfo=None, microsecond=0)
            return deps.resolve_reference_now(dt, cfg)
        except ValueError:
            pass
    if cfg.demo_now is not None:
        return cfg.demo_now
    return datetime.now().replace(microsecond=0)


def _parse_busy_datetime(date_str: Optional[str], time_or_iso: str, fallback_date: str) -> datetime:
    cleaned = time_or_iso.strip().replace("Z", "")
    if "T" in cleaned:
        return datetime.fromisoformat(cleaned).replace(tzinfo=None, microsecond=0)
    day_part = (date_str or fallback_date).strip()
    if len(cleaned) == 5:
        cleaned = f"{cleaned}:00"
    return datetime.fromisoformat(f"{day_part}T{cleaned}")


def _active_fixed_slots(cfg: Settings, store, start: datetime, end: datetime) -> list[FixedSlot]:
    engine = RetrievalEngine(calendar_path=str(cfg.calendar_path), templates_path=str(cfg.templates_path))
    hidden = SESSION_MANAGER.get().hidden_fixed_slot_keys
    raw = engine.load_fixed_calendar(start, end) + store.busy_slots(start, end)
    if not hidden:
        return raw
    return [
        s for s in raw
        if s.event_id not in hidden and f"{s.event_id}_{s.start_time:%Y-%m-%dT%H:%M}" not in hidden
    ]


def _active_scheduled_blocks(store, start: datetime, end: datetime) -> tuple[list[ScheduledBlock], dict[str, TaskItem]]:
    session = SESSION_MANAGER.get()
    tasks = {t.task_id: t for t in store.tasks()}
    blocks = [
        b for b in store.blocks(start, end)
        if b.end_time > start
        and b.block_id not in session.completed_block_ids
        and (tasks.get(b.task_id) is None or tasks[b.task_id].status not in ("COMPLETED", "CANCELLED"))
    ]
    return blocks, tasks


def _ceil_15(dt: datetime) -> datetime:
    """Next 15-minute mark at or after dt (planning never starts in the past)."""
    base = dt.replace(second=0, microsecond=0)
    extra = (-base.minute) % 15
    if extra == 0 and (dt.second or dt.microsecond):
        extra = 15
    return base + timedelta(minutes=extra)


def _snap_15(dt: datetime) -> datetime:
    snapped_min = (dt.minute // 15) * 15
    return dt.replace(minute=snapped_min, second=0, microsecond=0)


def _find_open_slot_on_day(
    target_date: date,
    duration_minutes: int,
    fixed_slots: list[FixedSlot],
    existing_blocks: list[ScheduledBlock],
    preferred_hour: int = 8,
) -> datetime:
    """Finds the first conflict-free 15-minute interval on target_date starting from preferred_hour."""
    day_base = datetime.combine(target_date, time(0, 0))
    candidates: list[datetime] = []
    for h in range(max(6, preferred_hour), 22):
        for m in (0, 15, 30, 45):
            candidates.append(day_base.replace(hour=h, minute=m))
    for h in range(6, max(6, preferred_hour)):
        for m in (0, 15, 30, 45):
            candidates.append(day_base.replace(hour=h, minute=m))

    for cand in candidates:
        cand_end = cand + timedelta(minutes=duration_minutes)
        if cand_end > day_base.replace(hour=23, minute=30):
            continue
        conflict = False
        for f in fixed_slots:
            if f.category == "sleep":
                continue
            if f.start_time < cand_end and cand < f.end_time:
                conflict = True
                break
        if conflict:
            continue
        for b in existing_blocks:
            if b.start_time < cand_end and cand < b.end_time:
                conflict = True
                break
        if not conflict:
            return cand

    # Fallback if day is packed: return preferred_hour snapped
    return day_base.replace(hour=min(21, max(7, preferred_hour)), minute=0)


def create_ui_app(settings: Optional[Settings] = None) -> FastAPI:
    app = FastAPI(
        title="Academic Personal Productivity Assistant",
        description="Google Calendar + Linear + Notion inspired academic productivity workspace.",
        version="10.0.0",
    )
    app.state.settings = settings or Settings.from_env()
    app.include_router(api_router)
    app.mount("/static", StaticFiles(directory=UI_STATIC_DIR), name="ui_static")

    @app.middleware("http")
    async def _revalidate_static(request: Request, call_next):
        # The browser must re-check app.js / style.css on every load (cheap: ETag -> 304).
        # Without this, Chrome kept an old app.js after a merge and the new index.html broke
        # ("Current Week", empty grid, "reading 'addEventListener'" of null).
        response = await call_next(request)
        path = request.url.path
        if path.startswith("/static/") or path in ("/app.js", "/style.css"):
            response.headers["Cache-Control"] = "no-cache"
        return response

    @app.get("/", include_in_schema=False)
    def index() -> FileResponse:
        return FileResponse(
            UI_STATIC_DIR / "index.html",
            media_type="text/html; charset=utf-8",
            headers={"Cache-Control": "no-cache"},
        )

    @app.get("/style.css", include_in_schema=False)
    def root_style() -> FileResponse:
        return FileResponse(UI_STATIC_DIR / "style.css", media_type="text/css; charset=utf-8")

    @app.get("/app.js", include_in_schema=False)
    def root_js() -> FileResponse:
        return FileResponse(UI_STATIC_DIR / "app.js", media_type="text/javascript; charset=utf-8")

    @app.post("/api/schedule")
    def api_schedule(request: Request, body: SchedulePromptRequest = Body(...)) -> dict[str, Any]:
        cfg = _get_cfg(request)
        now = _resolve_ref_now(request, body.reference_now)
        text = (body.user_input or body.message or "").strip()
        session = SESSION_MANAGER.get()
        with deps.open_store(cfg) as store:
            # Strict Clarification Buffer Lifecycle (Fix 3.1): a new top-level prompt clears stale drafts
            if not body.draft_id:
                store.clear_pending("clarification")
                session.reset_clarification()
            resp: OrchestratorResponse = process_request(
                text,
                now,
                calendar_path=str(cfg.calendar_path),
                templates_path=str(cfg.templates_path),
                store=store,
                draft_id=body.draft_id,
            )
            resp = _localize_response_message(resp, body.language)
        session.last_response = resp
        return resp.model_dump(mode="json")

    @app.post("/api/clarify")
    def api_clarify(request: Request, body: ClarifyPromptRequest = Body(...)) -> dict[str, Any]:
        cfg = _get_cfg(request)
        now = _resolve_ref_now(request, body.reference_now)
        text = (body.reply or body.message or "").strip()
        session = SESSION_MANAGER.get()
        draft_id = body.draft_id or session.active_draft_id
        with deps.open_store(cfg) as store:
            resp = process_request(
                text,
                now,
                calendar_path=str(cfg.calendar_path),
                templates_path=str(cfg.templates_path),
                store=store,
                draft_id=draft_id,
            )
            if resp.status != "CLARIFICATION_NEEDED":
                store.clear_pending("clarification")
                session.reset_clarification()
            resp = _localize_response_message(resp, body.language)
        session.last_response = resp
        return resp.model_dump(mode="json")

    @app.post("/api/clarify/cancel")
    def api_clarify_cancel(request: Request) -> dict[str, Any]:
        """Clears pending clarification state when the user dismisses the clarification callout."""
        cfg = _get_cfg(request)
        session = SESSION_MANAGER.get()
        session.reset_clarification()
        with deps.open_store(cfg) as store:
            cleared = store.clear_pending("clarification")
        return {
            "cancelled": True,
            "cleared_drafts": cleared,
            "message": "Clarification cancelled",
        }

    @app.post("/api/manual")
    def api_manual(request: Request, body: dict[str, Any] = Body(...)) -> dict[str, Any]:
        cfg = _get_cfg(request)
        now = _resolve_ref_now(request, body.get("reference_now"))
        raw_tasks = body.get("tasks")
        if not raw_tasks and body.get("title"):
            raw_tasks = [body]
        task_models = [
            ManualTaskIn(
                title=str(t.get("title", "")).strip(),
                estimated_minutes=t.get("estimated_minutes"),
                deadline=datetime.fromisoformat(str(t["deadline"]).replace("Z", "")) if t.get("deadline") else None,
                importance=int(t.get("importance", 3)),
                is_splittable=bool(t.get("is_splittable", True)),
            )
            for t in (raw_tasks or [])
        ]
        req = ManualTasksRequest(tasks=task_models, reference_now=now)
        with deps.open_store(cfg) as store:
            resp = submit_manual_tasks(
                req.tasks,
                now,
                store,
                calendar_path=cfg.calendar_path,
                templates_path=cfg.templates_path,
            )
        SESSION_MANAGER.get().last_response = resp
        return resp.model_dump(mode="json")

    @app.post("/api/overload/resolve")
    def api_overload_resolve(request: Request, body: OverloadResolveRequest = Body(...)) -> dict[str, Any]:
        """
        Executes all 3 Busy Schedule (OVERLOAD) resolution strategies against ScheduleStore:
          1. partial_fit    ("Fit Available Hours"): fits/trims the new task into remaining free capacity before deadline.
          2. defer_lowest   ("Defer Lower-Priority"): drops lowest-priority unpinned task(s) so higher-priority work fits.
          3. extend_horizon ("Extend Deadline +3 Days"): extends deadline by +3 days and schedules into open slots.
        """
        cfg = _get_cfg(request)
        now = _resolve_ref_now(request, body.reference_now)
        session = SESSION_MANAGER.get()
        action = (body.action or "partial_fit").strip()
        proposal_id = body.proposal_id or session.active_proposal_id

        with deps.open_store(cfg) as store:
            # Retrieve candidate tasks from proposal payload or session state
            candidate_tasks: list[TaskItem] = []
            partial_blocks: list[ScheduledBlock] = []
            if proposal_id:
                if action in ("partial_fit", "approve", "PARTIAL"):
                    approved = approve_proposal(proposal_id, now, store)
                    if approved.committed:
                        session.active_proposal_id = None
                        session.overloaded_candidate_tasks.clear()
                        session.last_response = approved
                        return approved.model_dump(mode="json")
                payload = store.pop_pending(proposal_id, "proposal")
                if payload:
                    candidate_tasks = [TaskItem.model_validate(t) for t in payload.get("tasks", [])]
                    partial_blocks = [ScheduledBlock.model_validate(b) for b in payload.get("blocks", [])]

            if not candidate_tasks and session.overloaded_candidate_tasks:
                candidate_tasks = [t.model_copy(deep=True) for t in session.overloaded_candidate_tasks]
            if not candidate_tasks and session.last_response and session.last_response.extracted_tasks:
                candidate_tasks = [t.model_copy(deep=True) for t in session.last_response.extracted_tasks]

            session.active_proposal_id = None
            session.overloaded_candidate_tasks.clear()

            if not candidate_tasks:
                resp = OrchestratorResponse(
                    route="REJECT_INVALID_INPUT",
                    status="REJECTED",
                    message="No pending overloaded task found to resolve. Please submit your task again.",
                    error_code="ERR_PROPOSAL_NOT_FOUND",
                    committed=False,
                )
                return resp.model_dump(mode="json")

            horizon = max(
                [now + timedelta(days=PLANNING_HORIZON_DAYS + 4)]
                + [t.deadline + timedelta(days=4) for t in candidate_tasks if t.deadline is not None]
            )
            fixed_slots = _active_fixed_slots(cfg, store, now, horizon)
            existing_blocks, existing_tasks = _active_scheduled_blocks(store, now, horizon)

            # Strategy 1: Fit Available Hours (trim duration to what fits before deadline)
            if action in ("partial_fit", "approve", "PARTIAL"):
                if partial_blocks:
                    mapping = store.commit_schedule(candidate_tasks, partial_blocks, now)
                    c_tasks, c_blocks = _remap(candidate_tasks, partial_blocks, mapping)
                    resp = OrchestratorResponse(
                        route="SCHEDULE_EXECUTION",
                        status="OK",
                        committed=True,
                        message=f"Scheduled {sum(b.duration_minutes for b in c_blocks)} mins of available capacity.",
                        extracted_tasks=c_tasks,
                        schedule_result=ScheduleResult(
                            status="SUCCESS",
                            scheduled_blocks=c_blocks,
                            total_scheduled_minutes=sum(b.duration_minutes for b in c_blocks),
                            explanation="Partial fit committed.",
                        ),
                    )
                    session.last_response = resp
                    return resp.model_dump(mode="json")

                max_deadline = max((t.deadline for t in candidate_tasks if t.deadline is not None), default=now + timedelta(days=1))
                cap_info = free_capacity(fixed_slots, existing_blocks, now, max_deadline)
                avail_mins = int(cap_info.get("total_minutes", 0))
                fit_mins = (avail_mins // 15) * 15
                if fit_mins >= 15:
                    trimmed: list[TaskItem] = []
                    remaining_budget = fit_mins
                    for idx, t in enumerate(candidate_tasks, start=1):
                        if remaining_budget < 15:
                            break
                        alloc = min(t.estimated_minutes or remaining_budget, remaining_budget)
                        alloc = max(15, (alloc // 15) * 15)
                        c = t.model_copy(deep=True)
                        c.task_id = f"TSK_{idx:02d}"
                        c.estimated_minutes = alloc
                        c.is_splittable = alloc > 60
                        c.requested_start = None
                        c.priority_score = calculate_priority_score(c, now)
                        trimmed.append(c)
                        remaining_budget -= alloc

                    solved = schedule_tasks(
                        trimmed, fixed_slots, now, max_deadline + timedelta(hours=1),
                        existing_blocks=existing_blocks, allow_soft_ceiling=False,
                    )
                    if solved.scheduled_blocks:
                        mapping = store.commit_schedule(trimmed, solved.scheduled_blocks, now)
                        c_tasks, c_blocks = _remap(trimmed, solved.scheduled_blocks, mapping)
                        resp = OrchestratorResponse(
                            route="SCHEDULE_EXECUTION",
                            status="OK",
                            committed=True,
                            message=f"Fitted {sum(b.duration_minutes for b in c_blocks)} available minutes before deadline.",
                            extracted_tasks=c_tasks,
                            schedule_result=ScheduleResult(
                                status="SUCCESS",
                                scheduled_blocks=c_blocks,
                                total_scheduled_minutes=sum(b.duration_minutes for b in c_blocks),
                                explanation="Trimmed to fit available free capacity.",
                            ),
                        )
                        session.last_response = resp
                        return resp.model_dump(mode="json")

                # If 0 mins left before original deadline, fall through to extending deadline by +1 day so user gets a working schedule
                action = "extend_horizon"

            # Strategy 2: Defer Lower-Priority Tasks
            if action in ("defer_lowest", "DEFER"):
                unpinned_task_ids = [
                    b.task_id for b in existing_blocks if b.block_id not in session.pinned_block_ids
                ]
                removable_tasks = [
                    existing_tasks[tid] for tid in dict.fromkeys(unpinned_task_ids)
                    if tid in existing_tasks and existing_tasks[tid].status == "SCHEDULED"
                ]
                removable_tasks.sort(key=lambda t: (t.importance, t.priority_score))

                deferred_titles: list[str] = []
                for idx, t in enumerate(candidate_tasks, start=1):
                    t.task_id = f"TSK_{idx:02d}"
                    if (t.estimated_minutes or 0) > DAILY_CAP_HARD_MINUTES and not t.is_splittable:
                        t.is_splittable = True
                    t.priority_score = calculate_priority_score(t, now)

                # Iteratively drop lowest-priority existing task until candidate_tasks fit
                working_existing = list(existing_blocks)
                solved = schedule_tasks(
                    candidate_tasks, fixed_slots, now, horizon,
                    existing_blocks=working_existing, allow_soft_ceiling=False,
                )
                for low_t in removable_tasks:
                    if solved.status == "SUCCESS" and solved.scheduled_blocks:
                        break
                    store.close_tasks([low_t.task_id], "CANCELLED", datetime.min)
                    deferred_titles.append(low_t.title)
                    working_existing = [b for b in working_existing if b.task_id != low_t.task_id]
                    solved = schedule_tasks(
                        candidate_tasks, fixed_slots, now, horizon,
                        existing_blocks=working_existing, allow_soft_ceiling=False,
                    )

                if solved.scheduled_blocks:
                    mapping = store.commit_schedule(candidate_tasks, solved.scheduled_blocks, now)
                    c_tasks, c_blocks = _remap(candidate_tasks, solved.scheduled_blocks, mapping)
                    deferred_note = f" (deferred: {', '.join(deferred_titles)})" if deferred_titles else ""
                    resp = OrchestratorResponse(
                        route="REOPTIMIZE_SCHEDULE",
                        status="OK",
                        committed=True,
                        message=f"Scheduled {len(c_blocks)} session(s){deferred_note}.",
                        extracted_tasks=c_tasks,
                        schedule_result=ScheduleResult(
                            status="SUCCESS",
                            scheduled_blocks=c_blocks,
                            total_scheduled_minutes=sum(b.duration_minutes for b in c_blocks),
                            explanation="Deferred lower-priority tasks to fit schedule.",
                        ),
                    )
                    session.last_response = resp
                    return resp.model_dump(mode="json")

                # If single-day cap still blocks (e.g. >360m on one day), extend deadline by +3 days as fallback
                action = "extend_horizon"

            # Strategy 3: Extend Deadline (+3 Days)
            extended_tasks: list[TaskItem] = []
            for idx, t in enumerate(candidate_tasks, start=1):
                c = t.model_copy(deep=True)
                c.task_id = f"TSK_{idx:02d}"
                base_dl = c.deadline if c.deadline and c.deadline > now else (now + timedelta(days=1))
                c.deadline = base_dl + timedelta(days=3)
                c.requested_start = None
                if (c.estimated_minutes or 0) > DAILY_CAP_HARD_MINUTES:
                    c.is_splittable = True
                c.priority_score = calculate_priority_score(c, now)
                extended_tasks.append(c)

            ext_horizon = max(t.deadline for t in extended_tasks if t.deadline) + timedelta(days=1)
            ext_fixed = _active_fixed_slots(cfg, store, now, ext_horizon)
            ext_existing, _ = _active_scheduled_blocks(store, now, ext_horizon)
            solved = schedule_tasks(
                extended_tasks, ext_fixed, now, ext_horizon,
                existing_blocks=ext_existing, allow_soft_ceiling=False,
            )
            if solved.scheduled_blocks:
                mapping = store.commit_schedule(extended_tasks, solved.scheduled_blocks, now)
                c_tasks, c_blocks = _remap(extended_tasks, solved.scheduled_blocks, mapping)
                resp = OrchestratorResponse(
                    route="SCHEDULE_EXECUTION",
                    status="OK",
                    committed=True,
                    message=f"Extended deadline by +3 days and scheduled {len(c_blocks)} session(s).",
                    extracted_tasks=c_tasks,
                    schedule_result=ScheduleResult(
                        status="SUCCESS",
                        scheduled_blocks=c_blocks,
                        total_scheduled_minutes=sum(b.duration_minutes for b in c_blocks),
                        explanation="Deadline extended by +3 days.",
                    ),
                )
                session.last_response = resp
                return resp.model_dump(mode="json")

            resp = OrchestratorResponse(
                route="OVERLOAD_WARNING",
                status="REJECTED",
                committed=False,
                message="Not enough open slots even after extending the deadline. Try deleting or completing existing tasks first.",
                error_code="ERR_INSUFFICIENT_FREE_SLOTS",
            )
            return resp.model_dump(mode="json")

    @app.post("/api/block/pin")
    def api_block_pin(request: Request, body: BlockPinRequest = Body(...)) -> dict[str, Any]:
        """
        Locks a ScheduledBlock into its current time slot and automatically shifts
        other unpinned study tasks around it.
        """
        cfg = _get_cfg(request)
        now = _resolve_ref_now(request, body.reference_now)
        window_end = now + timedelta(days=PLANNING_HORIZON_DAYS)

        with deps.open_store(cfg) as store:
            all_blocks = store.blocks()
            target_blk = next((b for b in all_blocks if b.block_id == body.block_id), None)
            if target_blk is None and body.start_time and body.end_time:
                target_blk = ScheduledBlock(
                    block_id=body.block_id,
                    task_id=body.task_id or "PINNED",
                    title=body.title or "Pinned Study Block",
                    start_time=datetime.fromisoformat(body.start_time.replace("Z", "")),
                    end_time=datetime.fromisoformat(body.end_time.replace("Z", "")),
                    duration_minutes=60,
                    priority_score=50.0,
                )
            if target_blk is None:
                raise HTTPException(status_code=404, detail=f"Block '{body.block_id}' not found.")

            session = SESSION_MANAGER.get()
            session.pinned_block_ids.add(target_blk.block_id)

            pinned_slot = FixedSlot(
                event_id=f"PIN_{target_blk.block_id}",
                title=target_blk.title,
                category="personal",
                start_time=target_blk.start_time,
                end_time=target_blk.end_time,
                source_provenance="user_pinned_block",
            )
            fixed_slots = _active_fixed_slots(cfg, store, now, window_end) + [pinned_slot]

            other_blocks = [
                b for b in all_blocks
                if b.block_id != target_blk.block_id
                and b.block_id not in session.pinned_block_ids
                and b.block_id not in session.completed_block_ids
                and b.end_time > now
            ]
            other_task_ids = {b.task_id for b in other_blocks}
            open_tasks = [t for t in store.tasks() if t.task_id in other_task_ids and t.status == "SCHEDULED"]

            shifted_count = 0
            if open_tasks:
                pinned_keep = [
                    b for b in all_blocks
                    if b.block_id == target_blk.block_id or b.block_id in session.pinned_block_ids
                ]
                solved = schedule_tasks(
                    open_tasks,
                    fixed_slots,
                    now,
                    window_end,
                    existing_blocks=pinned_keep,
                    allow_soft_ceiling=False,
                )
                if solved.scheduled_blocks:
                    store.replace_blocks([b.block_id for b in other_blocks], solved.scheduled_blocks)
                    shifted_count = len(solved.scheduled_blocks)

        return {
            "pinned": True,
            "block_id": body.block_id,
            "shifted_blocks": shifted_count,
            "pinned_block_ids": sorted(SESSION_MANAGER.get().pinned_block_ids),
            "message": "Time slot pinned",
        }

    @app.post("/api/block/complete")
    def api_block_complete(request: Request, body: BlockCompleteRequest = Body(...)) -> dict[str, Any]:
        """
        Marks a study block/task as completed. Completed blocks are excluded from active
        capacity calculations in `_existing_state`, freeing their time slot immediately.
        """
        cfg = _get_cfg(request)
        now = _resolve_ref_now(request, body.reference_now)
        session = SESSION_MANAGER.get()
        session.completed_block_ids.add(body.block_id)

        with deps.open_store(cfg) as store:
            if body.task_id:
                task = store.task(body.task_id)
                if task is not None:
                    rem_blocks = [
                        b for b in store.blocks()
                        if b.task_id == body.task_id and b.block_id not in session.completed_block_ids
                    ]
                    if not rem_blocks:
                        with store.conn:
                            store.conn.execute(
                                "UPDATE tasks SET status = 'COMPLETED' WHERE task_id = ?",
                                (body.task_id,),
                            )

        return {
            "completed": True,
            "block_id": body.block_id,
            "task_id": body.task_id,
            "completed_block_ids": sorted(session.completed_block_ids),
            "reference_now": now.isoformat(),
            "message": "Task completed — capacity freed",
        }

    @app.post("/api/tasks/clear-completed")
    def api_clear_completed(request: Request) -> dict[str, Any]:
        """Removes all completed study blocks from the schedule database and session."""
        cfg = _get_cfg(request)
        session = SESSION_MANAGER.get()
        with deps.open_store(cfg) as store:
            removed = store.clear_completed_blocks(session.completed_block_ids)
        session.completed_block_ids.clear()
        return {
            "cleared": True,
            "removed_block_ids": removed,
            "message": f"Cleared {len(removed)} completed session(s)",
        }

    @app.post("/api/block/create")
    def api_block_create(request: Request, body: BlockCreateRequest = Body(...)) -> dict[str, Any]:
        """
        Directly creates a scheduled block (and task) at the dropped/clicked date and time
        (snapped to 15-minute intervals), supporting Task Pool drops, "+ Add here" / Quick-Create,
        sequential grouping (group_id, group_order), and recurring series (recurrence_rule, series_id).
        Returns an OrchestratorResponse JSON payload.
        """
        cfg = _get_cfg(request)
        now = _resolve_ref_now(request, body.reference_now)
        clean_title = (body.title or "").strip()
        if not clean_title:
            raise HTTPException(status_code=422, detail="Task title cannot be empty.")

        dur = max(15, min(720, (int(body.duration_minutes) // 15) * 15 or 15))
        target_date_str = (body.date or now.strftime("%Y-%m-%d")).strip()
        try:
            target_day = date.fromisoformat(target_date_str[:10])
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=f"Invalid date: {exc}") from exc

        session = SESSION_MANAGER.get()
        rule = (body.recurrence_rule or "NONE").strip().upper()
        has_recurrence = rule not in ("", "NONE", "DOES_NOT_REPEAT")
        series_id = body.series_id or (f"SER_{uuid.uuid4().hex[:8]}" if has_recurrence else None)
        occurrences = max(1, min(30, int(body.recurrence_count or 4))) if has_recurrence else 1

        with deps.open_store(cfg) as store:
            day_start = datetime.combine(target_day, time(0, 0))
            day_end = day_start + timedelta(days=1)
            fixed_slots = _active_fixed_slots(cfg, store, day_start, day_end)
            existing_blocks, _ = _active_scheduled_blocks(store, day_start, day_end)

            raw_start = (body.start_time or "auto").strip()
            if body.auto_slot or raw_start.lower() == "auto":
                start_dt = _find_open_slot_on_day(target_day, dur, fixed_slots, existing_blocks, preferred_hour=8)
            else:
                try:
                    parsed_start = _parse_busy_datetime(target_day.isoformat(), raw_start, target_day.isoformat())
                except ValueError as exc:
                    raise HTTPException(status_code=422, detail=f"Invalid start_time: {exc}") from exc
                start_dt = _snap_15(parsed_start)
                end_dt = start_dt + timedelta(minutes=dur)
                if not body.allow_overlap:
                    # Check fixed slots conflict; if dropped on a busy class slot, auto-shift to open slot on that day
                    hit_fixed = any(
                        f.category != "sleep" and f.start_time < end_dt and start_dt < f.end_time
                        for f in fixed_slots
                    )
                    if hit_fixed:
                        start_dt = _find_open_slot_on_day(
                            target_day, dur, fixed_slots, existing_blocks, preferred_hour=start_dt.hour
                        )

            tasks_to_commit: list[TaskItem] = []
            blocks_to_commit: list[ScheduledBlock] = []

            for occ_idx in range(occurrences):
                if occ_idx == 0:
                    occ_start = start_dt
                elif rule == "DAILY":
                    occ_start = start_dt + timedelta(days=occ_idx)
                elif rule == "WEEKLY":
                    occ_start = start_dt + timedelta(days=7 * occ_idx)
                elif rule == "BIWEEKLY":
                    occ_start = start_dt + timedelta(days=14 * occ_idx)
                elif rule == "MONTHLY":
                    occ_start = start_dt + timedelta(days=28 * occ_idx)
                else:
                    occ_start = start_dt + timedelta(days=7 * occ_idx)

                occ_end = occ_start + timedelta(minutes=dur)
                req_tid = f"TSK_{occ_idx + 1:02d}"
                task_obj = TaskItem(
                    task_id=req_tid,
                    title=clean_title,
                    deadline=occ_end + timedelta(hours=2),
                    estimated_minutes=dur,
                    importance=int(body.importance or 3),
                    priority_score=float(int(body.importance or 3) * 15),
                    is_splittable=False,
                    status="SCHEDULED",
                    requested_start=occ_start,
                    group_id=body.group_id,
                    group_order=body.group_order,
                    recurrence_rule=rule if has_recurrence else None,
                    series_id=series_id,
                )
                blk_obj = ScheduledBlock(
                    block_id=f"{req_tid}_{occ_start:%Y%m%d%H%M}",
                    task_id=req_tid,
                    title=clean_title,
                    start_time=occ_start,
                    end_time=occ_end,
                    duration_minutes=dur,
                    priority_score=task_obj.priority_score,
                    group_id=body.group_id,
                    group_order=body.group_order,
                    recurrence_rule=rule if has_recurrence else None,
                    series_id=series_id,
                )
                tasks_to_commit.append(task_obj)
                blocks_to_commit.append(blk_obj)

            mapping = store.commit_schedule(tasks_to_commit, blocks_to_commit, now)
            c_tasks, c_blocks = _remap(tasks_to_commit, blocks_to_commit, mapping)

            enriched_blocks: list[ScheduledBlock] = []
            enriched_tasks: list[TaskItem] = []
            for t, b in zip(c_tasks, c_blocks):
                session.set_metadata(
                    b.block_id,
                    t.task_id,
                    group_id=body.group_id,
                    group_order=body.group_order,
                    recurrence_rule=rule if has_recurrence else None,
                    series_id=series_id,
                )
                enriched_blocks.append(session.apply_block_metadata(b))
                enriched_tasks.append(session.apply_task_metadata(t))

            session.scheduled_blocks = [session.apply_block_metadata(b) for b in store.blocks()]
            session.active_tasks = [session.apply_task_metadata(t) for t in store.tasks()]

        resp = OrchestratorResponse(
            route="SCHEDULE_EXECUTION",
            status="OK",
            committed=True,
            message=(
                f"Scheduled '{clean_title}' on {start_dt:%Y-%m-%d} at {start_dt:%H:%M} ({dur}m)"
                + (f" · repeats {rule.lower()} ({occurrences}x)" if has_recurrence else "")
            ),
            intent="ADD_TASK",
            extracted_tasks=enriched_tasks,
            schedule_result=ScheduleResult(
                status="SUCCESS",
                scheduled_blocks=enriched_blocks,
                total_scheduled_minutes=sum(b.duration_minutes for b in enriched_blocks),
                explanation="Direct calendar block creation committed.",
            ),
        )
        session.last_response = resp
        return resp.model_dump(mode="json")

    @app.post("/api/block/delete")
    def api_block_delete(request: Request, body: BlockDeleteRequest = Body(...)) -> dict[str, Any]:
        """
        Deletes a scheduled block (or an entire linked sequence / recurring series)
        and frees its time slot immediately.
        """
        cfg = _get_cfg(request)
        session = SESSION_MANAGER.get()
        mode = (body.delete_mode or "single").strip().lower()

        with deps.open_store(cfg) as store:
            all_blocks = [session.apply_block_metadata(b) for b in store.blocks()]
            target = next((b for b in all_blocks if b.block_id == body.block_id), None)

            blocks_to_delete: list[str] = [body.block_id]
            if target is not None:
                gid = body.group_id or target.group_id
                sid = body.series_id or target.series_id
                if mode == "sequence" and gid:
                    blocks_to_delete = [b.block_id for b in all_blocks if b.group_id == gid]
                elif mode == "series_all" and sid:
                    blocks_to_delete = [b.block_id for b in all_blocks if b.series_id == sid]
                elif mode == "series_following" and sid:
                    blocks_to_delete = [
                        b.block_id for b in all_blocks
                        if b.series_id == sid and b.start_time >= target.start_time
                    ]
                elif mode == "single" and gid:
                    # Unlink only this task and re-number remaining sequence items
                    remaining = sorted(
                        [b for b in all_blocks if b.group_id == gid and b.block_id != body.block_id],
                        key=lambda x: (x.group_order or 999, x.start_time),
                    )
                    if len(remaining) <= 1:
                        for rem_b in remaining:
                            session.block_metadata.pop(rem_b.block_id, None)
                            session.task_metadata.pop(rem_b.task_id, None)
                    else:
                        for idx, rem_b in enumerate(remaining, start=1):
                            session.set_metadata(rem_b.block_id, rem_b.task_id, group_id=gid, group_order=idx)

            deleted_task_id: Optional[str] = None
            deleted_ids: list[str] = []
            for bid in dict.fromkeys(blocks_to_delete):
                tid = store.delete_block(bid)
                if tid is not None:
                    deleted_task_id = deleted_task_id or tid
                    deleted_ids.append(bid)
                session.pinned_block_ids.discard(bid)
                session.completed_block_ids.discard(bid)
                session.block_metadata.pop(bid, None)

            if deleted_task_id is None and body.task_id:
                store.close_tasks([body.task_id], "CANCELLED", datetime.min)
                deleted_task_id = body.task_id
                deleted_ids.append(body.block_id)

            session.scheduled_blocks = [session.apply_block_metadata(b) for b in store.blocks()]
            session.active_tasks = [session.apply_task_metadata(t) for t in store.tasks()]

        if deleted_task_id is None:
            raise HTTPException(status_code=404, detail=f"Block '{body.block_id}' not found.")

        return {
            "deleted": True,
            "block_id": body.block_id,
            "deleted_block_ids": deleted_ids,
            "task_id": deleted_task_id,
            "message": f"Deleted {len(deleted_ids)} task block(s)" if len(deleted_ids) > 1 else "Task deleted",
        }

    @app.delete("/api/block/{block_id}")
    def api_block_delete_rest(request: Request, block_id: str) -> dict[str, Any]:
        """REST DELETE endpoint for removing a scheduled block by ID."""
        cfg = _get_cfg(request)
        session = SESSION_MANAGER.get()
        with deps.open_store(cfg) as store:
            task_id = store.delete_block(block_id)
            session.scheduled_blocks = [session.apply_block_metadata(b) for b in store.blocks()]
            session.active_tasks = [session.apply_task_metadata(t) for t in store.tasks()]
        if task_id is None:
            raise HTTPException(status_code=404, detail=f"Block '{block_id}' not found.")
        session.pinned_block_ids.discard(block_id)
        session.completed_block_ids.discard(block_id)
        session.block_metadata.pop(block_id, None)
        return {
            "deleted": True,
            "block_id": block_id,
            "task_id": task_id,
            "message": "Task deleted",
        }

    @app.post("/api/block/update")
    def api_block_update(request: Request, body: BlockUpdateRequest = Body(...)) -> dict[str, Any]:
        """
        Updates a scheduled block's title, start time, duration, group/recurrence metadata,
        and optionally ripples subsequent linked tasks in the same sequential group or updates
        a recurring series ('this' | 'following' | 'all').
        """
        cfg = _get_cfg(request)
        now = _resolve_ref_now(request, body.reference_now)
        new_title = (body.title or "").strip()
        if not new_title:
            raise HTTPException(status_code=422, detail="Task title cannot be empty.")

        session = SESSION_MANAGER.get()
        with deps.open_store(cfg) as store:
            all_blocks = [session.apply_block_metadata(b) for b in store.blocks()]
            target_blk = next((b for b in all_blocks if b.block_id == body.block_id), None)
            if target_blk is None:
                raise HTTPException(status_code=404, detail=f"Block '{body.block_id}' not found.")

            fallback_date = body.date or target_blk.start_time.strftime("%Y-%m-%d")
            try:
                new_start = _parse_busy_datetime(fallback_date, body.start_time, fallback_date)
            except ValueError as exc:
                raise HTTPException(status_code=422, detail=f"Invalid start time: {exc}") from exc

            new_dur = int(body.duration_minutes)
            new_end = new_start + timedelta(minutes=new_dur)

            if not body.allow_overlap:
                day_start = new_start.replace(hour=0, minute=0, second=0, microsecond=0)
                day_end = new_end + timedelta(days=1)
                fixed_slots = _active_fixed_slots(cfg, store, day_start, day_end)

                for f in fixed_slots:
                    if f.category == "sleep":
                        continue
                    if f.start_time < new_end and new_start < f.end_time:
                        raise HTTPException(
                            status_code=409,
                            detail=f"Conflicts with '{f.title}' ({f.start_time:%H:%M}–{f.end_time:%H:%M}).",
                        )

                for b in all_blocks:
                    if b.block_id == body.block_id or b.block_id in session.completed_block_ids:
                        continue
                    # Allow shifting within the same sequential group when ripple_group is enabled
                    if body.ripple_group and target_blk.group_id and b.group_id == target_blk.group_id:
                        continue
                    if b.start_time < new_end and new_start < b.end_time:
                        raise HTTPException(
                            status_code=409,
                            detail=f"Conflicts with '{b.title}' ({b.start_time:%H:%M}–{b.end_time:%H:%M}).",
                        )

            delta_end = new_end - target_blk.end_time
            updated_blk = store.update_block(
                block_id=body.block_id,
                title=new_title,
                start_time=new_start,
                end_time=new_end,
                duration_minutes=new_dur,
            )

            eff_group_id = body.group_id if body.group_id is not None else target_blk.group_id
            eff_group_order = body.group_order if body.group_order is not None else target_blk.group_order
            eff_rule = body.recurrence_rule if body.recurrence_rule is not None else target_blk.recurrence_rule
            eff_series = body.series_id if body.series_id is not None else target_blk.series_id

            session.set_metadata(
                body.block_id,
                target_blk.task_id,
                group_id=eff_group_id,
                group_order=eff_group_order,
                recurrence_rule=eff_rule,
                series_id=eff_series,
            )

            rippled_ids: list[str] = []
            # Sequential Task Grouping Ripple: shift subsequent tasks in the same group_id
            if body.ripple_group and eff_group_id and delta_end.total_seconds() != 0:
                cur_order = eff_group_order or 1
                subsequent = sorted(
                    [
                        b for b in all_blocks
                        if b.group_id == eff_group_id
                        and b.block_id != body.block_id
                        and (b.group_order or 999) > cur_order
                    ],
                    key=lambda x: (x.group_order or 999, x.start_time),
                )
                prev_end = new_end
                for sub_b in subsequent:
                    shifted_start = sub_b.start_time + delta_end
                    if shifted_start < prev_end:
                        shifted_start = prev_end
                    shifted_end = shifted_start + timedelta(minutes=sub_b.duration_minutes)
                    store.update_block(
                        block_id=sub_b.block_id,
                        title=sub_b.title,
                        start_time=shifted_start,
                        end_time=shifted_end,
                        duration_minutes=sub_b.duration_minutes,
                    )
                    rippled_ids.append(sub_b.block_id)
                    prev_end = shifted_end

            # Recurring Series Scope ('this' | 'following' | 'all') and converting single task into recurring series
            scope = (body.scope or "this").strip().lower()
            requested_rule = (body.recurrence_rule or "").strip().upper()
            had_series = bool(target_blk.series_id)
            if not had_series and requested_rule not in ("", "NONE", "DOES_NOT_REPEAT"):
                # Generate new recurring occurrences (3 additional instances -> 4 total)
                eff_series = eff_series or f"SER_{uuid.uuid4().hex[:8]}"
                eff_rule = requested_rule
                session.set_metadata(
                    body.block_id,
                    target_blk.task_id,
                    group_id=eff_group_id,
                    group_order=eff_group_order,
                    recurrence_rule=eff_rule,
                    series_id=eff_series,
                )
                extra_tasks: list[TaskItem] = []
                extra_blocks: list[ScheduledBlock] = []
                for occ_idx in range(1, 4):
                    if requested_rule == "DAILY":
                        occ_start = new_start + timedelta(days=occ_idx)
                    elif requested_rule == "WEEKLY":
                        occ_start = new_start + timedelta(days=7 * occ_idx)
                    elif requested_rule == "BIWEEKLY":
                        occ_start = new_start + timedelta(days=14 * occ_idx)
                    elif requested_rule == "MONTHLY":
                        occ_start = new_start + timedelta(days=28 * occ_idx)
                    else:
                        occ_start = new_start + timedelta(days=7 * occ_idx)
                    occ_end = occ_start + timedelta(minutes=new_dur)
                    req_tid = f"TSK_REC_{occ_idx:02d}"
                    t_obj = TaskItem(
                        task_id=req_tid,
                        title=new_title,
                        deadline=occ_end + timedelta(hours=2),
                        estimated_minutes=new_dur,
                        importance=3,
                        priority_score=45.0,
                        is_splittable=False,
                        status="SCHEDULED",
                        requested_start=occ_start,
                        recurrence_rule=eff_rule,
                        series_id=eff_series,
                    )
                    b_obj = ScheduledBlock(
                        block_id=f"{req_tid}_{occ_start:%Y%m%d%H%M}",
                        task_id=req_tid,
                        title=new_title,
                        start_time=occ_start,
                        end_time=occ_end,
                        duration_minutes=new_dur,
                        priority_score=45.0,
                        recurrence_rule=eff_rule,
                        series_id=eff_series,
                    )
                    extra_tasks.append(t_obj)
                    extra_blocks.append(b_obj)
                mapping = store.commit_schedule(extra_tasks, extra_blocks, now)
                c_tasks, c_blocks = _remap(extra_tasks, extra_blocks, mapping)
                for ct, cb in zip(c_tasks, c_blocks):
                    session.set_metadata(
                        cb.block_id,
                        ct.task_id,
                        recurrence_rule=eff_rule,
                        series_id=eff_series,
                    )
                    rippled_ids.append(cb.block_id)
            elif eff_series and scope in ("following", "all"):
                if requested_rule in ("NONE", "DOES_NOT_REPEAT"):
                    # Remove subsequent/other occurrences in series if user turned off repeat
                    for ser_b in all_blocks:
                        if ser_b.block_id == body.block_id or ser_b.series_id != eff_series:
                            continue
                        if scope == "following" and ser_b.start_time < target_blk.start_time:
                            continue
                        store.delete_block(ser_b.block_id)
                        session.block_metadata.pop(ser_b.block_id, None)
                        rippled_ids.append(ser_b.block_id)
                    session.set_metadata(
                        body.block_id,
                        target_blk.task_id,
                        group_id=eff_group_id,
                        group_order=eff_group_order,
                        recurrence_rule="NONE",
                        series_id="",
                    )
                else:
                    for ser_b in all_blocks:
                        if ser_b.block_id == body.block_id or ser_b.series_id != eff_series:
                            continue
                        if scope == "following" and ser_b.start_time < target_blk.start_time:
                            continue
                        ser_day = ser_b.start_time.date()
                        ser_new_start = datetime.combine(ser_day, new_start.time())
                        ser_new_end = ser_new_start + timedelta(minutes=new_dur)
                        store.update_block(
                            block_id=ser_b.block_id,
                            title=new_title,
                            start_time=ser_new_start,
                            end_time=ser_new_end,
                            duration_minutes=new_dur,
                        )
                        session.set_metadata(
                            ser_b.block_id,
                            ser_b.task_id,
                            group_id=ser_b.group_id,
                            group_order=ser_b.group_order,
                            recurrence_rule=eff_rule,
                            series_id=eff_series,
                        )
                        rippled_ids.append(ser_b.block_id)

            session.scheduled_blocks = [session.apply_block_metadata(b) for b in store.blocks()]
            session.active_tasks = [session.apply_task_metadata(t) for t in store.tasks()]
            if updated_blk is not None:
                updated_blk = session.apply_block_metadata(updated_blk)

        return {
            "updated": True,
            "block": updated_blk.model_dump(mode="json") if updated_blk else None,
            "rippled_block_ids": rippled_ids,
            "recurrence_rule": eff_rule or "NONE",
            "series_id": eff_series or None,
            "reference_now": now.isoformat(),
            "message": (
                f"Task updated (+{len(rippled_ids)} linked session(s) shifted)"
                if rippled_ids
                else "Task updated"
            ),
        }

    @app.post("/api/block/group")
    def api_block_group(request: Request, body: BlockGroupRequest = Body(...)) -> dict[str, Any]:
        """
        Links two or more blocks into a sequential task chain (shared group_id, 1-based group_order)
        or unlinks blocks from their group.
        """
        cfg = _get_cfg(request)
        session = SESSION_MANAGER.get()
        action = (body.action or "link").strip().lower()

        with deps.open_store(cfg) as store:
            all_blocks = [session.apply_block_metadata(b) for b in store.blocks()]
            by_id = {b.block_id: b for b in all_blocks}

            if action == "unlink":
                for bid in body.block_ids:
                    blk = by_id.get(bid)
                    session.block_metadata.pop(bid, None)
                    if blk:
                        session.task_metadata.pop(blk.task_id, None)
                session.scheduled_blocks = [session.apply_block_metadata(b) for b in store.blocks()]
                return {
                    "grouped": False,
                    "unlinked_block_ids": body.block_ids,
                    "message": "Unlinked task from sequence",
                }

            selected = [by_id[bid] for bid in body.block_ids if bid in by_id]
            if len(selected) < 2:
                raise HTTPException(status_code=422, detail="Select at least 2 tasks to link into a sequence.")

            # If one of the blocks already has a group_id, extend that group
            existing_gid = body.group_id or next((b.group_id for b in selected if b.group_id), None)
            gid = existing_gid or f"GRP_{uuid.uuid4().hex[:6].upper()}"

            chain_members = [b for b in all_blocks if b.group_id == gid or b.block_id in body.block_ids]
            chain_members.sort(key=lambda x: (x.start_time, x.block_id))

            for idx, blk in enumerate(chain_members, start=1):
                session.set_metadata(
                    blk.block_id,
                    blk.task_id,
                    group_id=gid,
                    group_order=idx,
                    recurrence_rule=blk.recurrence_rule,
                    series_id=blk.series_id,
                )

            session.scheduled_blocks = [session.apply_block_metadata(b) for b in store.blocks()]
            session.active_tasks = [session.apply_task_metadata(t) for t in store.tasks()]

        return {
            "grouped": True,
            "group_id": gid,
            "block_ids": [b.block_id for b in chain_members],
            "message": f"Linked {len(chain_members)} tasks into sequence {gid}",
        }

    @app.get("/api/schedule/month")
    def api_schedule_month(
        request: Request,
        year: Optional[int] = Query(default=None),
        month: Optional[int] = Query(default=None),
        reference_now: Optional[str] = Query(default=None),
    ) -> dict[str, Any]:
        """Returns a 6-week (42-day) monthly calendar matrix (Mon-Sun) of fixed slots, busy slots, and blocks."""
        cfg = _get_cfg(request)
        now = _resolve_ref_now(request, reference_now)
        y = int(year or now.year)
        m = max(1, min(12, int(month or now.month)))

        first_of_month = date(y, m, 1)
        grid_monday = first_of_month - timedelta(days=first_of_month.weekday())
        start = datetime.combine(grid_monday, time.min)
        end = start + timedelta(days=42)

        fixed = _active_fixed_slots(cfg, store=deps.open_store(cfg), start=start, end=end) if False else []
        with deps.open_store(cfg) as store:
            fixed = _active_fixed_slots(cfg, store, start, end)
            busy = [
                s for s in store.busy_slots(start, end)
                if s.event_id not in SESSION_MANAGER.get().hidden_fixed_slot_keys
            ]
            session = SESSION_MANAGER.get()
            blocks = [session.apply_block_metadata(b) for b in store.blocks(start, end)]
            tasks = [session.apply_task_metadata(t) for t in store.tasks()]

        return {
            "year": y,
            "month": m,
            "grid_start": grid_monday.isoformat(),
            "grid_end": (end.date() - timedelta(days=1)).isoformat(),
            "reference_now": now.isoformat(),
            "fixed_slots": [s.model_dump(mode="json") for s in fixed],
            "busy_slots": [s.model_dump(mode="json") for s in busy],
            "blocks": [b.model_dump(mode="json") for b in blocks],
            "tasks": [t.model_dump(mode="json") for t in tasks],
        }

    @app.get("/api/schedule/compare-greedy")
    def api_compare_greedy(
        request: Request,
        week_start: Optional[str] = Query(default=None),
        reference_now: Optional[str] = Query(default=None),
    ) -> dict[str, Any]:
        """
        Computes a real side-by-side comparison between:
          1. Our Anti-Greedy Solver (actual scheduled blocks with multi-day chunk spacing,
             temporal deferral P(t) < X & deadline > Y days, 15m recovery breaks, and 6.0h hard cap)
          2. A Naive Earliest-Fit Greedy Scheduler (packs tasks back-to-back into the earliest
             available open intervals without daily chunk pacing or recovery breaks).
        """
        import math

        cfg = _get_cfg(request)
        now = _resolve_ref_now(request, reference_now)
        if week_start:
            try:
                raw_day = date.fromisoformat(week_start[:10])
                monday = raw_day - timedelta(days=raw_day.weekday())
            except ValueError:
                monday = now.date() - timedelta(days=now.date().weekday())
        else:
            monday = now.date() - timedelta(days=now.date().weekday())

        start_dt = datetime.combine(monday, time(0, 0))
        end_dt = start_dt + timedelta(days=7)

        session = SESSION_MANAGER.get()
        with deps.open_store(cfg) as store:
            fixed = _active_fixed_slots(cfg, store, start_dt, end_dt)
            anti_blocks = [
                session.apply_block_metadata(b)
                for b in store.blocks(start_dt, end_dt)
                if b.block_id not in session.completed_block_ids
            ]
            task_map = {t.task_id: session.apply_task_metadata(t) for t in store.tasks()}

        if anti_blocks:
            earliest_blk_day = min(b.start_time.date() for b in anti_blocks)
            pack_anchor = datetime.combine(earliest_blk_day, time(7, 0))
            # The greedy ghost never starts in the past (it put a block at 07:00 on a day already at 12:26).
            pack_anchor = max(pack_anchor, _ceil_15(now))
        else:
            pack_anchor = max(
                start_dt.replace(hour=7, minute=0),
                _snap_15(now) if start_dt <= now < end_dt else start_dt.replace(hour=7, minute=0),
            )

        # Group actual blocks by task_id so we pack the exact same workload greedily
        workload_by_task: dict[str, int] = {}
        first_block_by_task: dict[str, ScheduledBlock] = {}
        for b in sorted(anti_blocks, key=lambda x: x.start_time):
            workload_by_task[b.task_id] = workload_by_task.get(b.task_id, 0) + b.duration_minutes
            if b.task_id not in first_block_by_task:
                first_block_by_task[b.task_id] = b

        tasks_for_greedy: list[TaskItem] = []
        for tid, mins in workload_by_task.items():
            base_t = task_map.get(tid)
            sample_b = first_block_by_task[tid]
            clean_title = sample_b.title.split(" (Part ")[0].split(" (Phần ")[0].strip()
            if base_t is not None:
                t_copy = base_t.model_copy(
                    update={
                        "title": clean_title or base_t.title,
                        "estimated_minutes": mins,
                    }
                )
            else:
                t_copy = TaskItem(
                    task_id=tid,
                    title=clean_title or sample_b.title,
                    estimated_minutes=mins,
                    deadline=end_dt - timedelta(hours=1),
                    importance=3,
                    priority_score=sample_b.priority_score or 50.0,
                )
            tasks_for_greedy.append(t_copy)

        # Sort tasks via DAGResolver + PriorityScorer (same priority order, but packed greedily!)
        try:
            ordered = DAGResolver().resolve_order(tasks_for_greedy)
        except Exception:
            ordered = tasks_for_greedy
        scorer = PriorityScorer(reference_time=pack_anchor)
        for t in ordered:
            if not t.priority_score:
                t.priority_score = scorer.compute_score(t, pack_anchor)

        # Naive Earliest-Fit Greedy Packer: no anti-greedy multi-day spacing, no 15m recovery breaks,
        # packs each task sequentially into the earliest open intervals >= 30m (up to 10h/day cramming).
        free_Pool = list(get_free_intervals(pack_anchor, end_dt, fixed))
        greedy_blocks: list[dict[str, Any]] = []
        greedy_daily_mins: dict[date, int] = {}
        prereq_finish: dict[str, datetime] = {}

        # Preserve DAG order while preferring higher priority among ready tasks
        remaining_tasks = list(ordered)
        scheduled_set: set[str] = set()
        while remaining_tasks:
            ready = [
                t for t in remaining_tasks
                if all(d in scheduled_set or d not in workload_by_task for d in (t.dependencies or []))
            ]
            if not ready:
                ready = [remaining_tasks[0]]
            ready.sort(key=lambda t: -(t.priority_score or 0.0))
            curr = ready[0]
            remaining_tasks.remove(curr)

            need = int(curr.estimated_minutes or 60)
            earliest = pack_anchor
            for dep_id in (curr.dependencies or []):
                if dep_id in prereq_finish and prereq_finish[dep_id] > earliest:
                    earliest = prereq_finish[dep_id]

            idx = 0
            part_num = 1
            last_end = earliest
            while need > 0 and idx < len(free_Pool):
                iv_start, iv_end = free_Pool[idx]
                eff_start = max(iv_start, earliest)
                eff_start = _snap_15(eff_start)
                avail = int((iv_end - eff_start).total_seconds() // 60)
                day_used = greedy_daily_mins.get(eff_start.date(), 0)
                day_room = max(0, 600 - day_used)  # Naive greedy crams up to 10h/day until exhausted
                take = min(need, avail, day_room)
                # Snap to 15m
                take = (take // 15) * 15
                if take < 15 or eff_start >= iv_end:
                    idx += 1
                    continue

                blk_end = eff_start + timedelta(minutes=take)
                greedy_blocks.append(
                    {
                        "block_id": f"GREEDY_{curr.task_id}_{part_num:02d}",
                        "task_id": curr.task_id,
                        "title": f"[Greedy] {curr.title}",
                        "raw_title": curr.title,
                        "start_time": eff_start.isoformat(),
                        "end_time": blk_end.isoformat(),
                        "duration_minutes": take,
                        "priority_score": round(float(curr.priority_score or 50.0), 1),
                    }
                )
                greedy_daily_mins[eff_start.date()] = day_used + take
                need -= take
                part_num += 1
                last_end = blk_end

                # Update free_Pool interval without any 15-minute recovery buffer (0m break)
                new_ivs: list[tuple[datetime, datetime]] = []
                if eff_start > iv_start:
                    new_ivs.append((iv_start, eff_start))
                if blk_end < iv_end:
                    new_ivs.append((blk_end, iv_end))
                free_Pool = free_Pool[:idx] + new_ivs + free_Pool[idx + 1 :]
                if eff_start == iv_start and blk_end < iv_end:
                    # stay on current index (the remainder)
                    pass
                else:
                    idx = 0

            prereq_finish[curr.task_id] = last_end
            scheduled_set.add(curr.task_id)

        day_labels = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
        daily_comparison: list[dict[str, Any]] = []
        greedy_hrs_list: list[float] = []
        anti_hrs_list: list[float] = []

        for offset in range(7):
            d = monday + timedelta(days=offset)
            fixed_m = sum(
                int((min(f.end_time, datetime.combine(d + timedelta(days=1), time(0, 0))) - max(f.start_time, datetime.combine(d, time(0, 0)))).total_seconds() // 60)
                for f in fixed
                if f.category not in ("sleep", "meal") and f.start_time.date() == d
            )
            anti_m = sum(b.duration_minutes for b in anti_blocks if b.start_time.date() == d)
            greedy_m = sum(int(gb["duration_minutes"]) for gb in greedy_blocks if gb["start_time"][:10] == d.isoformat())

            g_h = round(greedy_m / 60.0, 2)
            a_h = round(anti_m / 60.0, 2)
            f_h = round(max(0, fixed_m) / 60.0, 2)
            greedy_hrs_list.append(g_h)
            anti_hrs_list.append(a_h)
            daily_comparison.append(
                {
                    "day": day_labels[offset],
                    "date": d.isoformat(),
                    "fixed_hours": f_h,
                    "greedy_study_hours": g_h,
                    "anti_greedy_study_hours": a_h,
                    "greedy_total_hours": round(f_h + g_h, 2),
                    "anti_greedy_total_hours": round(f_h + a_h, 2),
                    "daily_cap_hours": round(DAILY_CAP_HARD_MINUTES / 60.0, 1),
                }
            )

        def _std(vals: list[float]) -> float:
            if not vals:
                return 0.0
            mean = sum(vals) / len(vals)
            return math.sqrt(sum((v - mean) ** 2 for v in vals) / len(vals))

        std_g = _std(greedy_hrs_list)
        std_a = _std(anti_hrs_list)
        var_reduction = round(((std_g - std_a) / std_g) * 100.0, 1) if std_g > 0.05 else 0.0

        peak_g = max(greedy_hrs_list) if greedy_hrs_list else 0.0
        peak_a = max(anti_hrs_list) if anti_hrs_list else 0.0
        burnout_g = sum(1 for h in greedy_hrs_list if h > 4.5)
        burnout_a = sum(1 for h in anti_hrs_list if h > 4.5)
        active_days_g = sum(1 for h in greedy_hrs_list if h > 0)
        active_days_a = sum(1 for h in anti_hrs_list if h > 0)

        priority_queue: list[dict[str, Any]] = []
        for t in sorted(ordered, key=lambda x: -(x.priority_score or 0.0)):
            imp_val = int(t.importance or 3)
            mins_val = int(t.estimated_minutes or 60)
            i_term = round((imp_val / 5.0) * 100.0, 1)
            e_term = round(min(100.0, (max(mins_val, 0) / 240.0) * 100.0), 1)
            if t.deadline is not None:
                h_rem = max(1.0, (t.deadline - pack_anchor).total_seconds() / 3600.0)
                days_rem = (t.deadline.date() - pack_anchor.date()).days
            else:
                h_rem = 168.0
                days_rem = 7
            u_term = round(100.0 * (24.0 / (h_rem + 23.0)), 1)
            p_score = round(0.35 * i_term + 0.15 * e_term + 0.50 * u_term, 1)
            sessions_cnt = sum(1 for b in anti_blocks if b.task_id == t.task_id)
            priority_queue.append(
                {
                    "task_id": t.task_id,
                    "title": t.title,
                    "importance": imp_val,
                    "estimated_minutes": mins_val,
                    "sessions_count": sessions_cnt,
                    "deadline": t.deadline.isoformat() if t.deadline else None,
                    "dependencies": list(t.dependencies or []),
                    "importance_term": i_term,
                    "effort_term": e_term,
                    "urgency_term": u_term,
                    "priority_score": p_score,
                    "anti_greedy_paced": bool(
                        p_score < ANTI_GREEDY_X_PRIORITY_THRESHOLD and days_rem > ANTI_GREEDY_Y_DAYS_THRESHOLD
                    )
                    or sessions_cnt > 1,
                }
            )

        return {
            "week_start": monday.isoformat(),
            "has_tasks": len(anti_blocks) > 0,
            "algorithm_params": {
                "priority_threshold_x": ANTI_GREEDY_X_PRIORITY_THRESHOLD,
                "days_horizon_y": ANTI_GREEDY_Y_DAYS_THRESHOLD,
                "daily_task_limit_z": ANTI_GREEDY_Z_DAILY_TASK_LIMIT,
                "break_buffer_minutes": BREAK_DURATION_MINUTES,
                "daily_hard_cap_hours": round(DAILY_CAP_HARD_MINUTES / 60.0, 1),
            },
            "priority_queue": priority_queue,
            "greedy_blocks": greedy_blocks,
            "anti_greedy_blocks": [b.model_dump(mode="json") for b in anti_blocks],
            "daily_comparison": daily_comparison,
            "metrics": {
                "peak_daily_greedy_hours": round(peak_g, 2),
                "peak_daily_anti_greedy_hours": round(peak_a, 2),
                "std_dev_greedy": round(std_g, 2),
                "std_dev_anti_greedy": round(std_a, 2),
                "variance_reduction_pct": max(0.0, var_reduction),
                "burnout_days_greedy": burnout_g,
                "burnout_days_anti_greedy": burnout_a,
                "active_days_greedy": active_days_g,
                "active_days_anti_greedy": active_days_a,
                "recovery_breaks_minutes": len(anti_blocks) * BREAK_DURATION_MINUTES,
            },
        }

    @app.post("/api/schedule/seed-anti-greedy-demo")
    def api_seed_anti_greedy_demo(
        request: Request,
        body: dict[str, Any] = Body(default_factory=dict),
    ) -> dict[str, Any]:
        """
        Seeds a realistic 4-course university exam week into the target week using the real
        Anti-Greedy + DAG ScheduleSolver so live demos immediately showcase multi-day spacing
        versus Naive Earliest-Fit Greedy cramming.
        """
        cfg = _get_cfg(request)
        raw_week = (body.get("week_start") or "").strip()
        now = _resolve_ref_now(request, body.get("reference_now"))
        if raw_week:
            try:
                d0 = date.fromisoformat(raw_week[:10])
                monday = d0 - timedelta(days=d0.weekday())
            except ValueError:
                monday = now.date() - timedelta(days=now.date().weekday())
        else:
            monday = now.date() - timedelta(days=now.date().weekday())

        # Plan across the full viewed week starting Monday 08:00 so all 7 columns (Mon-Sun) showcase spacing,
        # but never before "now" (seeding the current week at 10:00 put sessions in the morning already gone).
        anchor = max(datetime.combine(monday, time(8, 0)), _ceil_15(now))
        window_end = anchor + timedelta(days=7)

        demo_specs = [
            ("DEMO_T1", "Calculus II Midterm Prep", 240, 2, datetime.combine(monday + timedelta(days=6), time(21, 0)), []),
            ("DEMO_T2", "DSA Graph & Heap Practice", 240, 2, datetime.combine(monday + timedelta(days=6), time(22, 0)), []),
            ("DEMO_T3", "Computer Networks Lab Report", 180, 2, datetime.combine(monday + timedelta(days=6), time(22, 30)), ["DEMO_T2"]),
            ("DEMO_T4", "Software Architecture Review", 180, 2, datetime.combine(monday + timedelta(days=6), time(23, 0)), []),
        ]

        demo_tasks: list[TaskItem] = []
        scorer = PriorityScorer(reference_time=anchor)
        for tid, title, mins, imp, dl, deps_list in demo_specs:
            t = TaskItem(
                task_id=tid,
                title=title,
                estimated_minutes=mins,
                importance=imp,
                deadline=dl,
                dependencies=deps_list,
                is_splittable=True,
                splittable=True,
                duration_provenance="user_explicit",
            )
            t.priority_score = scorer.compute_score(t, anchor)
            demo_tasks.append(t)

        session = SESSION_MANAGER.get()
        with deps.open_store(cfg) as store:
            fixed = _active_fixed_slots(cfg, store, anchor, window_end)
            existing_blocks, _ = _active_scheduled_blocks(store, anchor, window_end)
            solved = schedule_tasks(
                demo_tasks,
                fixed,
                anchor,
                window_end,
                existing_blocks=existing_blocks,
                allow_soft_ceiling=False,
            )
            mapping = store.commit_schedule(demo_tasks, solved.scheduled_blocks, anchor)
            c_tasks, c_blocks = _remap(demo_tasks, solved.scheduled_blocks, mapping)
            session.scheduled_blocks = [session.apply_block_metadata(b) for b in store.blocks()]
            session.active_tasks = [session.apply_task_metadata(t) for t in store.tasks()]

        return {
            "seeded": True,
            "week_start": monday.isoformat(),
            "tasks_count": len(c_tasks),
            "blocks_count": len(c_blocks),
            "total_minutes": sum(b.duration_minutes for b in c_blocks),
            "message": f"Loaded 4 exam-week courses ({len(c_blocks)} spaced Anti-Greedy sessions)",
        }

    @app.get("/api/notes")
    def api_get_notes() -> dict[str, Any]:
        """Returns synced Notion-style rich note pages from SessionState."""
        session = SESSION_MANAGER.get()
        return {"notes": session.notes}

    @app.post("/api/notes")
    def api_save_notes(body: NotesSyncRequest = Body(...)) -> dict[str, Any]:
        """Persists Notion-style rich note pages in SessionState."""
        session = SESSION_MANAGER.get()
        session.notes = list(body.notes or [])
        return {"saved": True, "count": len(session.notes), "notes": session.notes}

    @app.post("/api/fixed-slot/toggle")
    def api_fixed_slot_toggle(request: Request, body: FixedSlotToggleRequest = Body(...)) -> dict[str, Any]:
        """Temporarily hides/removes a default FixedSlot (meal/class) or user busy slot for the week."""
        cfg = _get_cfg(request)
        session = SESSION_MANAGER.get()
        start_prefix = body.start_time.strip().replace("Z", "")[:16]
        event_id = (body.event_id or "").strip()
        slot_key = f"{event_id}_{start_prefix}" if event_id else start_prefix
        session.hidden_fixed_slot_keys.add(slot_key)

        if event_id.startswith("BUSY_"):
            with deps.open_store(cfg) as store:
                with store.conn:
                    store.conn.execute("DELETE FROM busy_slots WHERE busy_id = ?", (event_id,))

        return {
            "hidden": True,
            "slot_key": slot_key,
            "hidden_fixed_slot_keys": sorted(session.hidden_fixed_slot_keys),
            "message": f"Removed '{body.title or 'routine slot'}' for this week",
        }

    @app.post("/api/fixed-slot/restore")
    def api_fixed_slot_restore() -> dict[str, Any]:
        """Restores all hidden default routine/class slots."""
        session = SESSION_MANAGER.get()
        count = len(session.hidden_fixed_slot_keys)
        session.hidden_fixed_slot_keys.clear()
        return {
            "restored": True,
            "restored_count": count,
            "message": "Restored default routine & class slots",
        }

    @app.post("/api/disrupt")
    @app.post("/api/busy")
    @app.post("/api/fixed/create")
    def api_disrupt(request: Request, body: DisruptBusyRequest = Body(...)) -> dict[str, Any]:
        """
        Blocks off a busy commitment interval (title, date, start/end time or duration) and automatically
        shifts overlapping unpinned study blocks to open slots.
        """
        cfg = _get_cfg(request)
        now = _resolve_ref_now(request, body.reference_now)
        window_end = now + timedelta(days=PLANNING_HORIZON_DAYS)
        fallback_date = now.strftime("%Y-%m-%d")
        target_date = body.date or body.day or fallback_date

        try:
            busy_start = _parse_busy_datetime(target_date, body.start_time, fallback_date)
            if body.end_time and body.end_time.strip():
                busy_end = _parse_busy_datetime(target_date, body.end_time, fallback_date)
            else:
                dur = max(15, min(720, int(body.duration_minutes or 60)))
                busy_end = busy_start + timedelta(minutes=dur)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=f"Invalid busy time format: {exc}") from exc

        if busy_end <= busy_start:
            raise HTTPException(status_code=422, detail="End time must be after start time.")

        note = (body.label or body.title or "Busy Time").strip() or "Busy Time"

        with deps.open_store(cfg) as store:
            busy_slot = store.add_busy_slot(busy_start, busy_end, note)
            fixed = _active_fixed_slots(cfg, store, now, window_end)
            existing_blocks, existing_tasks = _active_scheduled_blocks(store, now, window_end)
            plan = block_out(busy_start, busy_end, fixed, existing_blocks, existing_tasks, now, window_end)
            if plan.ok and (plan.removed_block_ids or plan.new_blocks):
                store.replace_blocks(plan.removed_block_ids, plan.new_blocks)
            session = SESSION_MANAGER.get()
            session.scheduled_blocks = [session.apply_block_metadata(b) for b in store.blocks()]
            session.active_tasks = [session.apply_task_metadata(t) for t in store.tasks()]

        return {
            "blocked": True,
            "busy_slot": busy_slot.model_dump(mode="json"),
            "moved_task_ids": list(plan.moved_task_ids),
            "message": f"Blocked '{note}' ({busy_start:%H:%M}–{busy_end:%H:%M})",
        }

    @app.post("/api/schedule/restore")
    def api_schedule_restore(request: Request, body: ScheduleRestoreSnapshotRequest = Body(...)) -> dict[str, Any]:
        """
        Restores a complete schedule snapshot (tasks, scheduled_blocks, busy_slots, and session metadata)
        for Global Undo (Ctrl+Z) and Redo (Ctrl+Y).
        """
        cfg = _get_cfg(request)
        now = _resolve_ref_now(request, body.reference_now)
        session = SESSION_MANAGER.get()

        with deps.open_store(cfg) as store:
            with store.conn:
                store.conn.execute("DELETE FROM scheduled_blocks")
                store.conn.execute("DELETE FROM tasks")
                store.conn.execute("DELETE FROM busy_slots")

                session.block_metadata.clear()
                session.task_metadata.clear()

                seen_tasks: set[str] = set()
                for idx, b in enumerate(body.blocks or [], start=1):
                    bid = str(b.get("block_id") or f"BLK_RESTORE_{idx:03d}")
                    tid = str(b.get("task_id") or f"T{idx:04d}")
                    title = str(b.get("title") or "Study Session")
                    st_str = str(b.get("start_time") or now.isoformat()).replace("Z", "")
                    et_str = str(b.get("end_time") or (now + timedelta(hours=1)).isoformat()).replace("Z", "")
                    dur = int(b.get("duration_minutes") or 60)
                    prio = float(b.get("priority_score") or 45.0)
                    imp = int((b.get("task") or {}).get("importance") or b.get("importance") or 3)
                    dl_str = str((b.get("task") or {}).get("deadline") or et_str).replace("Z", "")

                    if tid not in seen_tasks:
                        seen_tasks.add(tid)
                        store.conn.execute(
                            "INSERT OR REPLACE INTO tasks VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
                            (
                                tid,
                                title,
                                dur,
                                dl_str,
                                imp,
                                prio,
                                "[]",
                                1,
                                "COMPLETED" if bid in (body.completed_block_ids or []) else "SCHEDULED",
                                None,
                                "user_explicit",
                                now.isoformat(),
                            ),
                        )

                    store.conn.execute(
                        "INSERT OR REPLACE INTO scheduled_blocks VALUES (?,?,?,?,?,?,?)",
                        (bid, tid, title, st_str, et_str, dur, prio),
                    )

                    gid = b.get("group_id")
                    gord = b.get("group_order")
                    rrule = b.get("recurrence_rule")
                    sid = b.get("series_id")
                    etype = b.get("entry_type")
                    if gid or rrule or sid or etype:
                        session.set_metadata(
                            bid,
                            tid,
                            group_id=gid,
                            group_order=gord,
                            recurrence_rule=rrule,
                            series_id=sid,
                            entry_type=etype,
                        )

                for b_idx, bs in enumerate(body.busy_slots or [], start=1):
                    busy_id = str(bs.get("event_id") or f"BUSY_RESTORE_{b_idx:03d}")
                    st_str = str(bs.get("start_time") or "").replace("Z", "")
                    et_str = str(bs.get("end_time") or "").replace("Z", "")
                    note = str(bs.get("title") or "Busy Time")
                    if st_str and et_str:
                        store.conn.execute(
                            "INSERT OR REPLACE INTO busy_slots VALUES (?,?,?,?)",
                            (busy_id, st_str, et_str, note),
                        )

            session.pinned_block_ids = set(body.pinned_block_ids or [])
            session.completed_block_ids = set(body.completed_block_ids or [])
            session.hidden_fixed_slot_keys = set(body.hidden_fixed_slot_keys or [])
            session.scheduled_blocks = [session.apply_block_metadata(blk) for blk in store.blocks()]
            session.active_tasks = [session.apply_task_metadata(tsk) for tsk in store.tasks()]

        return {
            "restored": True,
            "blocks_count": len(body.blocks or []),
            "busy_count": len(body.busy_slots or []),
            "message": "Schedule state restored",
        }

    @app.exception_handler(Exception)
    async def _unexpected_error(_request: Request, exc: Exception) -> JSONResponse:
        logger.exception("Unhandled UI API error", exc_info=exc)
        return JSONResponse(
            status_code=500,
            content={"detail": f"Unexpected server error ({type(exc).__name__})."},
        )

    return app


app = create_ui_app()

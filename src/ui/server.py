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
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any, Optional

from fastapi import Body, FastAPI, HTTPException, Request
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
from src.capabilities.scheduler import DAILY_CAP_HARD_MINUTES, calculate_priority_score, schedule_tasks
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


class ClarifyPromptRequest(BaseModel):
    reply: Optional[str] = None
    message: Optional[str] = None
    draft_id: Optional[str] = None
    reference_now: Optional[str] = None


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
    reference_now: Optional[str] = None


class BlockUpdateRequest(BaseModel):
    block_id: str
    task_id: Optional[str] = None
    title: str
    date: Optional[str] = None
    start_time: str
    duration_minutes: int = Field(default=60, ge=15, le=720)
    reference_now: Optional[str] = None


class FixedSlotToggleRequest(BaseModel):
    event_id: Optional[str] = None
    start_time: str
    title: Optional[str] = None


class DisruptBusyRequest(BaseModel):
    title: str = Field(default="Busy Commitment")
    date: Optional[str] = None
    start_time: str
    end_time: str
    reference_now: Optional[str] = None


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


def create_ui_app(settings: Optional[Settings] = None) -> FastAPI:
    app = FastAPI(
        title="Smart Study Planner",
        description="Clean Notion-style personal study and productivity planner.",
        version="6.0.0",
    )
    app.state.settings = settings or Settings.from_env()
    app.include_router(api_router)
    app.mount("/static", StaticFiles(directory=UI_STATIC_DIR), name="ui_static")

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

    @app.post("/api/block/delete")
    def api_block_delete(request: Request, body: BlockDeleteRequest = Body(...)) -> dict[str, Any]:
        """Deletes a scheduled block and frees its time slot immediately."""
        cfg = _get_cfg(request)
        session = SESSION_MANAGER.get()
        with deps.open_store(cfg) as store:
            task_id = store.delete_block(body.block_id)
            if task_id is None and body.task_id:
                store.close_tasks([body.task_id], "CANCELLED", datetime.min)
                task_id = body.task_id
        if task_id is None:
            raise HTTPException(status_code=404, detail=f"Block '{body.block_id}' not found.")
        session.pinned_block_ids.discard(body.block_id)
        session.completed_block_ids.discard(body.block_id)
        return {
            "deleted": True,
            "block_id": body.block_id,
            "task_id": task_id,
            "message": "Task deleted",
        }

    @app.delete("/api/block/{block_id}")
    def api_block_delete_rest(request: Request, block_id: str) -> dict[str, Any]:
        """REST DELETE endpoint for removing a scheduled block by ID."""
        cfg = _get_cfg(request)
        session = SESSION_MANAGER.get()
        with deps.open_store(cfg) as store:
            task_id = store.delete_block(block_id)
        if task_id is None:
            raise HTTPException(status_code=404, detail=f"Block '{block_id}' not found.")
        session.pinned_block_ids.discard(block_id)
        session.completed_block_ids.discard(block_id)
        return {
            "deleted": True,
            "block_id": block_id,
            "task_id": task_id,
            "message": "Task deleted",
        }

    @app.post("/api/block/update")
    def api_block_update(request: Request, body: BlockUpdateRequest = Body(...)) -> dict[str, Any]:
        """Updates a scheduled block's title, start time, and duration after checking for conflicts."""
        cfg = _get_cfg(request)
        now = _resolve_ref_now(request, body.reference_now)
        new_title = (body.title or "").strip()
        if not new_title:
            raise HTTPException(status_code=422, detail="Task title cannot be empty.")

        with deps.open_store(cfg) as store:
            all_blocks = store.blocks()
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

            day_start = new_start.replace(hour=0, minute=0, second=0, microsecond=0)
            day_end = new_end + timedelta(days=1)
            fixed_slots = _active_fixed_slots(cfg, store, day_start, day_end)

            for f in fixed_slots:
                if f.start_time < new_end and new_start < f.end_time:
                    raise HTTPException(
                        status_code=409,
                        detail=f"Conflicts with '{f.title}' ({f.start_time:%H:%M}–{f.end_time:%H:%M}).",
                    )

            session = SESSION_MANAGER.get()
            for b in all_blocks:
                if b.block_id == body.block_id or b.block_id in session.completed_block_ids:
                    continue
                if b.start_time < new_end and new_start < b.end_time:
                    raise HTTPException(
                        status_code=409,
                        detail=f"Conflicts with '{b.title}' ({b.start_time:%H:%M}–{b.end_time:%H:%M}).",
                    )

            updated_blk = store.update_block(
                block_id=body.block_id,
                title=new_title,
                start_time=new_start,
                end_time=new_end,
                duration_minutes=new_dur,
            )

        return {
            "updated": True,
            "block": updated_blk.model_dump(mode="json") if updated_blk else None,
            "reference_now": now.isoformat(),
            "message": "Task updated",
        }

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
    def api_disrupt(request: Request, body: DisruptBusyRequest = Body(...)) -> dict[str, Any]:
        """
        Blocks off a busy commitment interval (title, date, start/end time) and automatically
        shifts overlapping unpinned study blocks to open slots.
        """
        cfg = _get_cfg(request)
        now = _resolve_ref_now(request, body.reference_now)
        window_end = now + timedelta(days=PLANNING_HORIZON_DAYS)
        fallback_date = now.strftime("%Y-%m-%d")

        try:
            busy_start = _parse_busy_datetime(body.date, body.start_time, fallback_date)
            busy_end = _parse_busy_datetime(body.date, body.end_time, fallback_date)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=f"Invalid busy time format: {exc}") from exc

        if busy_end <= busy_start:
            raise HTTPException(status_code=422, detail="End time must be after start time.")

        note = (body.title or "Busy Commitment").strip() or "Busy Commitment"

        with deps.open_store(cfg) as store:
            busy_slot = store.add_busy_slot(busy_start, busy_end, note)
            fixed = _active_fixed_slots(cfg, store, now, window_end)
            existing_blocks, existing_tasks = _active_scheduled_blocks(store, now, window_end)
            plan = block_out(busy_start, busy_end, fixed, existing_blocks, existing_tasks, now, window_end)
            if plan.ok and (plan.removed_block_ids or plan.new_blocks):
                store.replace_blocks(plan.removed_block_ids, plan.new_blocks)

        return {
            "blocked": True,
            "busy_slot": busy_slot.model_dump(mode="json"),
            "moved_task_ids": list(plan.moved_task_ids),
            "message": f"Blocked '{note}' ({busy_start:%H:%M}–{busy_end:%H:%M})",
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

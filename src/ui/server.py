"""
Module: src/ui/server.py  (V4 Notion-Style Consumer Productivity Server)

Serves the clean Notion-inspired workspace (`src/ui/static/index.html`,
`src/ui/static/style.css`, `src/ui/static/app.js`) while mounting all backend
`/api/*` orchestration routes from `src/api/routes.py` plus user-facing
endpoints:
    POST /api/schedule
    POST /api/clarify
    POST /api/manual
    POST /api/overload/resolve
    POST /api/block/pin
    POST /api/block/complete
    POST /api/disrupt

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
from src.capabilities.reoptimizer import block_out
from src.capabilities.retrieval import RetrievalEngine
from src.capabilities.scheduler import schedule_tasks
from src.orchestration.router import PLANNING_HORIZON_DAYS, approve_proposal, process_request
from src.orchestration.state import SESSION_MANAGER
from src.schemas import FixedSlot, OrchestratorResponse, ScheduledBlock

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


def create_ui_app(settings: Optional[Settings] = None) -> FastAPI:
    app = FastAPI(
        title="Smart Study Planner",
        description="Clean Notion-style personal study and productivity planner.",
        version="4.0.0",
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
        with deps.open_store(cfg) as store:
            resp: OrchestratorResponse = process_request(
                text,
                now,
                calendar_path=str(cfg.calendar_path),
                templates_path=str(cfg.templates_path),
                store=store,
                draft_id=body.draft_id,
            )
        SESSION_MANAGER.get().last_response = resp
        return resp.model_dump(mode="json")

    @app.post("/api/clarify")
    def api_clarify(request: Request, body: ClarifyPromptRequest = Body(...)) -> dict[str, Any]:
        cfg = _get_cfg(request)
        now = _resolve_ref_now(request, body.reference_now)
        text = (body.reply or body.message or "").strip()
        with deps.open_store(cfg) as store:
            resp = process_request(
                text,
                now,
                calendar_path=str(cfg.calendar_path),
                templates_path=str(cfg.templates_path),
                store=store,
                draft_id=body.draft_id,
            )
        return resp.model_dump(mode="json")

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
        return resp.model_dump(mode="json")

    @app.post("/api/overload/resolve")
    def api_overload_resolve(request: Request, body: OverloadResolveRequest = Body(...)) -> dict[str, Any]:
        cfg = _get_cfg(request)
        now = _resolve_ref_now(request, body.reference_now)
        with deps.open_store(cfg) as store:
            if body.proposal_id and body.action in ("partial_fit", "approve", "PARTIAL"):
                resp = approve_proposal(body.proposal_id, now, store)
            else:
                if body.proposal_id:
                    store.pop_pending(body.proposal_id, "proposal")
                resp = OrchestratorResponse(
                    route="SCHEDULE_EXECUTION",
                    status="OK",
                    message=f"Overload option '{body.action}' applied.",
                    committed=False,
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
            engine = RetrievalEngine(calendar_path=str(cfg.calendar_path), templates_path=str(cfg.templates_path))
            fixed_slots = engine.load_fixed_calendar(now, window_end) + store.busy_slots(now, window_end) + [pinned_slot]

            other_blocks = [
                b for b in all_blocks
                if b.block_id != target_blk.block_id and b.block_id not in session.pinned_block_ids and b.end_time > now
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
        """Marks a study block/task as completed."""
        cfg = _get_cfg(request)
        now = _resolve_ref_now(request, body.reference_now)
        session = SESSION_MANAGER.get()
        session.completed_block_ids.add(body.block_id)

        with deps.open_store(cfg) as store:
            if body.task_id:
                task = store.task(body.task_id)
                if task is not None:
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
            "message": "Task completed",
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
        engine = RetrievalEngine(calendar_path=str(cfg.calendar_path), templates_path=str(cfg.templates_path))

        with deps.open_store(cfg) as store:
            busy_slot = store.add_busy_slot(busy_start, busy_end, note)
            fixed = engine.load_fixed_calendar(now, window_end) + store.busy_slots(now, window_end)
            existing_blocks = [b for b in store.blocks(now, window_end) if b.end_time > now]
            existing_tasks = {t.task_id: t for t in store.tasks()}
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

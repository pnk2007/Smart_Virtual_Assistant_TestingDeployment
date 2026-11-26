"""
Module: src/ui/server.py  (V3 Clean Modern Productivity Dashboard Server)

Serves the minimalist 2-column productivity dashboard (`src/ui/static/index.html`,
`src/ui/static/style.css`, `src/ui/static/app.js`) while mounting all backend
`/api/*` orchestration routes from `src/api/routes.py` plus quick V3 helper
endpoints (`/api/schedule`, `/api/clarify`, `/api/manual`, `/api/overload/resolve`).

Run:
    uvicorn src.ui.server:app --reload
"""

from __future__ import annotations

import logging
import mimetypes
import time
from datetime import datetime
from pathlib import Path
from typing import Any, Optional

from fastapi import Body, FastAPI, Request
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from src.api import deps
from src.api.manual_entry import submit_manual_tasks
from src.api.models import ManualTaskIn, ManualTasksRequest
from src.api.routes import router as api_router
from src.api.settings import Settings
from src.orchestration.router import approve_proposal, process_request
from src.schemas import OrchestratorResponse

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
    return deps.resolve_reference_now(None, cfg)


def create_ui_app(settings: Optional[Settings] = None) -> FastAPI:
    app = FastAPI(
        title="Smart Personal Productivity Assistant (V3)",
        description="Clean bilingual NLU & deterministic scheduling dashboard.",
        version="3.0.0",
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
        t0 = time.perf_counter()
        with deps.open_store(cfg) as store:
            resp: OrchestratorResponse = process_request(
                text,
                now,
                calendar_path=str(cfg.calendar_path),
                templates_path=str(cfg.templates_path),
                store=store,
                draft_id=body.draft_id,
            )
        elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 2)
        payload = resp.model_dump(mode="json")
        payload["latency_ms"] = elapsed_ms
        return payload

    @app.post("/api/clarify")
    def api_clarify(request: Request, body: ClarifyPromptRequest = Body(...)) -> dict[str, Any]:
        cfg = _get_cfg(request)
        now = _resolve_ref_now(request, body.reference_now)
        text = (body.reply or body.message or "").strip()
        t0 = time.perf_counter()
        with deps.open_store(cfg) as store:
            resp = process_request(
                text,
                now,
                calendar_path=str(cfg.calendar_path),
                templates_path=str(cfg.templates_path),
                store=store,
                draft_id=body.draft_id,
            )
        payload = resp.model_dump(mode="json")
        payload["latency_ms"] = round((time.perf_counter() - t0) * 1000.0, 2)
        return payload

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
        t0 = time.perf_counter()
        with deps.open_store(cfg) as store:
            resp = submit_manual_tasks(
                req.tasks,
                now,
                store,
                calendar_path=cfg.calendar_path,
                templates_path=cfg.templates_path,
            )
        payload = resp.model_dump(mode="json")
        payload["latency_ms"] = round((time.perf_counter() - t0) * 1000.0, 2)
        return payload

    @app.post("/api/overload/resolve")
    def api_overload_resolve(request: Request, body: OverloadResolveRequest = Body(...)) -> dict[str, Any]:
        cfg = _get_cfg(request)
        now = _resolve_ref_now(request, body.reference_now)
        t0 = time.perf_counter()
        with deps.open_store(cfg) as store:
            if body.proposal_id and body.action in ("partial_fit", "approve", "PARTIAL"):
                resp = approve_proposal(body.proposal_id, now, store)
            else:
                if body.proposal_id:
                    store.pop_pending(body.proposal_id, "proposal")
                resp = OrchestratorResponse(
                    route="SCHEDULE_EXECUTION",
                    status="OK",
                    message=f"Overload resolution '{body.action}' applied.",
                    committed=False,
                )
        payload = resp.model_dump(mode="json")
        payload["latency_ms"] = round((time.perf_counter() - t0) * 1000.0, 2)
        return payload

    @app.exception_handler(Exception)
    async def _unexpected_error(_request: Request, exc: Exception) -> JSONResponse:
        logger.exception("Unhandled UI API error", exc_info=exc)
        return JSONResponse(
            status_code=500,
            content={"detail": f"Unexpected server error ({type(exc).__name__})."},
        )

    return app


app = create_ui_app()

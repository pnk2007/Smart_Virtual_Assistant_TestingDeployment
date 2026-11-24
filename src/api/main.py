"""
Module: src/api/main.py  (Step 6 - ADR-007)

Application factory. `create_app(settings)` lets tests point the app at a temporary database;
`app` is the instance uvicorn serves:

    python -m uvicorn src.api.main:app --reload            # http://127.0.0.1:8000
"""

from __future__ import annotations

import logging
import mimetypes
from pathlib import Path
from typing import Optional

from fastapi import FastAPI, Request
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from src.api.routes import router
from src.api.settings import Settings

logger = logging.getLogger("src.api")

STATIC_DIR: Path = Path(__file__).resolve().parent / "static"

# Windows can map .js to text/plain through the registry; browsers refuse ES modules served that
# way. Register the web types explicitly so the UI works on every team member's machine.
for _type, _ext in (("text/javascript", ".js"), ("text/css", ".css"), ("font/woff2", ".woff2")):
    mimetypes.add_type(_type, _ext)


def create_app(settings: Optional[Settings] = None) -> FastAPI:
    app = FastAPI(
        title="Smart Study Planner API",
        description="Single-user, local API over the deterministic scheduling core (ADR-007).",
        version="0.6.0",
    )
    app.state.settings = settings or Settings.from_env()
    app.include_router(router)
    app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")

    @app.get("/", include_in_schema=False)
    def index() -> FileResponse:
        # no-cache: the team edits the UI often; the browser must not keep a stale page during a demo.
        return FileResponse(STATIC_DIR / "index.html", media_type="text/html; charset=utf-8",
                            headers={"Cache-Control": "no-cache"})

    @app.exception_handler(Exception)
    async def _unexpected_error(_request: Request, exc: Exception) -> JSONResponse:
        # The router already turns branch errors into FALLBACK_MANUAL_MODE; this is the last net.
        logger.exception("Unhandled API error", exc_info=exc)
        return JSONResponse(
            status_code=500,
            content={"detail": "Máy chủ gặp lỗi ngoài dự kiến. Bạn tải lại lịch để kiểm tra rồi thử lại nhé."},
        )

    return app


app = create_app()

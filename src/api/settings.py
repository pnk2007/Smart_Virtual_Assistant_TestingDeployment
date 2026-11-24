"""
Module: src/api/settings.py  (Step 6 - ADR-007)

Runtime settings read from environment variables (and the repository's `.env`, never committed).
Relative paths are resolved against the repository root, so the server works from any directory.

    DB_PATH            SQLite file of the schedule          (default: data/schedule.db)
    CALENDAR_PATH      fixed timetable JSON                  (default: data/sample_calendar.json)
    TEMPLATES_PATH     duration templates JSON               (default: data/task_templates.json)
    DEMO_NOW           ISO datetime used when a request carries no reference_now (optional)
    ALLOW_DEMO_RESET   "1" enables POST /api/demo/reset      (default: off)
    GEMINI_API_KEY     optional; read by src/capabilities/llm_decomposer.py, not here
"""

from __future__ import annotations

import os
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Optional

from dotenv import load_dotenv

REPO_ROOT: Path = Path(__file__).resolve().parents[2]

# Monday 26/10/2026 08:00 = `reference_week_start` of data/sample_calendar.json (decision E3).
# The UI pre-fills its "demo time" switch with this value.
DEFAULT_DEMO_NOW: datetime = datetime(2026, 10, 26, 8, 0)


def _resolve(path_text: str) -> Path:
    path = Path(path_text)
    return path if path.is_absolute() else REPO_ROOT / path


def _parse_demo_now(text: Optional[str]) -> Optional[datetime]:
    if not text or not text.strip():
        return None
    value = datetime.fromisoformat(text.strip())
    return value.replace(tzinfo=None, microsecond=0)


@dataclass(frozen=True)
class Settings:
    db_path: Path
    calendar_path: Path
    templates_path: Path
    demo_now: Optional[datetime] = None
    allow_demo_reset: bool = False

    @classmethod
    def from_env(cls) -> "Settings":
        load_dotenv(REPO_ROOT / ".env", override=False)
        return cls(
            db_path=_resolve(os.getenv("DB_PATH", "data/schedule.db")),
            calendar_path=_resolve(os.getenv("CALENDAR_PATH", "data/sample_calendar.json")),
            templates_path=_resolve(os.getenv("TEMPLATES_PATH", "data/task_templates.json")),
            demo_now=_parse_demo_now(os.getenv("DEMO_NOW")),
            allow_demo_reset=os.getenv("ALLOW_DEMO_RESET", "0").strip() == "1",
        )

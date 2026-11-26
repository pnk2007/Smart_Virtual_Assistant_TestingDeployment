"""
Module: src/orchestration/state.py  (Task 14 & V4 UI Session State Helper)

Lightweight in-memory session state tracker for multi-turn UI interactions,
pinned block tracking, and completed block states without altering router.py.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Dict, List, Optional

from src.schemas import OrchestratorResponse, TaskItem


@dataclass
class SessionState:
    session_id: str = "default"
    pending_tasks: List[TaskItem] = field(default_factory=list)
    missing_fields: List[str] = field(default_factory=list)
    last_response: Optional[OrchestratorResponse] = None
    pinned_block_ids: set[str] = field(default_factory=set)
    completed_block_ids: set[str] = field(default_factory=set)


class SessionStateManager:
    """In-memory session store indexed by session_id."""

    def __init__(self) -> None:
        self._sessions: Dict[str, SessionState] = {}

    def get(self, session_id: str = "default") -> SessionState:
        if session_id not in self._sessions:
            self._sessions[session_id] = SessionState(session_id=session_id)
        return self._sessions[session_id]

    def clear(self, session_id: str = "default") -> None:
        self._sessions.pop(session_id, None)


SESSION_MANAGER = SessionStateManager()

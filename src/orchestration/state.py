"""
Module: src/orchestration/state.py  (Task 14 & V6 QA Session State Helper)

In-memory session state tracker for multi-turn UI interactions, clarification buffer lifecycle,
overload resolution candidates, pinned blocks, completed blocks, and hidden fixed slots.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Dict, List, Optional

from src.schemas import OrchestratorResponse, TaskItem


@dataclass
class SessionState:
    session_id: str = "default"
    pending_tasks: List[TaskItem] = field(default_factory=list)
    pending_clarification_tasks: List[TaskItem] = field(default_factory=list)
    missing_fields: List[str] = field(default_factory=list)
    active_draft_id: Optional[str] = None
    active_proposal_id: Optional[str] = None
    overloaded_candidate_tasks: List[TaskItem] = field(default_factory=list)
    last_response: Optional[OrchestratorResponse] = None
    pinned_block_ids: set[str] = field(default_factory=set)
    completed_block_ids: set[str] = field(default_factory=set)
    hidden_fixed_slot_keys: set[str] = field(default_factory=set)

    def reset_clarification(self) -> None:
        """Clears stale clarification drafts so they never bleed into subsequent requests."""
        self.pending_tasks.clear()
        self.pending_clarification_tasks.clear()
        self.missing_fields.clear()
        self.active_draft_id = None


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

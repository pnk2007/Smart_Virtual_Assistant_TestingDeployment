"""
Module: src/orchestration/state.py  (Task 14 & V6 QA Session State Helper)

In-memory session state tracker for multi-turn UI interactions, clarification buffer lifecycle,
overload resolution candidates, pinned blocks, completed blocks, and hidden fixed slots.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional

from src.schemas import OrchestratorResponse, ScheduledBlock, TaskItem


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
    # V10 Direct Calendar Block & Task Metadata + Rich Notes Persistence
    scheduled_blocks: List[ScheduledBlock] = field(default_factory=list)
    active_tasks: List[TaskItem] = field(default_factory=list)
    block_metadata: Dict[str, Dict[str, Any]] = field(default_factory=dict)
    task_metadata: Dict[str, Dict[str, Any]] = field(default_factory=dict)
    notes: List[Dict[str, Any]] = field(default_factory=list)

    def reset_clarification(self) -> None:
        """Clears stale clarification drafts so they never bleed into subsequent requests."""
        self.pending_tasks.clear()
        self.pending_clarification_tasks.clear()
        self.missing_fields.clear()
        self.active_draft_id = None

    def set_metadata(
        self,
        block_id: Optional[str],
        task_id: Optional[str],
        *,
        group_id: Optional[str] = None,
        group_order: Optional[int] = None,
        recurrence_rule: Optional[str | dict] = None,
        series_id: Optional[str] = None,
        entry_type: Optional[str] = None,
    ) -> None:
        meta = {
            "group_id": group_id,
            "group_order": group_order,
            "recurrence_rule": recurrence_rule,
            "series_id": series_id,
            "entry_type": entry_type,
        }
        if block_id:
            existing = dict(self.block_metadata.get(block_id, {}))
            for k, v in meta.items():
                if v is not None:
                    existing[k] = v
            self.block_metadata[block_id] = existing
        if task_id:
            existing_t = dict(self.task_metadata.get(task_id, {}))
            for k, v in meta.items():
                if v is not None:
                    existing_t[k] = v
            self.task_metadata[task_id] = existing_t

    def apply_block_metadata(self, block: ScheduledBlock) -> ScheduledBlock:
        meta = self.block_metadata.get(block.block_id) or self.task_metadata.get(block.task_id)
        if not meta:
            return block
        return block.model_copy(
            update={
                "group_id": meta.get("group_id", block.group_id),
                "group_order": meta.get("group_order", block.group_order),
                "recurrence_rule": meta.get("recurrence_rule", block.recurrence_rule),
                "series_id": meta.get("series_id", block.series_id),
                "entry_type": meta.get("entry_type", block.entry_type),
            }
        )

    def apply_task_metadata(self, task: TaskItem) -> TaskItem:
        meta = self.task_metadata.get(task.task_id)
        if not meta:
            return task
        return task.model_copy(
            update={
                "group_id": meta.get("group_id", task.group_id),
                "group_order": meta.get("group_order", task.group_order),
                "recurrence_rule": meta.get("recurrence_rule", task.recurrence_rule),
                "series_id": meta.get("series_id", task.series_id),
                "entry_type": meta.get("entry_type", task.entry_type),
            }
        )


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

"""
Module: src/storage/schedule_store.py  (R3 structured data - Step 5, ADR-005)

SQLite persistence for committed tasks, their scheduled blocks, and clarification drafts.
Uses only the standard-library `sqlite3` module (no extra dependency).

Tables (see docs/architecture/schemas.md Section 2.2):
    tasks             one row per committed task (minutes + importance 1-5, ADR-003)
    scheduled_blocks  one row per time block of a task (normalised instead of a JSON column)
    busy_slots        one-off times the user reported as unavailable (UC08 "mình bận ...")
    pending           work waiting for the user: a clarification draft (UC06) or a schedule
                      proposal waiting for approval / an overload choice (UC05, UC09)

The default database is in memory (":memory:"), so tests and the evaluator never touch disk.
The API in Step 6 passes a file path (e.g. data/assistant.db) to keep the schedule between runs.
"""

from __future__ import annotations

import json
import sqlite3
import uuid
from datetime import date, datetime
from typing import Iterable, Optional

from src.schemas import FixedSlot, ScheduledBlock, TaskItem

_SCHEMA = """
CREATE TABLE IF NOT EXISTS tasks (
    task_id            TEXT PRIMARY KEY,
    title              TEXT NOT NULL,
    estimated_minutes  INTEGER,
    deadline           TEXT,
    importance         INTEGER NOT NULL DEFAULT 3,
    priority_score     REAL NOT NULL DEFAULT 0,
    dependencies       TEXT NOT NULL DEFAULT '[]',
    is_splittable      INTEGER NOT NULL DEFAULT 1,
    status             TEXT NOT NULL DEFAULT 'PENDING',
    parent_task_id     TEXT,
    provenance         TEXT,
    created_at         TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS scheduled_blocks (
    block_id          TEXT PRIMARY KEY,
    task_id           TEXT NOT NULL REFERENCES tasks(task_id),
    title             TEXT NOT NULL,
    start_time        TEXT NOT NULL,
    end_time          TEXT NOT NULL,
    duration_minutes  INTEGER NOT NULL,
    priority_score    REAL NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_blocks_start ON scheduled_blocks(start_time);
CREATE TABLE IF NOT EXISTS busy_slots (
    busy_id     TEXT PRIMARY KEY,
    start_time  TEXT NOT NULL,
    end_time    TEXT NOT NULL,
    note        TEXT
);
CREATE TABLE IF NOT EXISTS pending (
    pending_id    TEXT PRIMARY KEY,
    kind          TEXT NOT NULL CHECK (kind IN ('clarification', 'proposal')),
    payload_json  TEXT NOT NULL,
    created_at    TEXT NOT NULL
);
"""


def _iso(dt: Optional[datetime]) -> Optional[str]:
    return dt.isoformat() if dt else None


def _dt(text: Optional[str]) -> Optional[datetime]:
    return datetime.fromisoformat(text) if text else None


class ScheduleStore:
    """Small repository over SQLite. All writes of one commit run in one transaction."""

    def __init__(self, path: str = ":memory:"):
        self.path = path
        self.conn = sqlite3.connect(path)
        self.conn.row_factory = sqlite3.Row
        self.conn.executescript(_SCHEMA)

    # ------------------------------------------------------------------ tasks + blocks
    def _next_task_number(self) -> int:
        row = self.conn.execute(
            "SELECT COALESCE(MAX(CAST(SUBSTR(task_id, 2) AS INTEGER)), 0) AS n FROM tasks WHERE task_id LIKE 'T%'"
        ).fetchone()
        return int(row["n"]) + 1

    def commit_schedule(
        self, tasks: Iterable[TaskItem], blocks: Iterable[ScheduledBlock], now: Optional[datetime] = None
    ) -> dict[str, str]:
        """
        Stores NEW tasks and their blocks. The parser numbers tasks TSK_01, TSK_02, ... in every
        request, so new tasks get store-wide ids T0001, T0002, ... and every reference (blocks,
        dependencies, parent) is rewritten. Returns the id mapping {request id: store id}.
        """
        tasks, blocks = list(tasks), list(blocks)
        created = (now or datetime.now()).isoformat()
        number = self._next_task_number()
        mapping: dict[str, str] = {}
        for task in tasks:
            mapping[task.task_id] = f"T{number:04d}"
            number += 1

        def remap(task_id: Optional[str]) -> Optional[str]:
            return mapping.get(task_id, task_id) if task_id else task_id

        with self.conn:
            for task in tasks:
                self.conn.execute(
                    "INSERT INTO tasks VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
                    (
                        mapping[task.task_id], task.title, task.estimated_minutes, _iso(task.deadline),
                        task.importance, task.priority_score, json.dumps([remap(d) for d in task.dependencies]),
                        int(task.is_splittable), "SCHEDULED", remap(task.parent_task_id),
                        task.duration_provenance, created,
                    ),
                )
            self._insert_blocks(blocks, remap)
        return mapping

    def _insert_blocks(self, blocks: Iterable[ScheduledBlock], remap=lambda x: x) -> None:
        for b in blocks:
            task_id = remap(b.task_id)
            block_id = f"{task_id}_{b.start_time:%Y%m%d%H%M}"
            self.conn.execute(
                "INSERT INTO scheduled_blocks VALUES (?,?,?,?,?,?,?)",
                (block_id, task_id, b.title, _iso(b.start_time), _iso(b.end_time), b.duration_minutes, b.priority_score),
            )

    def replace_blocks(self, removed_block_ids: Iterable[str], new_blocks: Iterable[ScheduledBlock]) -> None:
        """Used by re-optimisation: delete moved blocks and insert their new positions atomically."""
        with self.conn:
            for block_id in removed_block_ids:
                self.conn.execute("DELETE FROM scheduled_blocks WHERE block_id = ?", (block_id,))
            self._insert_blocks(new_blocks)

    def add_existing(self, task: TaskItem, blocks: Iterable[ScheduledBlock]) -> None:
        """Inserts a task that already has a store-wide id (evaluation fixtures, imports)."""
        with self.conn:
            self.conn.execute(
                "INSERT INTO tasks VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
                (
                    task.task_id, task.title, task.estimated_minutes, _iso(task.deadline), task.importance,
                    task.priority_score, json.dumps(task.dependencies), int(task.is_splittable), "SCHEDULED",
                    task.parent_task_id, task.duration_provenance, datetime.now().isoformat(),
                ),
            )
            self._insert_blocks(blocks)

    def tasks(self, status: Optional[str] = None, min_importance: Optional[int] = None,
              max_importance: Optional[int] = None) -> list[TaskItem]:
        query, args = "SELECT * FROM tasks WHERE 1=1", []
        if status == "PENDING":                      # "not finished yet" = pending or scheduled
            query += " AND status IN ('PENDING', 'SCHEDULED')"
        elif status:
            query += " AND status = ?"
            args.append(status)
        if min_importance is not None:
            query += " AND importance >= ?"
            args.append(min_importance)
        if max_importance is not None:
            query += " AND importance <= ?"
            args.append(max_importance)
        query += " ORDER BY deadline IS NULL, deadline, task_id"
        return [self._row_to_task(r) for r in self.conn.execute(query, args)]

    def task(self, task_id: str) -> Optional[TaskItem]:
        row = self.conn.execute("SELECT * FROM tasks WHERE task_id = ?", (task_id,)).fetchone()
        return self._row_to_task(row) if row else None

    @staticmethod
    def _row_to_task(row: sqlite3.Row) -> TaskItem:
        return TaskItem(
            task_id=row["task_id"], title=row["title"], estimated_minutes=row["estimated_minutes"],
            deadline=_dt(row["deadline"]), importance=row["importance"], priority_score=row["priority_score"],
            dependencies=json.loads(row["dependencies"]), is_splittable=bool(row["is_splittable"]),
            status=row["status"], parent_task_id=row["parent_task_id"], duration_provenance=row["provenance"],
            is_decomposed=row["parent_task_id"] is not None,
        )

    def blocks(self, start: Optional[datetime] = None, end: Optional[datetime] = None) -> list[ScheduledBlock]:
        """Blocks overlapping [start, end) (all blocks when no bounds are given)."""
        query, args = "SELECT * FROM scheduled_blocks WHERE 1=1", []
        if end is not None:
            query += " AND start_time < ?"
            args.append(_iso(end))
        if start is not None:
            query += " AND end_time > ?"
            args.append(_iso(start))
        query += " ORDER BY start_time"
        return [
            ScheduledBlock(
                block_id=r["block_id"], task_id=r["task_id"], title=r["title"],
                start_time=_dt(r["start_time"]), end_time=_dt(r["end_time"]),
                duration_minutes=r["duration_minutes"], priority_score=r["priority_score"],
            )
            for r in self.conn.execute(query, args)
        ]

    def minutes_per_day(self, start: datetime, end: datetime) -> dict[date, int]:
        rows = self.conn.execute(
            "SELECT SUBSTR(start_time, 1, 10) AS day, SUM(duration_minutes) AS total FROM scheduled_blocks "
            "WHERE start_time >= ? AND start_time < ? GROUP BY day ORDER BY day",
            (_iso(start), _iso(end)),
        )
        return {date.fromisoformat(r["day"]): int(r["total"]) for r in rows}

    def snapshot(self) -> tuple:
        """Comparable fingerprint of the stored schedule (used to prove 'database unchanged')."""
        tasks = self.conn.execute("SELECT task_id, status FROM tasks ORDER BY task_id").fetchall()
        blocks = self.conn.execute("SELECT block_id, start_time, end_time FROM scheduled_blocks ORDER BY block_id").fetchall()
        busy = self.conn.execute("SELECT busy_id, start_time, end_time FROM busy_slots ORDER BY busy_id").fetchall()
        return tuple(map(tuple, tasks)), tuple(map(tuple, blocks)), tuple(map(tuple, busy))

    # ------------------------------------------------------------------ busy slots (UC08)
    def add_busy_slot(self, start: datetime, end: datetime, note: str = "") -> FixedSlot:
        busy_id = f"BUSY_{start:%Y%m%d%H%M}"
        with self.conn:
            self.conn.execute(
                "INSERT OR REPLACE INTO busy_slots VALUES (?,?,?,?)", (busy_id, _iso(start), _iso(end), note)
            )
        return self._busy_to_slot(busy_id, start, end, note)

    def busy_slots(self, start: datetime, end: datetime) -> list[FixedSlot]:
        rows = self.conn.execute(
            "SELECT * FROM busy_slots WHERE start_time < ? AND end_time > ? ORDER BY start_time",
            (_iso(end), _iso(start)),
        )
        return [self._busy_to_slot(r["busy_id"], _dt(r["start_time"]), _dt(r["end_time"]), r["note"]) for r in rows]

    @staticmethod
    def _busy_to_slot(busy_id: str, start: datetime, end: datetime, note: Optional[str]) -> FixedSlot:
        return FixedSlot(
            event_id=busy_id, title=note or "Bận (người dùng báo)", category="busy",
            start_time=start, end_time=end, source_provenance="user_reported",
        )

    # ------------------------------------------------------------------ pending work (UC05, UC06, UC09)
    def save_pending(self, kind: str, payload: dict, now: Optional[datetime] = None) -> str:
        pending_id = f"{'D' if kind == 'clarification' else 'P'}_{uuid.uuid4().hex[:8]}"
        with self.conn:
            self.conn.execute(
                "INSERT INTO pending VALUES (?,?,?,?)",
                (pending_id, kind, json.dumps(payload, ensure_ascii=False, default=str), (now or datetime.now()).isoformat()),
            )
        return pending_id

    def pop_pending(self, pending_id: str, kind: str) -> Optional[dict]:
        row = self.conn.execute(
            "SELECT payload_json FROM pending WHERE pending_id = ? AND kind = ?", (pending_id, kind)
        ).fetchone()
        if row is None:
            return None
        with self.conn:
            self.conn.execute("DELETE FROM pending WHERE pending_id = ?", (pending_id,))
        return json.loads(row["payload_json"])

    def clear_pending(self, kind: Optional[str] = None) -> int:
        """Clears pending clarification drafts or proposals so stale drafts cannot leak."""
        with self.conn:
            if kind:
                cur = self.conn.execute("DELETE FROM pending WHERE kind = ?", (kind,))
            else:
                cur = self.conn.execute("DELETE FROM pending")
            return cur.rowcount

    def delete_block(self, block_id: str) -> Optional[str]:
        """
        Deletes a single scheduled block by block_id. If the owning task has no remaining
        scheduled blocks, marks that task CANCELLED. Returns the owning task_id if found.
        """
        row = self.conn.execute(
            "SELECT task_id FROM scheduled_blocks WHERE block_id = ?", (block_id,)
        ).fetchone()
        if row is None:
            return None
        task_id = str(row["task_id"])
        with self.conn:
            self.conn.execute("DELETE FROM scheduled_blocks WHERE block_id = ?", (block_id,))
            rem = self.conn.execute(
                "SELECT COUNT(*) AS c FROM scheduled_blocks WHERE task_id = ?", (task_id,)
            ).fetchone()
            if rem and int(rem["c"]) == 0:
                self.conn.execute("UPDATE tasks SET status = 'CANCELLED' WHERE task_id = ?", (task_id,))
        return task_id

    def update_block(
        self,
        block_id: str,
        title: str,
        start_time: datetime,
        end_time: datetime,
        duration_minutes: int,
    ) -> Optional[ScheduledBlock]:
        """Updates a scheduled block's title, time window, and duration in place."""
        row = self.conn.execute(
            "SELECT task_id, priority_score FROM scheduled_blocks WHERE block_id = ?", (block_id,)
        ).fetchone()
        if row is None:
            return None
        task_id = str(row["task_id"])
        prio = float(row["priority_score"])
        with self.conn:
            self.conn.execute(
                "UPDATE scheduled_blocks SET title = ?, start_time = ?, end_time = ?, duration_minutes = ? "
                "WHERE block_id = ?",
                (title, _iso(start_time), _iso(end_time), int(duration_minutes), block_id),
            )
            total_row = self.conn.execute(
                "SELECT COALESCE(SUM(duration_minutes), 0) AS total FROM scheduled_blocks WHERE task_id = ?",
                (task_id,),
            ).fetchone()
            total_mins = int(total_row["total"]) if total_row else int(duration_minutes)
            base_title = title.split(" (Part ")[0].split(" (Buổi ")[0].strip() or title
            self.conn.execute(
                "UPDATE tasks SET title = ?, estimated_minutes = ? WHERE task_id = ?",
                (base_title, total_mins, task_id),
            )
        return ScheduledBlock(
            block_id=block_id,
            task_id=task_id,
            title=title,
            start_time=start_time,
            end_time=end_time,
            duration_minutes=int(duration_minutes),
            priority_score=prio,
        )

    def clear_completed_blocks(self, completed_block_ids: Optional[Iterable[str]] = None) -> list[str]:
        """Removes all blocks belonging to COMPLETED tasks or explicitly completed block_ids."""
        extra_ids = [b for b in (completed_block_ids or []) if b]
        with self.conn:
            rows = self.conn.execute(
                "SELECT b.block_id FROM scheduled_blocks b "
                "LEFT JOIN tasks t ON b.task_id = t.task_id "
                "WHERE t.status = 'COMPLETED'"
            ).fetchall()
            to_delete = list(dict.fromkeys([str(r["block_id"]) for r in rows] + extra_ids))
            if to_delete:
                self.conn.executemany(
                    "DELETE FROM scheduled_blocks WHERE block_id = ?",
                    [(bid,) for bid in to_delete],
                )
        return to_delete

    # ------------------------------------------------------------------ closing tasks (Step 6, ADR-007)
    # Added in Step 6 for "mark as done" / "cancel" (decision E6). Existing methods are unchanged.
    CLOSED_STATUSES = ("COMPLETED", "CANCELLED")

    def dependent_task_ids(self, task_id: str) -> list[str]:
        """
        Open tasks (not COMPLETED / CANCELLED) that depend on `task_id` directly or transitively,
        in breadth-first order. A closed task stops the walk: its own dependents no longer wait
        for `task_id` (a completed prerequisite stays completed).
        """
        children: dict[str, list[str]] = {}
        open_ids: set[str] = set()
        for row in self.conn.execute("SELECT task_id, dependencies, status FROM tasks ORDER BY task_id"):
            if row["status"] not in self.CLOSED_STATUSES:
                open_ids.add(row["task_id"])
            for prerequisite in json.loads(row["dependencies"]):
                children.setdefault(prerequisite, []).append(row["task_id"])

        found: list[str] = []
        seen, queue = {task_id}, [task_id]
        while queue:
            current = queue.pop(0)
            for child in children.get(current, []):
                if child in seen or child not in open_ids:
                    continue
                seen.add(child)
                found.append(child)
                queue.append(child)
        return found

    def close_tasks(self, task_ids: Iterable[str], status: str, now: datetime) -> list[str]:
        """
        Sets the tasks to COMPLETED or CANCELLED and deletes their blocks that start at or after
        `now`, in one transaction. Blocks that already started are kept as history. Returns the ids
        of the deleted blocks (their time is free again for later requests).
        """
        if status not in self.CLOSED_STATUSES:
            raise ValueError(f"status must be one of {self.CLOSED_STATUSES}, got {status!r}")
        ids = list(dict.fromkeys(task_ids))
        if not ids:
            return []
        marks = ",".join("?" * len(ids))
        with self.conn:
            removed = [
                row["block_id"]
                for row in self.conn.execute(
                    f"SELECT block_id FROM scheduled_blocks WHERE task_id IN ({marks}) AND start_time >= ? "
                    "ORDER BY start_time, block_id",
                    (*ids, _iso(now)),
                )
            ]
            self.conn.executemany("DELETE FROM scheduled_blocks WHERE block_id = ?", [(b,) for b in removed])
            self.conn.execute(f"UPDATE tasks SET status = ? WHERE task_id IN ({marks})", (status, *ids))
        return removed

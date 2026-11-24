"""
Module: src/api/deps.py  (Step 6 - ADR-007)

Store access and time resolution shared by the endpoints.

Why `open_store()` is a context manager used INSIDE each endpoint (not a FastAPI dependency):
`ScheduleStore` opens `sqlite3.connect(path)` with the default `check_same_thread=True`, and FastAPI
may run a sync dependency and the sync endpoint on different worker threads. Opening, using and
closing the connection in the endpoint body keeps it on one thread without changing the store.

A process-wide lock serialises requests: the router reads the booked blocks and then commits, so
two overlapping requests (e.g. a double click) could otherwise both book the same free time.
The app is single-user and local (ADR-007), so serialising costs nothing noticeable.
"""

from __future__ import annotations

import threading
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from typing import Iterator, Optional

from src.api.settings import Settings
from src.storage.schedule_store import ScheduleStore

# Vietnam has no daylight saving time, so a fixed offset is exact (and needs no tzdata on Windows).
VN_TZ = timezone(timedelta(hours=7))

_STORE_LOCK = threading.Lock()


def now_local() -> datetime:
    """Current wall-clock time in Vietnam, naive (the core works with naive local datetimes)."""
    return datetime.now(VN_TZ).replace(tzinfo=None, microsecond=0)


def to_local_naive(value: datetime) -> datetime:
    """Timezone-aware input is converted to Vietnam time; naive input is taken as Vietnam time."""
    if value.tzinfo is not None:
        value = value.astimezone(VN_TZ).replace(tzinfo=None)
    return value


def resolve_reference_now(value: Optional[datetime], settings: Settings) -> datetime:
    """The request's reference_now, else DEMO_NOW, else the real clock. Always explicit for the core."""
    if value is not None:
        return to_local_naive(value)
    if settings.demo_now is not None:
        return settings.demo_now
    return now_local()


@contextmanager
def open_store(settings: Settings) -> Iterator[ScheduleStore]:
    """File-backed store for one request; the connection is closed on exit."""
    with _STORE_LOCK:
        settings.db_path.parent.mkdir(parents=True, exist_ok=True)
        store = ScheduleStore(str(settings.db_path))
        try:
            yield store
        finally:
            store.conn.close()


def reset_store(settings: Settings) -> None:
    """Deletes the SQLite file (and its journal); the next request recreates an empty schema."""
    with _STORE_LOCK:
        for suffix in ("", "-journal", "-wal", "-shm"):
            path = settings.db_path.with_name(settings.db_path.name + suffix)
            if path.exists():
                path.unlink()

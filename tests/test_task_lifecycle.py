"""
Tests for decision E6 (ADR-007): mark a task as done, cancel a task (with its dependency chain),
and "edit" = cancel + manual form. Covers the two new ScheduleStore methods
(`dependent_task_ids`, `close_tasks`) and the two new endpoints.

All offline, each test with its own SQLite file.
Run:  python -m pytest tests/test_task_lifecycle.py -v
"""

from __future__ import annotations

import sys
from datetime import datetime, timedelta
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

REPO_ROOT = Path(__file__).resolve().parents[1]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

import src.capabilities.llm_decomposer as llm  # noqa: E402
from src.api.main import create_app  # noqa: E402
from src.api.settings import Settings  # noqa: E402
from src.schemas import ScheduledBlock, TaskItem  # noqa: E402
from src.storage.schedule_store import ScheduleStore  # noqa: E402

NOW = datetime(2026, 10, 26, 8, 0)          # Monday 08:00
NOW_ISO = NOW.isoformat()
CALENDAR = REPO_ROOT / "tests" / "data" / "sample_calendar_fixture.json"
TEMPLATES = REPO_ROOT / "data" / "task_templates.json"


@pytest.fixture(autouse=True)
def offline(monkeypatch):
    monkeypatch.setattr(llm, "GENAI_AVAILABLE", False)
    monkeypatch.setenv("GEMINI_API_KEY", "")


# ------------------------------------------------------------------------------------ helpers
def block(task_id: str, start: datetime, minutes: int) -> ScheduledBlock:
    return ScheduledBlock(block_id=f"{task_id}_{start:%Y%m%d%H%M}", task_id=task_id, title=task_id,
                          start_time=start, end_time=start + timedelta(minutes=minutes),
                          duration_minutes=minutes, priority_score=0.0)


def add(store: ScheduleStore, task_id: str, starts: list[datetime] = (), minutes: int = 60,
        dependencies: list[str] = (), status: str | None = None) -> None:
    task = TaskItem(task_id=task_id, title=f"Việc {task_id}", estimated_minutes=minutes * max(1, len(starts)),
                    deadline=datetime(2026, 11, 1, 23, 0), dependencies=list(dependencies))
    store.add_existing(task, [block(task_id, s, minutes) for s in starts])
    if status:
        store.close_tasks([task_id], status, NOW)


@pytest.fixture
def store() -> ScheduleStore:
    return ScheduleStore()


@pytest.fixture
def settings(tmp_path) -> Settings:
    return Settings(db_path=tmp_path / "schedule.db", calendar_path=CALENDAR, templates_path=TEMPLATES)


@pytest.fixture
def client(settings) -> TestClient:
    return TestClient(create_app(settings))


def chat(client: TestClient, message: str, now: str = NOW_ISO, **extra) -> dict:
    response = client.post("/api/chat", json={"message": message, "reference_now": now, **extra})
    assert response.status_code == 200, response.text
    return response.json()


def complete(client: TestClient, task_id: str, now: str = NOW_ISO):
    return client.post(f"/api/tasks/{task_id}/complete", json={"reference_now": now})


def cancel(client: TestClient, task_id: str, confirm: bool = False, now: str = NOW_ISO):
    return client.post(f"/api/tasks/{task_id}/cancel", json={"reference_now": now, "confirm_cascade": confirm})


def week(client: TestClient) -> dict:
    return client.get("/api/schedule/week", params={"reference_now": NOW_ISO}).json()


def statuses(client: TestClient) -> dict[str, str]:
    return {t["task_id"]: t["status"] for t in week(client)["tasks"]}


def snapshot(settings: Settings) -> tuple:
    s = ScheduleStore(str(settings.db_path))
    try:
        return s.snapshot()
    finally:
        s.conn.close()


def fill_monday(client: TestClient) -> None:
    """Two 3 h tasks due tonight fill Monday's 6 h cap (T0001, T0002)."""
    assert chat(client, "Ôn chương 1 Vật lý 3 tiếng trước 23h tối nay")["committed"]
    assert chat(client, "Ôn chương 2 Vật lý 3 tiếng trước 23h tối nay")["committed"]
    assert chat(client, "Ôn chương 3 Vật lý 1 tiếng trước 23h tối nay")["status"] == "OVERLOAD"


# =========================================================================== store: close_tasks
def test_close_tasks_removes_only_future_blocks_and_sets_status(store):
    add(store, "T0001", [datetime(2026, 10, 26, 10, 0), datetime(2026, 10, 27, 10, 0)])
    now = datetime(2026, 10, 26, 14, 0)
    removed = store.close_tasks(["T0001"], "COMPLETED", now)
    assert removed == ["T0001_202610271000"]
    assert [b.block_id for b in store.blocks()] == ["T0001_202610261000"]          # the past block stays
    assert store.task("T0001").status == "COMPLETED"


def test_close_tasks_keeps_a_block_that_already_started(store):
    add(store, "T0001", [datetime(2026, 10, 26, 13, 0)], minutes=120)
    assert store.close_tasks(["T0001"], "CANCELLED", datetime(2026, 10, 26, 14, 0)) == []
    assert len(store.blocks()) == 1 and store.task("T0001").status == "CANCELLED"


def test_close_tasks_handles_several_tasks_and_leaves_others(store):
    add(store, "T0001", [datetime(2026, 10, 27, 10, 0)])
    add(store, "T0002", [datetime(2026, 10, 27, 14, 0)])
    add(store, "T0003", [datetime(2026, 10, 27, 19, 0)])
    removed = store.close_tasks(["T0001", "T0002", "T0001"], "CANCELLED", NOW)
    assert removed == ["T0001_202610271000", "T0002_202610271400"]
    assert [b.task_id for b in store.blocks()] == ["T0003"]
    assert [t.status for t in store.tasks()] == ["CANCELLED", "CANCELLED", "SCHEDULED"]


def test_close_tasks_rejects_other_statuses_and_ignores_an_empty_list(store):
    add(store, "T0001", [datetime(2026, 10, 27, 10, 0)])
    before = store.snapshot()
    with pytest.raises(ValueError):
        store.close_tasks(["T0001"], "PENDING", NOW)
    assert store.close_tasks([], "COMPLETED", NOW) == []
    assert store.snapshot() == before


# ===================================================================== store: dependent_task_ids
def test_dependents_are_found_transitively_in_breadth_first_order(store):
    add(store, "T0001")
    add(store, "T0002", dependencies=["T0001"])
    add(store, "T0003", dependencies=["T0002"])
    add(store, "T0004", dependencies=["T0001"])
    add(store, "T0005")                                                  # unrelated
    assert store.dependent_task_ids("T0001") == ["T0002", "T0004", "T0003"]
    assert store.dependent_task_ids("T0002") == ["T0003"]
    assert store.dependent_task_ids("T0005") == []


def test_closed_dependents_are_skipped_and_stop_the_walk(store):
    add(store, "T0001")
    add(store, "T0002", dependencies=["T0001"], status="COMPLETED")
    add(store, "T0003", dependencies=["T0002"])                          # waits for T0002 only, which is done
    add(store, "T0004", dependencies=["T0001"], status="CANCELLED")
    add(store, "T0005", dependencies=["T0001"])
    assert store.dependent_task_ids("T0001") == ["T0005"]


# ============================================================================ endpoint: complete
def test_complete_marks_done_and_removes_future_blocks(client):
    first = chat(client, "Ôn chương 1 Vật lý 3 tiếng trước 23h tối nay")
    booked = [b["block_id"] for b in first["schedule_result"]["scheduled_blocks"]]
    response = complete(client, "T0001")
    assert response.status_code == 200
    data = response.json()
    assert (data["action"], data["done"], data["task_ids"]) == ("complete", True, ["T0001"])
    assert sorted(data["removed_block_ids"]) == sorted(booked)
    assert data["tasks"][0]["status"] == "COMPLETED"
    assert week(client)["blocks"] == [] and statuses(client) == {"T0001": "COMPLETED"}


def test_complete_keeps_blocks_that_are_already_past(client):
    chat(client, "Ôn chương 1 Vật lý 3 tiếng trước 23h tối nay")
    blocks = week(client)["blocks"]
    after_first = datetime.fromisoformat(blocks[0]["end_time"])               # the first session is over
    data = complete(client, "T0001", now=after_first.isoformat()).json()
    remaining = [b["block_id"] for b in week(client)["blocks"]]
    assert remaining == [blocks[0]["block_id"]]
    assert data["removed_block_ids"] == [b["block_id"] for b in blocks[1:]]


def test_complete_unknown_or_closed_task(client):
    assert complete(client, "T9999").status_code == 404
    chat(client, "Ôn chương 1 Vật lý 3 tiếng trước 23h tối nay")
    assert complete(client, "T0001").status_code == 200
    assert complete(client, "T0001").status_code == 409
    assert cancel(client, "T0001").status_code == 409


# ============================================================================== endpoint: cancel
def test_cancel_without_dependents_is_immediate(client):
    chat(client, "Ôn chương 1 Vật lý 3 tiếng trước 23h tối nay")
    data = cancel(client, "T0001").json()
    assert (data["done"], data["requires_confirmation"], data["task_ids"]) == (True, False, ["T0001"])
    assert data["tasks"][0]["status"] == "CANCELLED" and week(client)["blocks"] == []
    assert cancel(client, "T9999").status_code == 404


def test_cancel_with_dependents_asks_first_then_cancels_the_chain(settings, client):
    big = chat(client, "Viết luận văn chương 1 khoảng 9 tiếng trước 23h Chủ nhật")
    client.post(f"/api/proposals/{big['proposal_id']}/approve", json={"reference_now": NOW_ISO})
    parts = sorted(statuses(client))
    assert len(parts) >= 2

    before = snapshot(settings)
    ask = cancel(client, parts[0]).json()
    assert (ask["done"], ask["requires_confirmation"]) == (False, True)
    assert ask["task_ids"] == parts and ask["removed_block_ids"] == []
    assert snapshot(settings) == before                                       # nothing changed yet

    done = cancel(client, parts[0], confirm=True).json()
    assert done["done"] and done["task_ids"] == parts
    assert set(statuses(client).values()) == {"CANCELLED"} and week(client)["blocks"] == []


def test_cancelling_a_middle_part_only_cascades_forward(client):
    big = chat(client, "Viết luận văn chương 2 khoảng 9 tiếng trước 23h Chủ nhật")
    client.post(f"/api/proposals/{big['proposal_id']}/approve", json={"reference_now": NOW_ISO})
    parts = sorted(statuses(client))
    data = cancel(client, parts[1], confirm=True).json()
    assert data["task_ids"] == parts[1:]
    assert statuses(client)[parts[0]] == "SCHEDULED"


def test_cancel_without_body_is_allowed(tmp_path):
    client = TestClient(create_app(Settings(db_path=tmp_path / "s.db", calendar_path=CALENDAR,
                                            templates_path=TEMPLATES, demo_now=NOW)))
    chat(client, "Ôn chương 1 Vật lý 3 tiếng trước 23h tối nay")
    assert client.post("/api/tasks/T0001/cancel").json()["done"] is True


# =================================================================== freed time is reusable
def test_completing_a_task_frees_time_for_a_new_one(client):
    fill_monday(client)
    complete(client, "T0001")
    res = chat(client, "Ôn chương 3 Vật lý 1 tiếng trước 23h tối nay")
    assert (res["status"], res["committed"]) == ("OK", True)


def test_cancelling_a_task_frees_time_for_a_new_one(client):
    fill_monday(client)
    cancel(client, "T0002")
    res = chat(client, "Ôn chương 3 Vật lý 1 tiếng trước 23h tối nay")
    assert (res["status"], res["committed"]) == ("OK", True)


def test_completed_tasks_leave_the_unfinished_list(client):
    chat(client, "Ôn chương 1 Vật lý 3 tiếng trước 23h tối nay")
    chat(client, "Làm lab Mạng 2 tiếng trước 23h thứ Tư")
    complete(client, "T0001")
    listing = chat(client, "Cho mình xem các việc chưa làm tuần này")
    assert [t["task_id"] for t in listing["query_result"]["tasks"]] == ["T0002"]


# ======================================================================= edit = cancel + form
def test_edit_is_cancel_then_manual_form_with_the_old_data(client):
    chat(client, "Làm lab Mạng 2 tiếng trước 23h thứ Tư")
    old = cancel(client, "T0001").json()["tasks"][0]
    form_row = {k: old[k] for k in ("title", "estimated_minutes", "deadline", "importance", "is_splittable")}
    form_row["estimated_minutes"] = 90                                         # the user's correction
    res = client.post("/api/tasks/manual", json={"reference_now": NOW_ISO, "tasks": [form_row]}).json()
    assert res["committed"] and res["extracted_tasks"][0]["task_id"] == "T0002"
    assert statuses(client) == {"T0001": "CANCELLED", "T0002": "SCHEDULED"}
    assert sum(b["duration_minutes"] for b in week(client)["blocks"]) == 90

"""
Tests for the Gemini path of src/capabilities/llm_decomposer.py WITHOUT network access:
a fake `genai` client returns valid JSON, malformed JSON or raises a timeout.

Checks the UC11 contract (Step 4):
  * timeout / network error -> no retry, rule-based parser, parser="rules_after_llm_failure"
  * malformed JSON          -> exactly one retry, then parser="llm_schema_failure"
  * valid JSON              -> keys/depends_on mapped to task ids, unknown keys dropped

Run:  python -m pytest tests/test_llm_fallback.py -v
"""

from __future__ import annotations

import json
import sys
from datetime import datetime
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

import pytest

REPO_ROOT = Path(__file__).resolve().parents[1]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

import src.capabilities.llm_decomposer as llm  # noqa: E402

NOW = datetime(2026, 10, 26, 8, 0)


class FakeGenai:
    """Records calls; `behaviour` is 'timeout', 'network', 'malformed' or a JSON string to return."""

    def __init__(self, behaviour: str):
        self.behaviour = behaviour
        self.calls = 0
        self.Client = lambda *a, **k: SimpleNamespace(models=SimpleNamespace(generate_content=self._generate))

    def _generate(self, *_a, **_k):
        self.calls += 1
        if self.behaviour == "timeout":
            raise TimeoutError("simulated > 5 s")
        if self.behaviour == "network":
            raise ConnectionError("simulated network failure")
        if self.behaviour == "malformed":
            return SimpleNamespace(text='{"tasks": [{"title": "Broken", "deadline_iso": ')
        return SimpleNamespace(text=self.behaviour)


@pytest.fixture
def fake_llm(monkeypatch):
    def install(behaviour: str) -> FakeGenai:
        fake = FakeGenai(behaviour)
        monkeypatch.setattr(llm, "genai", fake, raising=False)
        monkeypatch.setattr(llm, "types", mock.MagicMock(), raising=False)
        monkeypatch.setattr(llm, "GENAI_AVAILABLE", True)
        monkeypatch.setenv("GEMINI_API_KEY", "test-key")
        return fake

    return install


def test_offline_configuration_is_not_a_fallback(monkeypatch):
    monkeypatch.setattr(llm, "GENAI_AVAILABLE", False)
    result = llm.parse_request("Làm lab OOP 2 tiếng trước thứ Năm", NOW)
    assert result.parser == "rules_offline"
    assert result.fallback_mode_active is False
    assert result.tasks[0].estimated_minutes == 120


@pytest.mark.parametrize("behaviour", ["timeout", "network"])
def test_timeout_or_network_error_uses_rules_without_retry(fake_llm, behaviour):
    fake = fake_llm(behaviour)
    result = llm.parse_request("Làm bài tập Đại số 3h hạn 30/10 ưu tiên cao.", NOW)

    assert fake.calls == 1                            # no retry: a second call would break the 5 s target
    assert result.parser == "rules_after_llm_failure"
    assert result.fallback_mode_active is True
    assert result.failure_detail.startswith("timeout" if behaviour == "timeout" else "unavailable")
    task = result.tasks[0]
    assert (task.estimated_minutes, task.deadline, task.importance) == (180, datetime(2026, 10, 30, 23, 59), 4)


def test_malformed_json_is_retried_once_then_reported(fake_llm):
    fake = fake_llm("malformed")
    result = llm.parse_request("Hôm nào rảnh xếp đỡ mình mấy tiếng ôn con trỏ nhé", NOW)

    assert fake.calls == 2
    assert result.parser == "llm_schema_failure"
    assert result.fallback_mode_active is True


def test_schema_violation_counts_as_malformed(fake_llm):
    fake = fake_llm(json.dumps({"intent": "ADD_TASK", "tasks": [{"key": "T1", "title": "X", "importance": 9}]}))
    result = llm.parse_request("Làm X 1 tiếng", NOW)
    assert fake.calls == 2 and result.parser == "llm_schema_failure"


def test_valid_llm_json_maps_keys_dependencies_and_rules(fake_llm):
    payload = {
        "intent": "ADD_TASK",
        "tasks": [
            {"key": "T1", "title": "Thiết kế CSDL", "estimated_minutes": 60, "importance": 3,
             "deadline_iso": "2026-10-31T23:00:00", "is_splittable": True, "depends_on": []},
            {"key": "T2", "title": "Viết API", "estimated_minutes": 180, "importance": 4,
             "deadline_iso": "2026-10-31T23:00:00", "is_splittable": True, "depends_on": ["T1", "T9", "T2"]},
        ],
    }
    fake = fake_llm(json.dumps(payload, ensure_ascii=False))
    result = llm.parse_request("(text does not matter for the fake client)", NOW)

    assert fake.calls == 1 and result.parser == "llm" and not result.fallback_mode_active
    t1, t2 = result.tasks
    assert t2.dependencies == [t1.task_id]           # unknown key T9 and self-reference dropped
    assert t1.is_splittable is False                  # 60 min -> one sitting, even if the LLM said True
    assert t2.deadline == datetime(2026, 10, 31, 23, 0)


def test_query_intent_from_llm_is_kept(fake_llm):
    fake_llm(json.dumps({"intent": "QUERY_SCHEDULE", "tasks": []}))
    result = llm.parse_request("Tuần này mình còn trống buổi nào?", NOW)
    assert result.intent == "QUERY_SCHEDULE" and result.tasks == []


def test_prompt_has_vietnamese_date_table_and_no_benchmark_sentence():
    prompt = llm._build_extraction_instruction(NOW)
    assert "Thứ Năm (Thursday) = 2026-10-29" in prompt
    assert "Chủ nhật (Sunday) = 2026-11-08" in prompt          # next week row
    assert "Today / hôm nay / tối nay: 2026-10-26" in prompt

    bench = json.loads((REPO_ROOT / "evaluation" / "benchmark_cases.json").read_text(encoding="utf-8"))
    for case in bench["test_cases"]:
        assert case["user_input"] not in prompt, case["case_id"]   # few-shot must not leak test answers


def test_backward_compatible_wrapper_returns_tasks(monkeypatch):
    monkeypatch.setattr(llm, "GENAI_AVAILABLE", False)
    tasks = llm.parse_user_request("Finish lab (60 mins) by tomorrow at 17:00", NOW)
    assert tasks[0].estimated_minutes == 60

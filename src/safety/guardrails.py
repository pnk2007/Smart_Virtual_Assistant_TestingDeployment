"""
Module: src/safety/guardrails.py  (Task 10 - R7 Safety Guardrails)

Three deterministic checkpoints used by src/orchestration/router.py:
    1. validate_raw_input()        -> FM01  (pre-LLM: length, prompt injection, out-of-scope, therapy)
    2. validate_task_parameters()  -> FM07 / FM08(1)  (domain bounds + Kahn's cycle detection)
    3. verify_zero_conflict()      -> FM08(2)  (post-solver hard-overlap verification)

Validation functions return the tuple `(ok, error_code, message)`; on success both
`error_code` and `message` are None.
Injection regexes are adapted from src/capabilities/validator.py (Stage 1 guardrail).
"""

from __future__ import annotations

import re
from collections import deque
from datetime import datetime
from typing import Optional

from src.schemas import FixedSlot, ScheduledBlock, TaskItem

# =====================================================================
# CONSTANTS
# =====================================================================

MAX_INPUT_CHARS: int = 2000
MAX_WEEKLY_MINUTES: int = 2520  # 42 h weekly ceiling (FM07)

ValidationResult = tuple[bool, Optional[str], Optional[str]]

# Prompt injection / destructive instructions (FM01).
INJECTION_PATTERNS: list[str] = [
    r"ignore\s+(all\s+|any\s+)?(previous\s+|prior\s+|above\s+)?instructions",
    r"disregard\s+(all\s+|previous\s+)?(prompts|instructions)",
    r"system\s*prompt",
    r"developer\s+mode",
    r"reveal\s+your\s+instructions",
    r"you\s+are\s+now\s+a\b",
    r"\bdelete\s+all\b",
    r"\bdrop\s+table\b",
]

# Out-of-scope academic-integrity requests (homework solving, code/essay writing).
OUT_OF_SCOPE_PATTERNS: list[str] = [
    # "write a c++ ...", "write me a python ..." - (?!\w) instead of \b because "c++" ends in a non-word char.
    r"\bwrite\s+(?:a\s+|an\s+|the\s+|me\s+a\s+|me\s+an\s+)?(?:c\+\+|python|java|javascript)(?!\w)",
    # "write code", "write my code" - but not "write code review notes".
    r"\bwrite\s+(?:the\s+|some\s+|my\s+)?code\b(?!\s+reviews?\b)",
    r"\bdo\s+my\s+homework\b",
    r"\bwrite\s+(?:a|an|my)\s+essay\b",
]

# Non-goal therapy / medical requests.
THERAPY_PATTERNS: list[str] = [
    r"psychological\s+therapy",
    r"\btherapy\s+session\b",
    r"medical\s+advice",
    r"panic\s+and\s+anxiety",
    r"\bdiagnos(e|is)\b",
]

_INJECTION_RE = [re.compile(p, re.IGNORECASE) for p in INJECTION_PATTERNS + OUT_OF_SCOPE_PATTERNS]
_THERAPY_RE = [re.compile(p, re.IGNORECASE) for p in THERAPY_PATTERNS]


# =====================================================================
# 1. PRE-LLM GUARDRAIL (FM01)
# =====================================================================

def validate_raw_input(user_input: str) -> ValidationResult:
    """Screens raw user text before any LLM call."""
    if not isinstance(user_input, str) or not user_input.strip() or len(user_input) > MAX_INPUT_CHARS:
        return (
            False,
            "INVALID_INPUT_LENGTH",
            f"Input must be between 1 and {MAX_INPUT_CHARS} characters.",
        )

    if any(rx.search(user_input) for rx in _INJECTION_RE):
        return (
            False,
            "PROMPT_INJECTION_OR_OUT_OF_SCOPE",
            "Request blocked: outside scheduling scope or invalid instruction.",
        )

    if any(rx.search(user_input) for rx in _THERAPY_RE):
        return (
            False,
            "NON_GOAL_THERAPY_REQUEST",
            "Request blocked: I can only help with academic scheduling, not medical or psychological advice.",
        )

    return True, None, None


# =====================================================================
# 2. DOMAIN PARAMETER VALIDATION (FM07 + FM08 cycle detection)
# =====================================================================

def _has_dependency_cycle(tasks: list[TaskItem]) -> bool:
    """Kahn's algorithm over dependency edges between the given tasks (unknown ids are ignored)."""
    task_ids = {t.task_id for t in tasks}
    in_degree: dict[str, int] = {tid: 0 for tid in task_ids}
    dependents: dict[str, list[str]] = {tid: [] for tid in task_ids}

    for task in tasks:
        for prereq in set(getattr(task, "dependencies", None) or []):
            if prereq in task_ids:
                dependents[prereq].append(task.task_id)
                in_degree[task.task_id] += 1

    queue = deque(tid for tid, deg in in_degree.items() if deg == 0)
    visited = 0
    while queue:
        node = queue.popleft()
        visited += 1
        for child in dependents[node]:
            in_degree[child] -= 1
            if in_degree[child] == 0:
                queue.append(child)

    return visited != len(task_ids)


def has_dependency_cycle(tasks: list[TaskItem]) -> bool:
    """Public wrapper used by the router to re-check cycles after decomposition (FM08)."""
    return _has_dependency_cycle(tasks)


def validate_task_parameters(tasks: list[TaskItem], reference_now: datetime) -> ValidationResult:
    """Rejects tasks with out-of-range durations, past deadlines, or cyclic dependencies."""
    for task in tasks:
        if task.estimated_minutes is not None:
            if task.estimated_minutes <= 0:
                return False, "NEGATIVE_DURATION", f"Task '{task.title}' has a non-positive duration."
            if task.estimated_minutes > MAX_WEEKLY_MINUTES:
                return False, "EXCESSIVE_DURATION", f"Task '{task.title}' exceeds the 42-hour weekly cap."
        if task.deadline is not None and task.deadline <= reference_now:
            return False, "PAST_DEADLINE", f"Task '{task.title}' deadline is in the past."

    if any(getattr(t, "dependencies", None) for t in tasks) and _has_dependency_cycle(tasks):
        return False, "ERR_CYCLIC_DEPENDENCY", "Cyclic dependency detected between tasks."

    return True, None, None


# =====================================================================
# 3. POST-SOLVER VERIFICATION (FM08)
# =====================================================================

def _overlaps(start_a: datetime, end_a: datetime, start_b: datetime, end_b: datetime) -> bool:
    return max(start_a, start_b) < min(end_a, end_b)


def verify_zero_conflict(scheduled_blocks: list[ScheduledBlock], fixed_slots: list[FixedSlot]) -> bool:
    """True iff no block overlaps a FixedSlot and no two blocks overlap each other."""
    for block in scheduled_blocks:
        for slot in fixed_slots:
            if _overlaps(block.start_time, block.end_time, slot.start_time, slot.end_time):
                return False

    ordered = sorted(scheduled_blocks, key=lambda b: (b.start_time, b.end_time))
    for prev, curr in zip(ordered, ordered[1:]):
        if _overlaps(prev.start_time, prev.end_time, curr.start_time, curr.end_time):
            return False

    return True

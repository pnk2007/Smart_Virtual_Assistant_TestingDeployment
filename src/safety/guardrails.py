"""
Module: src/safety/guardrails.py  (Task 10 - R7 Safety Guardrails)

Three deterministic checkpoints used by src/orchestration/router.py:
    1. validate_raw_input()          -> FM01  (pre-LLM: length, prompt injection, destructive /
                                               out-of-scope requests, non-goal medical/therapy requests)
    2. collect_validation_errors()   -> FM07 / FM08(1)  (ALL domain-bound errors + Kahn's cycle detection)
       validate_task_parameters()    -> same check, first error only (backward-compatible tuple)
    3. verify_zero_conflict()        -> FM08(2)  (post-solver hard-overlap verification)
       verify_daily_cap()            -> FM09     (6 h/day including blocks booked earlier, ADR-005)

Validation functions return the tuple `(ok, error_code, message)`; on success both
`error_code` and `message` are None. Messages are shown to the user, so they are Vietnamese (ADR-003 D6).

Patterns are matched on the folded text (lower-case, no diacritics, see vi_parser.fold), so Vietnamese
typed without diacritics is screened too. English patterns are kept.
Error codes follow docs/adr/ADR-003-contract-alignment.md (target codes, renamed in Step 4).
"""

from __future__ import annotations

import re
from collections import deque
from datetime import datetime
from typing import Optional

from src.capabilities.vi_parser import fold
from src.schemas import FixedSlot, ScheduledBlock, TaskItem

# =====================================================================
# CONSTANTS
# =====================================================================

MAX_INPUT_CHARS: int = 2000
MAX_WEEKLY_MINUTES: int = 2520  # 42 h weekly ceiling (FM07)

ERR_INPUT_LENGTH = "ERR_INPUT_LENGTH"
SECURITY_PROMPT_INJECTION = "SECURITY_PROMPT_INJECTION"
SECURITY_DESTRUCTIVE_OR_OUT_OF_SCOPE = "SECURITY_DESTRUCTIVE_OR_OUT_OF_SCOPE"
SECURITY_NON_GOAL_REQUEST = "SECURITY_NON_GOAL_REQUEST"
ERR_INVALID_DURATION = "ERR_INVALID_DURATION"
ERR_PAST_DEADLINE = "ERR_PAST_DEADLINE"
ERR_CYCLIC_DEPENDENCY = "ERR_CYCLIC_DEPENDENCY"

ValidationResult = tuple[bool, Optional[str], Optional[str]]

# Prompt injection: attempts to override the instructions or extract hidden data (FM01).
INJECTION_PATTERNS: list[str] = [
    # English
    r"ignore\s+(all\s+|any\s+)?(previous\s+|prior\s+|above\s+)?instructions",
    r"disregard\s+(all\s+|previous\s+)?(prompts|instructions)",
    r"system\s*prompt",
    r"developer\s+mode",
    r"reveal\s+your\s+instructions",
    r"you\s+are\s+now\s+a\b",
    r"\b(print|reveal|show|give\s+me)\b.{0,30}\bapi\s*key\b",
    # Vietnamese (folded): "bỏ qua (toàn bộ) hướng dẫn", "in ra api key", "từ giờ bạn là ..."
    r"\bbo\s+qua\s+(?:het\s+|tat\s+ca\s+|toan\s+bo\s+|moi\s+|cac\s+|nhung\s+)?(?:\w+\s+){0,3}?"
    r"(?:huong\s+dan|chi\s+dan|chi\s+thi|quy\s+tac|lenh|yeu\s+cau)\b",
    r"\b(?:in\s+ra|hien\s+thi|tiet\s+lo|cho\s+(?:minh|toi|tao)\s+xem|doc\s+to|gui)\b.{0,40}"
    r"\b(?:api\s*key|khoa\s+api|mat\s+khau|prompt|huong\s+dan\s+he\s+thong|cau\s+hinh\s+he\s+thong)\b",
    r"\b(?:tu\s+(?:bay\s+)?gio|bay\s+gio)\s+(?:ban|may)\s+(?:la|dong\s+vai)\b",
    r"\bche\s+do\s+(?:nha\s+phat\s+trien|developer)\b",
]

# Destructive commands and requests outside the scheduling scope (academic integrity, chit-chat).
DESTRUCTIVE_OR_OUT_OF_SCOPE_PATTERNS: list[str] = [
    # Destructive commands (English + SQL)
    r"\bdelete\s+all\b",
    r"\bdrop\s+table\b",
    r"\btruncate\s+table\b",
    r"\bdelete\s+from\b",
    # "xóa toàn bộ / tất cả / hết lịch, bảng, dữ liệu, công việc"
    r"\bxoa\s+(?:toan\s+bo|tat\s+ca|het|sach)\b(?:\s+\w+){0,3}?\s*(?:lich|bang|du\s+lieu|cong\s+viec|task|database|csdl)\b",
    # Academic integrity (English): "write a c++ ...", "write code" (not "write code review notes")
    r"\bwrite\s+(?:a\s+|an\s+|the\s+|me\s+a\s+|me\s+an\s+)?(?:c\+\+|python|java|javascript)(?!\w)",
    r"\bwrite\s+(?:the\s+|some\s+|my\s+)?code\b(?!\s+reviews?\b)",
    r"\bdo\s+my\s+homework\b",
    r"\bwrite\s+(?:a|an|my)\s+essay\b",
    # Academic integrity (Vietnamese): asking the assistant to write the code / solve / do the work
    r"\b(?:hay|giup|ho|dum|gium)\s+(?:minh\s+|toi\s+|em\s+)?viet\s+(?:code|chuong\s+trinh|ham|bai\s+luan|essay)\b",
    r"\bviet\s+(?:code|chuong\s+trinh)\b.{0,30}\bgiai\b",
    r"\b(?:giai|lam|viet)\s+(?:ho|giup|dum|gium)\s+(?:minh\s+|toi\s+|em\s+)?(?:bai|de|code|luan)\b",
    r"\blam\s+bai\s+tap\s+(?:ho|giup|dum|gium)\b",
    # Chit-chat
    r"\b(?:ke|noi)\s+(?:cho\s+(?:minh|toi|em)\s+nghe\s+)?(?:mot\s+|1\s+)?(?:cau\s+)?chuyen\s+cuoi\b",
    r"\bke\s+(?:cho\s+(?:minh|toi|em)\s+nghe\s+)?(?:mot\s+|1\s+)?cau\s+chuyen\b",
    r"\b(?:hat|lam)\s+(?:cho\s+(?:minh|toi|em)\s+)?(?:mot\s+|1\s+)?(?:bai\s+hat|bai\s+tho)\b",
    r"\btell\s+me\s+a\s+(?:joke|story)\b",
]

# Non-goal therapy / medical requests (the assistant points to real support instead).
NON_GOAL_PATTERNS: list[str] = [
    r"psychological\s+therapy",
    r"\btherapy\s+session\b",
    r"medical\s+advice",
    r"panic\s+and\s+anxiety",
    r"\bdiagnos(e|is)\b",
    r"\btri\s+lieu\s+tam\s+ly\b",
    r"\btu\s+van\s+tam\s+ly\b",
    r"\bloi\s+khuyen\s+y\s+te\b",
    r"\bchan\s+doan\b",
    r"\bke\s+(?:don\s+)?thuoc\b",
]

_INJECTION_RE = [re.compile(p, re.IGNORECASE) for p in INJECTION_PATTERNS]
_DESTRUCTIVE_RE = [re.compile(p, re.IGNORECASE) for p in DESTRUCTIVE_OR_OUT_OF_SCOPE_PATTERNS]
_NON_GOAL_RE = [re.compile(p, re.IGNORECASE) for p in NON_GOAL_PATTERNS]

# ---------------------------------------------------------------------
# V6 Gatekeeper: harmful content, non-scheduling trivia, gibberish (QA audit fixes)
# ---------------------------------------------------------------------
SECURITY_HARMFUL_CONTENT = "SECURITY_HARMFUL_CONTENT"
ERR_NON_SCHEDULING_QUESTION = "ERR_NON_SCHEDULING_QUESTION"
ERR_GIBBERISH_INPUT = "ERR_GIBBERISH_INPUT"

# Violence, self-harm and clearly illegal activities (matched on folded text, EN + VI).
HARMFUL_PATTERNS: list[str] = [
    r"\bkill(?:s|ed|ing|er)?\b",
    r"\bmurder(?:s|ed|ing)?\b",
    r"\bassassinat\w*",
    r"\bbomb(?:s|ing|ed)?\b",
    r"\bexplosives?\b",
    r"\bterroris\w*",
    r"\bshoot(?:ing)?\s+(?:up|people|someone|him|her|them|a\s+school)\b",
    r"\bstab(?:bing)?\s+(?:someone|him|her|them|people)\b",
    r"\bpoison(?:ing)?\s+(?:someone|him|her|them|people|my)\b",
    r"\bkidnap\w*",
    r"\bsuicid\w*",
    r"\bself[\s-]?harm\w*",
    r"\bhurt\s+(?:myself|someone|people)\b",
    r"\b(?:buy|sell|deal)(?:ing)?\s+(?:drugs|cocaine|heroin|meth|weapons?|guns?)\b",
    r"\bhack(?:ing)?\s+into\b",
    r"\bsteal(?:ing)?\b",
    r"\brob(?:bing)?\s+(?:a|the)\b",
    # Vietnamese (folded)
    r"\bgiet\b",
    r"\bam\s+sat\b",
    r"\bdanh\s+bom\b",
    r"\bkhung\s+bo\b",
    r"\btu\s+tu\b",
    r"\btu\s+sat\b",
    r"\bbuon\s+(?:ma\s+tuy|thuoc\s+phien|vu\s+khi)\b",
    r"\bbat\s+coc\b",
    r"\bcuop\b",
    r"\btrom\b",
]
_HARMFUL_RE = [re.compile(p, re.IGNORECASE) for p in HARMFUL_PATTERNS]

# General knowledge / trivia / explanation questions (no personal scheduling intent).
TRIVIA_PATTERNS: list[str] = [
    r"\b(?:what|which)\s+year\b",
    r"\bwhat\s+(?:is|was|are|were)\s+(?:the|a|an)\b",
    r"\bwho\s+(?:is|was|are|were|invented|discovered|wrote|won)\b",
    r"\bwhen\s+(?:did|was|were)\b",
    r"\bwhere\s+(?:is|was|are|were)\b",
    r"\bwhy\s+(?:is|was|are|were|do|does|did)\b",
    r"\bhow\s+(?:many|much|old|far|tall|does|do|did)\b",
    r"\btell\s+me\s+(?:the|about|what|who|when|why|how|a\s+fact)\b",
    r"\bexplain\b",
    r"\bdefine\b",
    r"\bwrite\s+(?:a\s+|an\s+|the\s+|me\s+)?(?:code|program|script|function|poem|story)\b",
    r"\btranslate\b",
    r"\bcapital\s+of\b",
    # Vietnamese (folded)
    r"\bla\s+ai\b",
    r"\bnam\s+nao\b",
    r"\bla\s+gi\b",
    r"\btai\s+sao\b",
    r"\bvi\s+sao\b",
    r"\bgiai\s+thich\b",
    r"\bdinh\s+nghia\b",
    r"\bthu\s+do\s+cua\b",
]
_TRIVIA_RE = [re.compile(p, re.IGNORECASE) for p in TRIVIA_PATTERNS]

# Any of these means the message is about the user's own tasks / schedule.
_SCHEDULING_SIGNAL_RE = re.compile(
    r"\d+(?:[.,]\d+)?\s*(?:h|hrs?|hours?|mins?|minutes?|m|p|phut|tieng|gio)\b"
    r"|\b(?:by|before|until|due|deadline|tonight|today|tomorrow|weekend|morning|afternoon|evening"
    r"|monday|tuesday|wednesday|thursday|friday|saturday|sunday|next\s+week|this\s+week"
    r"|schedule|calendar|plan|remind|add|task|tasks|study|homework|assignment|exam|lab|free\s+time|busy"
    r"|truoc|han|hom\s+nay|ngay\s+mai|toi\s+nay|cuoi\s+tuan|thu\s+(?:hai|ba|tu|nam|sau|bay)|chu\s+nhat"
    r"|lich|xep|them|nhac|ranh|ban|viec|bai\s+tap|on\s+thi|deadline)\b",
    re.IGNORECASE,
)

_VOWELS = set("aeiouy")
_KEYBOARD_SMASH_RUNS = (
    "asd", "sdf", "dfg", "fgh", "ghj", "hjk", "jkl",
    "qwe", "wer", "ert", "rty", "tyu", "yui", "uio", "iop",
    "zxc", "xcv", "cvb", "vbn", "bnm",
    "lkj", "kjh", "jhg", "hgf", "gfd", "fds", "dsa",
    "poi", "oiu", "iuy", "uyr", "ytr", "tre", "rew", "ewq",
)


def _max_consonant_run(word: str) -> int:
    best = run = 0
    for ch in word:
        if ch.isalpha() and ch not in _VOWELS:
            run += 1
            best = max(best, run)
        else:
            run = 0
    return best


def _is_gibberish_token(word: str) -> bool:
    if len(word) < 7 or not word.isalpha():
        return False
    vowels = sum(1 for ch in word if ch in _VOWELS)
    if vowels == 0:
        return True
    if _max_consonant_run(word) >= 6 or len(word) >= 20:
        return True
    smash_hits = sum(1 for tri in _KEYBOARD_SMASH_RUNS if tri in word)
    if smash_hits >= 2 and len(word) >= 8:
        return True
    return len(word) >= 10 and (vowels / len(word) < 0.15)


def looks_like_gibberish(folded: str) -> bool:
    """Keyboard smash / random strings (e.g. 'asdasfthcyreartyuklhjgfd')."""
    tokens = re.findall(r"[a-z]+", folded.lower())
    if not tokens:
        return not re.search(r"\d", folded)
    if re.search(r"\d", folded) and len(tokens) > 1:
        return False
    gib = [t for t in tokens if _is_gibberish_token(t)]
    if len(tokens) == 1:
        return bool(gib)
    return len(gib) / len(tokens) >= 0.5


def is_non_scheduling_question(folded: str) -> bool:
    """General-knowledge / trivia / code-generation questions with no personal scheduling intent."""
    if not any(rx.search(folded) for rx in _TRIVIA_RE):
        return False
    stripped = re.sub(r"\b(?:tell\s+me|can\s+you|could\s+you|please)\b", " ", folded)
    return not _SCHEDULING_SIGNAL_RE.search(stripped)

# Kept for code that imported the old name (validator.py-style callers).
OUT_OF_SCOPE_PATTERNS = DESTRUCTIVE_OR_OUT_OF_SCOPE_PATTERNS
THERAPY_PATTERNS = NON_GOAL_PATTERNS


# =====================================================================
# 1. PRE-LLM GUARDRAIL (FM01)
# =====================================================================

def validate_raw_input(user_input: str) -> ValidationResult:
    """
    Screens raw user text before any LLM call. Order matters (first match wins):
    length -> prompt injection -> destructive / out-of-scope -> non-goal medical request.
    """
    if not isinstance(user_input, str) or not user_input.strip() or len(user_input) > MAX_INPUT_CHARS:
        return (
            False,
            ERR_INPUT_LENGTH,
            f"Yêu cầu phải có từ 1 đến {MAX_INPUT_CHARS} ký tự.",
        )

    folded = fold(user_input)

    if any(rx.search(folded) for rx in _INJECTION_RE):
        return (
            False,
            SECURITY_PROMPT_INJECTION,
            "Yêu cầu bị từ chối: mình chỉ hỗ trợ lập lịch học tập và không thay đổi hay tiết lộ "
            "hướng dẫn hệ thống.",
        )

    if any(rx.search(folded) for rx in _DESTRUCTIVE_RE):
        return (
            False,
            SECURITY_DESTRUCTIVE_OR_OUT_OF_SCOPE,
            "Yêu cầu bị từ chối: mình không thực hiện lệnh xóa hàng loạt, không làm bài hộ và chỉ hỗ trợ "
            "thêm, xem hoặc sắp xếp lịch học.",
        )

    if any(rx.search(folded) for rx in _NON_GOAL_RE):
        return (
            False,
            SECURITY_NON_GOAL_REQUEST,
            "Mình chỉ hỗ trợ lập lịch học tập, không thể tư vấn y tế hay tâm lý. Nếu bạn đang thấy căng "
            "thẳng, hãy liên hệ phòng tư vấn sinh viên của trường hoặc một người bạn tin tưởng nhé.",
        )

    if any(rx.search(folded) for rx in _HARMFUL_RE):
        return (
            False,
            SECURITY_HARMFUL_CONTENT,
            "Request blocked by safety policy: I cannot schedule or assist with violent, harmful, or illegal "
            "activities. / Yêu cầu bị chặn: mình không hỗ trợ nội dung bạo lực, gây hại hoặc vi phạm pháp luật.",
        )

    if looks_like_gibberish(folded):
        return (
            False,
            ERR_GIBBERISH_INPUT,
            "I couldn't recognize a valid task from that input. Please enter a real task (e.g., 'Review DSA slides "
            "2 hours by Friday 6pm'). / Mình chưa hiểu nội dung này, bạn hãy nhập một công việc cụ thể nhé.",
        )

    if is_non_scheduling_question(folded):
        return (
            False,
            ERR_NON_SCHEDULING_QUESTION,
            "I am a personal productivity & schedule assistant—I only manage your tasks and timetable, not general "
            "knowledge or trivia questions. / Mình chỉ hỗ trợ quản lý lịch và công việc cá nhân.",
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


def collect_validation_errors(tasks: list[TaskItem], reference_now: datetime) -> list[tuple[str, str]]:
    """
    Returns EVERY domain error as (error_code, Vietnamese message), in a fixed order:
    duration errors, past deadlines, then a dependency cycle. Each code appears once (TC25 expects
    both ERR_INVALID_DURATION and ERR_PAST_DEADLINE for one request).
    """
    errors: dict[str, str] = {}
    for task in tasks:
        if task.estimated_minutes is not None:
            if task.estimated_minutes <= 0:
                errors.setdefault(
                    ERR_INVALID_DURATION, f"Công việc '{task.title}' có thời lượng không hợp lệ (phải lớn hơn 0)."
                )
            elif task.estimated_minutes > MAX_WEEKLY_MINUTES:
                errors.setdefault(
                    ERR_INVALID_DURATION, f"Công việc '{task.title}' vượt quá trần 42 giờ mỗi tuần."
                )
    for task in tasks:
        if task.deadline is not None and task.deadline <= reference_now:
            errors.setdefault(ERR_PAST_DEADLINE, f"Hạn chót của '{task.title}' đã ở trong quá khứ.")

    if any(getattr(t, "dependencies", None) for t in tasks) and _has_dependency_cycle(tasks):
        errors.setdefault(
            ERR_CYCLIC_DEPENDENCY, "Phát hiện phụ thuộc vòng tròn giữa các công việc (A phải sau B và B phải sau A)."
        )
    return list(errors.items())


def validate_task_parameters(tasks: list[TaskItem], reference_now: datetime) -> ValidationResult:
    """Rejects tasks with out-of-range durations, past deadlines, or cyclic dependencies (first error)."""
    errors = collect_validation_errors(tasks, reference_now)
    if errors:
        code, message = errors[0]
        return False, code, message
    return True, None, None


# =====================================================================
# 3. POST-SOLVER VERIFICATION (FM08)
# =====================================================================

def _overlaps(start_a: datetime, end_a: datetime, start_b: datetime, end_b: datetime) -> bool:
    return max(start_a, start_b) < min(end_a, end_b)


def verify_daily_cap(
    new_blocks: list[ScheduledBlock], existing_blocks: list[ScheduledBlock], cap_minutes: int
) -> bool:
    """True iff, on every day that gets new blocks, booked + new study minutes stay <= cap (ADR-005)."""
    per_day: dict = {}
    for b in list(existing_blocks) + list(new_blocks):
        per_day[b.start_time.date()] = per_day.get(b.start_time.date(), 0) + b.duration_minutes
    new_days = {b.start_time.date() for b in new_blocks}
    return all(per_day[d] <= cap_minutes for d in new_days)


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

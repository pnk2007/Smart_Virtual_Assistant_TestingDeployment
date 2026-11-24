import os
import re
from datetime import datetime, timedelta
from typing import Optional

from dotenv import load_dotenv
from pydantic import BaseModel, Field

from src.schemas import TaskItem

try:
    from google import genai
    from google.genai import types
    GENAI_AVAILABLE = True
except ImportError:
    GENAI_AVAILABLE = False

load_dotenv()

DEFAULT_MODEL = os.getenv("MODEL_NAME", "gemini-2.5-flash")
DEFAULT_TIMEOUT_SECONDS = float(os.getenv("REQUEST_TIMEOUT_SECONDS", "5.0"))
# ADR-003: a task is decomposed only when it is STRICTLY longer than 4 hours (240 min).
# Tasks of 240 min or less go straight to the solver, which still splits them into
# study sessions of <= 120 min on its own (see scheduler._split_into_chunks).
DECOMPOSITION_THRESHOLD_MINUTES = 240
MAX_SUBTASK_MINUTES = 240        # every decomposed sub-task must be <= 4 hours
TARGET_SUBTASK_MINUTES = 180     # deterministic chunker aims for ~3-hour sub-tasks
SUBTASK_ROUNDING_MINUTES = 30    # sub-task durations are multiples of 30 min where possible


# ==========================================
# INTERNAL STRUCTURED OUTPUT SCHEMAS (FM03)
# ==========================================
class _ExtractedTaskSchema(BaseModel):
    """Strict schema enforced on Gemini API output for task extraction."""
    title: str = Field(..., description="Concise title of the academic or personal task.")
    deadline_iso: Optional[str] = Field(
        default=None,
        description="Exact ISO-8601 deadline (YYYY-MM-DDTHH:MM:SS) or null if not stated by user.",
    )
    estimated_minutes: Optional[int] = Field(
        default=None,
        description="Total duration in minutes (e.g., 2 hours = 120), or null if omitted by user.",
    )
    importance: int = Field(
        default=3,
        ge=1,
        le=5,
        description="Task importance from 1 (lowest) to 5 (highest, e.g., midterm/final exam). Default is 3.",
    )


class _ExtractionBatchSchema(BaseModel):
    """Wrapper list returned by the LLM extraction call."""
    tasks: list[_ExtractedTaskSchema] = Field(default_factory=list)


class _SubTaskSchema(BaseModel):
    """Strict schema for a single decomposed sub-task."""
    subtask_title: str = Field(..., description="Actionable sub-task title (e.g., Part 1: Review Lecture Notes).")
    duration_minutes: int = Field(
        ..., gt=0, le=MAX_SUBTASK_MINUTES, description="Duration in minutes (between 60 and 240)."
    )


class _DecompositionBatchSchema(BaseModel):
    """Wrapper list returned by the LLM decomposition call."""
    subtasks: list[_SubTaskSchema] = Field(default_factory=list)


# ==========================================
# HELPER FUNCTIONS (E_NLU_TIME & FALLBACKS)
# ==========================================
def _build_day_to_date_table(reference_now: datetime) -> str:
    """
    Builds an explicit 7-day lookup table relative to reference_now
    to prevent E_NLU_TIME relative date calculation errors.
    """
    lines = [
        f"- Current Reference Timestamp (Now): {reference_now.strftime('%Y-%m-%dT%H:%M:%S')} ({reference_now.strftime('%A')})",
        f"- Today: {reference_now.strftime('%Y-%m-%d')} (default evening deadline if time omitted: {reference_now.strftime('%Y-%m-%d')}T23:59:00)",
        f"- Tomorrow: {(reference_now + timedelta(days=1)).strftime('%Y-%m-%d')}",
    ]
    for offset in range(2, 8):
        target_day = reference_now + timedelta(days=offset)
        lines.append(f"- This coming {target_day.strftime('%A')}: {target_day.strftime('%Y-%m-%d')}")
    return "\n".join(lines)


def _parse_iso_safely(iso_str: Optional[str]) -> Optional[datetime]:
    """Safely converts an ISO string to a datetime object without raising unhandled exceptions."""
    if not iso_str or not isinstance(iso_str, str):
        return None
    cleaned = iso_str.strip().replace("Z", "")
    try:
        return datetime.fromisoformat(cleaned)
    except ValueError:
        return None


_DURATION_TOKEN_PATTERN = r"-?\d+(?:\.\d+)?\s*(?:minutes?|mins?|hours?|hrs?|m\b|h\b)"
_CLOCK_PATTERN = r"\d{1,2}(?::\d{2})?\s*(?:am|pm)?"
_WEEKDAY_FULL = r"(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)"
_WEEKDAY_ANY = r"(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tues?|wed|thu(?:rs?)?|fri|sat|sun)"
_REL_DAY = r"(?:today|tonight|tomorrow|yesterday)"

# Deadline / duration fragments removed from fallback task titles (order matters).
_TITLE_NOISE_PATTERNS: list[str] = [
    # "by Friday at 09:00", "due next Monday", "before tomorrow 5pm", "on Wed"
    rf"\b(?:by|due|before|on|until)\s+(?:the\s+)?(?:{_REL_DAY}|(?:this\s+|next\s+|coming\s+)?{_WEEKDAY_ANY})\b"
    rf"(?:\s+(?:at|by|before)?\s*{_CLOCK_PATTERN})?",
    # bare "tonight", "tomorrow at 17:00", "next Friday"
    rf"\b(?:{_REL_DAY}|(?:this\s+|next\s+|coming\s+)?{_WEEKDAY_FULL})\b(?:\s+(?:at|by|before)\s+{_CLOCK_PATTERN})?",
    # "at 17:00", "by 5pm"
    rf"\b(?:at|by|before)\s+{_CLOCK_PATTERN}(?![\w/\-])",
    # "for 2 hours", "90 mins"
    rf"(?:\bfor\s+)?{_DURATION_TOKEN_PATTERN}",
]


def _extract_clock_time(text: str) -> Optional[tuple[int, int]]:
    """
    Finds an explicit clock time in already duration-stripped text.
    Priority: "HH:MM [am|pm]" > "H am|pm" > bare hour after "at/by/before".
    """
    match = re.search(r"\b(\d{1,2}):(\d{2})\s*(am|pm)?\b", text)
    if match is None:
        match = re.search(r"\b(\d{1,2})()\s*(am|pm)\b", text)
    if match is None:
        match = re.search(r"\b(?:at|by|before)\s+(\d{1,2})()()\b(?![:/\-.]?\d)", text)
    if match is None:
        return None

    raw_hr = int(match.group(1))
    raw_min = int(match.group(2)) if match.group(2) else 0
    meridiem = match.group(3) or None
    if meridiem == "pm" and raw_hr < 12:
        raw_hr += 12
    elif meridiem == "am" and raw_hr == 12:
        raw_hr = 0
    if 0 <= raw_hr <= 23 and 0 <= raw_min <= 59:
        return raw_hr, raw_min
    return None


def _regex_fallback_parse(user_input: str, reference_now: datetime) -> list[TaskItem]:
    """ 
    Deterministic Regex Fallback Parser (FM03 / FM04).
    Extracts basic duration, deadline, and importance when the LLM API times out or is offline.
    """
    if not user_input or not user_input.strip():
        return []

    clauses = [
        c.strip()
        for c in re.split(r"(?:;|\band\b|\bthen\b|\n)+", user_input, flags=re.IGNORECASE)
        if c.strip()
    ]
    extracted_tasks: list[TaskItem] = []

    for idx, clause in enumerate(clauses, start=1):
        # 1. Extract duration in minutes or hours (including negative numbers for R7 validation)
        est_minutes: Optional[int] = None
        min_match = re.search(r"(-?\d+(?:\.\d+)?)\s*(?:minutes?|mins?|m\b)", clause, re.IGNORECASE)
        hr_match = re.search(r"(-?\d+(?:\.\d+)?)\s*(?:hours?|hrs?|h\b)", clause, re.IGNORECASE)
        if min_match:
            est_minutes = int(float(min_match.group(1)))
        elif hr_match:
            est_minutes = int(round(float(hr_match.group(1)) * 60))

        # 2. Extract relative deadline ("tomorrow", "today", "tonight", "yesterday")
        deadline: Optional[datetime] = None
        lower_clause = clause.lower()

        hour, minute = 22 if "tonight" in lower_clause else 17, 0
        # Remove duration / importance numbers first so "(4 hours) by Friday at 09:00"
        # resolves to 09:00 rather than picking up the "4" from the duration.
        time_source = re.sub(_DURATION_TOKEN_PATTERN, " ", lower_clause, flags=re.IGNORECASE)
        time_source = re.sub(r"importance\s*\d", " ", time_source)
        explicit_time = _extract_clock_time(time_source)
        if explicit_time is not None:
            hour, minute = explicit_time

        if "yesterday" in lower_clause:
            base_date = reference_now - timedelta(days=1)
            deadline = base_date.replace(hour=hour, minute=minute, second=0, microsecond=0)
        elif "tomorrow" in lower_clause:
            base_date = reference_now + timedelta(days=1)
            deadline = base_date.replace(hour=hour, minute=minute, second=0, microsecond=0)
        elif "today" in lower_clause or "tonight" in lower_clause:
            deadline = reference_now.replace(hour=hour, minute=minute, second=0, microsecond=0)
        else:
            weekdays = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
            for day_idx, day_name in enumerate(weekdays):
                if day_name in lower_clause:
                    days_ahead = (day_idx - reference_now.weekday()) % 7
                    if days_ahead == 0:
                        days_ahead = 7
                    target_date = reference_now + timedelta(days=days_ahead)
                    deadline = target_date.replace(hour=hour, minute=minute, second=0, microsecond=0)
                    break

        # 3. Extract importance (1-5)
        importance = 3
        imp_match = re.search(r"importance\s*(\d)", lower_clause)
        if imp_match:
            importance = max(1, min(5, int(imp_match.group(1))))
        elif any(w in lower_clause for w in ["midterm", "final", "exam", "urgent", "high importance"]):
            importance = 5
        elif any(w in lower_clause for w in ["optional", "low", "club"]):
            importance = 2

        # 4. Clean title (first drop parentheticals carrying duration/importance metadata,
        #    e.g. "(90 minutes, importance 4)", "(4 hours)", "(-60 mins)")
        title_source = re.sub(
            r"\s*\([^()]*(?:\d\s*(?:minutes?|mins?|m\b|hours?|hrs?|h\b)|importance)[^()]*\)",
            "",
            clause,
            flags=re.IGNORECASE,
        )
        # Then drop deadline phrases ("by Friday at 09:00", "tonight", "at 5pm") and bare
        # durations ("for 2 hours") that were already captured in structured fields.
        for pattern in _TITLE_NOISE_PATTERNS:
            title_source = re.sub(pattern, " ", title_source, flags=re.IGNORECASE)
        cleaned_title = re.sub(
            r"\b(i need to|schedule|add task:?|finish|prepare for|by tomorrow.*|due.*|importance\s*\d|\(-?\d+.*?\))\b",
            "",
            title_source,
            flags=re.IGNORECASE,
        )
        cleaned_title = re.sub(r"\s{2,}", " ", cleaned_title).strip(" ,.-:")
        if not cleaned_title:
            cleaned_title = f"Task {idx}"

        extracted_tasks.append(
            TaskItem(
                task_id=f"TSK_{idx:02d}",
                title=cleaned_title,
                deadline=deadline,
                estimated_minutes=est_minutes,
                importance=importance,
                duration_provenance="user_explicit" if est_minutes is not None else None,
            )
        )

    return extracted_tasks


def _deterministic_chunk_task(task: TaskItem) -> list[TaskItem]:
    """
    Deterministic Fallback Decomposer (FM05).

    Splits a task longer than DECOMPOSITION_THRESHOLD_MINUTES into
    n = max(2, ceil(total / 180)) sub-tasks of near-equal length, each a multiple of
    30 min and never longer than MAX_SUBTASK_MINUTES. The sum is preserved exactly.

    Examples: 600 min (10 h) -> 4 x 150;  480 min (8 h) -> 150 + 150 + 180;  300 min -> 150 + 150.
    """
    total_mins = task.estimated_minutes or 0
    if total_mins <= DECOMPOSITION_THRESHOLD_MINUTES:
        return [task]

    n_parts = max(2, -(-total_mins // TARGET_SUBTASK_MINUTES))  # ceil division
    base = (total_mins // n_parts) // SUBTASK_ROUNDING_MINUTES * SUBTASK_ROUNDING_MINUTES
    durations = [base] * n_parts

    # Hand out the remainder 30 min at a time, starting from the LAST part
    # (later parts absorb the extra so early parts stay short and easy to start).
    remainder = total_mins - base * n_parts
    idx = n_parts - 1
    while remainder >= SUBTASK_ROUNDING_MINUTES:
        durations[idx] += SUBTASK_ROUNDING_MINUTES
        remainder -= SUBTASK_ROUNDING_MINUTES
        idx = idx - 1 if idx > 0 else n_parts - 1
    durations[-1] += remainder  # leftover < 30 min (only when total is not a multiple of 30)

    subtasks: list[TaskItem] = []
    for part_idx, current_dur in enumerate(durations, start=1):
        subtasks.append(
            TaskItem(
                task_id=f"{task.task_id}_SUB{part_idx:02d}",
                title=f"{task.title} (Part {part_idx})",
                deadline=task.deadline,
                estimated_minutes=current_dur,
                importance=task.importance,
                priority_score=task.priority_score,
                is_decomposed=True,
                parent_task_id=task.task_id,
                duration_provenance=task.duration_provenance,
            )
        )

    return subtasks


def _enforce_duration_conservation(
    parent_task: TaskItem, raw_subtasks: list[_SubTaskSchema]
) -> list[TaskItem]:
    """
    FM05 Conservation Safeguard:
    Verifies sum(subtasks) == parent.estimated_minutes and each chunk <= MAX_SUBTASK_MINUTES.
    Applies linear scaling and rounding if the LLM output deviates, or falls back to deterministic chunking.
    """
    target_total = parent_task.estimated_minutes or 0
    if not raw_subtasks or target_total <= DECOMPOSITION_THRESHOLD_MINUTES:
        return _deterministic_chunk_task(parent_task)

    raw_sum = sum(st.duration_minutes for st in raw_subtasks)
    if raw_sum <= 0:
        return _deterministic_chunk_task(parent_task)

    # Scale durations proportionally if LLM sum does not equal parent duration
    scaled_durations: list[int] = []
    for st in raw_subtasks:
        scaled = max(30, int(round((st.duration_minutes / raw_sum) * target_total / 15.0) * 15))
        scaled_durations.append(scaled)

    # Adjust the final chunk by any rounding remainder so sum is 100% exact
    diff = target_total - sum(scaled_durations)
    scaled_durations[-1] += diff

    # Verify every chunk obeys the sub-task bounds (30 <= dur <= 240) and the 2-5 part range
    if not 2 <= len(scaled_durations) <= 5 or any(
        d < 30 or d > MAX_SUBTASK_MINUTES for d in scaled_durations
    ):
        return _deterministic_chunk_task(parent_task)

    verified_subtasks: list[TaskItem] = []
    for idx, (st, dur) in enumerate(zip(raw_subtasks, scaled_durations), start=1):
        verified_subtasks.append(
            TaskItem(
                task_id=f"{parent_task.task_id}_SUB{idx:02d}",
                title=f"{parent_task.title} — {st.subtask_title}",
                deadline=parent_task.deadline,
                estimated_minutes=dur,
                importance=parent_task.importance,
                priority_score=parent_task.priority_score,
                is_decomposed=True,
                parent_task_id=parent_task.task_id,
                duration_provenance=parent_task.duration_provenance,
            )
        )

    return verified_subtasks


# ==========================================
# PUBLIC INTERFACE CONTRACTS (AI_CONTEXT.md)
# ==========================================
def parse_user_request(user_input: str, reference_now: datetime) -> list[TaskItem]:
    """
    R4 Capability: Uses Gemini structured output to parse messy natural language
    into a list of TaskItem objects. Includes FM02, FM03, FM04, and E_NLU_TIME safeguards.
    """
    if not user_input or not user_input.strip():
        return []

    api_key = os.getenv("GEMINI_API_KEY")
    if not GENAI_AVAILABLE or not api_key or api_key == "your_api_key_here":
        return _regex_fallback_parse(user_input, reference_now)

    date_lookup_table = _build_day_to_date_table(reference_now)
    system_instruction = (
        "You are a precision task extraction engine for a university student scheduling assistant.\n"
        "Extract every distinct task mentioned by the user into the structured JSON schema.\n\n"
        "CRITICAL RULES (FM02 & E_NLU_TIME):\n"
        "1. NEVER guess or invent a deadline or estimated_minutes. If the user does not explicitly "
        "state a deadline, set deadline_iso to null. If the user does not state a duration, set estimated_minutes to null.\n"
        "2. Convert hours to minutes (e.g., 1.5 hours = 90, 4 hours = 240). Preserve negative numbers if the user typed a negative duration.\n"
        "3. Resolve relative dates strictly using this Reference Calendar Table:\n"
        f"{date_lookup_table}\n\n"
        "FEW-SHOT EXAMPLES (E_NLU_SCHEMA):\n"
        "- Input: 'Finish C++ pointer lab (90 mins, importance 4) by tomorrow at 17:00 and study Calculus.'\n"
        "  Output: Task 1 (title='C++ pointer lab', estimated_minutes=90, importance=4, deadline_iso='<tomorrow>T17:00:00'), "
        "Task 2 (title='Study Calculus', estimated_minutes=null, importance=3, deadline_iso=null)."
    )

    max_retries = 1  # FM03: retry at most once on malformed JSON or transient error
    for attempt in range(max_retries + 1):
        try:
            client = genai.Client(
                api_key=api_key,
                http_options=types.HttpOptions(timeout=int(DEFAULT_TIMEOUT_SECONDS * 1000)),
            )
            response = client.models.generate_content(
                model=DEFAULT_MODEL,
                contents=user_input,
                config=types.GenerateContentConfig(
                    system_instruction=system_instruction,
                    response_mime_type="application/json",
                    response_schema=_ExtractionBatchSchema,
                    temperature=0.0,
                ),
            )

            parsed_batch = _ExtractionBatchSchema.model_validate_json(response.text)
            results: list[TaskItem] = []
            for idx, item in enumerate(parsed_batch.tasks, start=1):
                results.append(
                    TaskItem(
                        task_id=f"TSK_{idx:02d}",
                        title=item.title.strip(),
                        deadline=_parse_iso_safely(item.deadline_iso),
                        estimated_minutes=item.estimated_minutes,
                        importance=item.importance,
                        duration_provenance=(
                            "user_explicit" if item.estimated_minutes is not None else None
                        ),
                    )
                )
            return results

        except Exception:
            if attempt == max_retries:
                # FM03 / FM04 Fallback: gracefully degrade to deterministic regex parser
                return _regex_fallback_parse(user_input, reference_now)

    return _regex_fallback_parse(user_input, reference_now)


def decompose_large_task(task: TaskItem) -> list[TaskItem]:
    """
    R4 Capability: Breaks a large task (> 240 minutes) into 2-5 actionable sub-tasks
    of at most 240 minutes each, enforcing FM05 duration sum conservation.
    """
    if task.estimated_minutes is None or task.estimated_minutes <= DECOMPOSITION_THRESHOLD_MINUTES:
        return [task]

    api_key = os.getenv("GEMINI_API_KEY")
    if not GENAI_AVAILABLE or not api_key or api_key == "your_api_key_here":
        return _deterministic_chunk_task(task)

    prompt = (
        f"Break the following university task into actionable study sub-tasks:\n"
        f"- Task Title: {task.title}\n"
        f"- Total Duration to Allocate: {task.estimated_minutes} minutes\n\n"
        f"STRICT CONSTRAINTS (FM05):\n"
        f"1. Return between 2 and 5 sub-tasks, in the order they should be done.\n"
        f"2. Each sub-task duration_minutes MUST be between 60 and {MAX_SUBTASK_MINUTES} minutes.\n"
        f"3. The sum of all sub-task duration_minutes MUST equal exactly {task.estimated_minutes} minutes."
    )

    max_retries = 1
    for attempt in range(max_retries + 1):
        try:
            client = genai.Client(
                api_key=api_key,
                http_options=types.HttpOptions(timeout=int(DEFAULT_TIMEOUT_SECONDS * 1000)),
            )
            response = client.models.generate_content(
                model=DEFAULT_MODEL,
                contents=prompt,
                config=types.GenerateContentConfig(
                    response_mime_type="application/json",
                    response_schema=_DecompositionBatchSchema,
                    temperature=0.1,
                ),
            )
            parsed = _DecompositionBatchSchema.model_validate_json(response.text)
            return _enforce_duration_conservation(task, parsed.subtasks)

        except Exception:
            if attempt == max_retries:
                return _deterministic_chunk_task(task)

    return _deterministic_chunk_task(task)


if __name__ == "__main__":
    ref_now = datetime(2026, 10, 20, 8, 0, 0)  # Tuesday 08:00
    print("=== 1. Testing Multi-Task Request Extraction (TC_01) ===")
    sample_input = (
        "I need to finish my C++ pointer lab (90 minutes, importance 4) by tomorrow at 17:00, "
        "and read the Software Engineering chapter (60 minutes, importance 2) by Thursday at 20:00."
    )
    tasks = parse_user_request(sample_input, ref_now)
    for t in tasks:
        print(f"  [{t.task_id}] {t.title} | mins={t.estimated_minutes} | deadline={t.deadline} | imp={t.importance}")

    print("\n=== 2. Testing Ambiguous Input — Missing Deadline (TC_04 / FM02) ===")
    ambiguous_input = "I need to spend 2 hours practicing my group presentation slides."
    amb_tasks = parse_user_request(ambiguous_input, ref_now)
    for t in amb_tasks:
        print(f"  [{t.task_id}] {t.title} | mins={t.estimated_minutes} | deadline={t.deadline} (Expected: None)")

    print("\n=== 3. Testing Monolithic Task Decomposition & FM05 Sum Conservation (TC_02) ===")
    big_task = TaskItem(
        task_id="TSK_99",
        title="Prepare for Calculus Midterm Exam",
        deadline=datetime(2026, 10, 23, 9, 0, 0),
        estimated_minutes=600,
        importance=5,
    )
    subtasks = decompose_large_task(big_task)
    total_sub_mins = sum(st.estimated_minutes or 0 for st in subtasks)
    for st in subtasks:
        print(f"  [{st.task_id}] {st.title} | mins={st.estimated_minutes} | parent={st.parent_task_id}")
    print(f"  -> Conservation Check: Parent={big_task.estimated_minutes} mins | Subtasks Sum={total_sub_mins} mins")
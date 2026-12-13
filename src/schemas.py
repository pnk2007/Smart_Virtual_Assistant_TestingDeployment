from datetime import datetime
from typing import Literal, Optional
from pydantic import BaseModel, Field, model_validator


# ===========================================================================
# 1. Database Table Models (matching schemas.md Section 2 - SQLite Schemas)
# ===========================================================================

class FixedTimetableRecord(BaseModel):
    """Corresponds to SQLite table `fixed_timetable` in schemas.md Section 2.1."""
    event_id: str = Field(..., max_length=50, description="Primary Key, unique identifier for fixed events.")
    title: str = Field(..., max_length=255, description="Event title (e.g., 'OOP Theory', 'Computer Networks Lab').")
    day_of_week: int = Field(..., ge=2, le=8, description="Day of the week (2 = Monday, ..., 8 = Sunday).")
    start_time: str = Field(..., description="Start time (Format: HH:MM:SS).")
    end_time: str = Field(..., description="End time (Format: HH:MM:SS).")
    location: Optional[str] = Field(default=None, max_length=100, description="Classroom / campus area location.")
    provenance: str = Field(
        default="Synchronized from Personal Timetable",
        description="Data origin (e.g., 'Synchronized from Personal Timetable Semester 1, Year 3')."
    )
    created_at: Optional[datetime] = Field(
        default_factory=datetime.utcnow,
        description="Timestamp when the record was initialized."
    )


class TaskRecord(BaseModel):
    """Corresponds to SQLite table `tasks` in schemas.md Section 2.2."""
    task_id: str = Field(..., max_length=50, description="Primary Key.")
    title: str = Field(..., max_length=255, description="Title of the task to be completed.")
    duration_hours: Optional[float] = Field(
        default=None, ge=0.0, description="Estimated duration required for completion (in hours)."
    )
    deadline: Optional[datetime] = Field(default=None, description="Deadline by which the task must be completed.")
    priority_level: Literal["CRITICAL", "HIGH", "MEDIUM", "LOW"] = Field(
        default="MEDIUM", description="Priority level: CRITICAL, HIGH, MEDIUM, LOW."
    )
    dependencies: list[str] = Field(
        default_factory=list, description="List of prerequisite task_ids that must be finished first (DAG - UC07)."
    )
    is_splittable: bool = Field(
        default=True,
        description="Indicates whether a task can be split into multiple sessions or must be done in one continuous block."
    )
    status: Literal["PENDING", "SCHEDULED", "COMPLETED", "CANCELLED"] = Field(
        default="PENDING", description="Current status: PENDING, SCHEDULED, COMPLETED, CANCELLED."
    )
    scheduled_slots: list[str] = Field(
        default_factory=list, description="Stores specific time slots assigned by the scheduling algorithm."
    )
    provenance: str = Field(
        default="user_explicit",
        description="Origin of the task (e.g., 'Natural Language Input from Chat' or 'Decomposed from UC05')."
    )
    created_at: Optional[datetime] = Field(
        default_factory=datetime.utcnow,
        description="Creation timestamp of the task."
    )


class StudyTemplateRecord(BaseModel):
    """Corresponds to SQLite table `study_templates` in schemas.md Section 2.3."""
    template_id: str = Field(..., max_length=50, description="Primary Key, template identifier.")
    keywords: list[str] = Field(
        default_factory=list,
        description="Recognition keyword array (e.g., ['midterm review', 'dsa'], ['lab assignment', 'oop'])."
    )
    recommended_hours: float = Field(..., gt=0.0, description="Recommended standard total hours for completion.")
    session_split: str = Field(
        default="1 session",
        max_length=100,
        description="Suggested session distribution (e.g., '3 sessions x 2 hours')."
    )
    provenance: str = Field(
        ...,
        description="Knowledge source origin (e.g., 'Course Syllabus CSC10004 & Survey of 120 previous cohort students')."
    )
    metadata_version: str = Field(
        default="v1.0",
        max_length=20,
        description="Version update tag for the template data."
    )


# ===========================================================================
# 2. Runtime / In-Memory Pydantic Contracts (used by Parser, Router, Solver)
# ===========================================================================

class TemplateMatch(BaseModel):
    """Provenance and metadata returned when estimating duration from R3 templates."""
    template_id: str
    matched_title: str
    category: str
    estimated_minutes: int = Field(..., gt=0)
    default_importance: int = Field(default=3, ge=1, le=5)
    confidence_score: float = Field(..., ge=0.0, le=1.0)
    source_provenance: str
    # None = no measured sample (e.g. a team estimate); never invent a sample size.
    sample_size: Optional[int] = Field(default=None, ge=1)
    last_updated: str
    session_split: Optional[str] = None  # suggested sessions, e.g. "3 buổi x 2 giờ"
    matched_keywords: list[str] = Field(default_factory=list)  # which keyword phrases matched (explainability)


class TaskItem(BaseModel):
    """Core task object passed between Parser, Router, and Deterministic Solver."""
    task_id: str
    title: str
    deadline: Optional[datetime] = None
    estimated_minutes: Optional[int] = None
    importance: int = Field(default=3, ge=1, le=5)
    priority_score: float = Field(default=0.0)
    is_decomposed: bool = False
    parent_task_id: Optional[str] = None
    duration_provenance: Optional[str] = "user_explicit"
    dependencies: list[str] = Field(default_factory=list)
    is_splittable: bool = True
    splittable: bool = True
    entry_type: Literal["academic_task", "personal_commitment"] = "academic_task"
    status: Literal["PENDING", "SCHEDULED", "COMPLETED", "CANCELLED"] = "PENDING"
    # Set when the user fixed the time ("từ 8h đến 10h"): the block must be exactly
    # [requested_start, requested_start + estimated_minutes] (TC24, ADR-005).
    requested_start: Optional[datetime] = None
    # V10 sequential task grouping & interval recurrence metadata (backward-compatible defaults)
    group_id: Optional[str] = None
    group_order: Optional[int] = None
    recurrence_rule: Optional[str | dict] = None
    series_id: Optional[str] = None

    @model_validator(mode="after")
    def _sync_splittable_fields(self) -> "TaskItem":
        fields_set = getattr(self, "model_fields_set", set())
        if self.entry_type == "personal_commitment":
            self.is_splittable = False
            self.splittable = False
        elif "splittable" in fields_set and "is_splittable" not in fields_set:
            self.is_splittable = self.splittable
        else:
            self.splittable = self.is_splittable
        return self


class FixedSlot(BaseModel):
    """Hard calendar constraint (e.g., university lecture, sleep, meal break)."""
    event_id: str
    title: str
    category: Literal["lecture", "lab", "sleep", "meal", "meeting", "personal", "busy"]  # busy = reported by the user (UC08)
    start_time: datetime
    end_time: datetime
    is_locked: bool = True
    source_provenance: str = "university_timetable"
    location: Optional[str] = None
    day_of_week: Optional[int] = None


class ScheduledBlock(BaseModel):
    """A concrete time slot allocated by the Deterministic Constraint Solver."""
    block_id: str
    task_id: str
    title: str
    start_time: datetime
    end_time: datetime
    duration_minutes: int
    priority_score: float
    entry_type: Literal["academic_task", "personal_commitment"] = "academic_task"
    # V10 sequential task grouping & interval recurrence metadata (backward-compatible defaults)
    group_id: Optional[str] = None
    group_order: Optional[int] = None
    recurrence_rule: Optional[str | dict] = None
    series_id: Optional[str] = None


class ScheduleResult(BaseModel):
    """Output contract produced by src/capabilities/scheduler.py."""
    status: Literal["SUCCESS", "OVERLOAD"]
    scheduled_blocks: list[ScheduledBlock] = Field(default_factory=list)
    unscheduled_tasks: list[TaskItem] = Field(default_factory=list)
    total_scheduled_minutes: int = 0
    explanation: str = ""


class OrchestratorResponse(BaseModel):
    """
    End-to-end response contract returned to the UI and Evaluation script.

    Route / status / error-code vocabulary is fixed by docs/adr/ADR-003-contract-alignment.md.
    Routes QUERY_SCHEDULE and REOPTIMIZE_SCHEDULE and statuses QUERY_RESULT and
    PENDING_APPROVAL are implemented by the router since Step 5 (ADR-005).
    """
    route: Literal[
        "SCHEDULE_EXECUTION",
        "DECOMPOSE_AND_SCHEDULE",
        "RETRIEVE_TEMPLATE_AND_SCHEDULE",
        "ASK_CLARIFICATION",
        "OVERLOAD_WARNING",
        "REJECT_INVALID_INPUT",
        "REJECT_OUT_OF_SCOPE",
        "FALLBACK_MANUAL_MODE",
        "QUERY_SCHEDULE",        # UC04: read / filter / summarise the existing schedule
        "REOPTIMIZE_SCHEDULE",   # UC08: urgent insertion (preemption) or blocked-time rescheduling
    ]
    status: Literal[
        "OK",
        "CLARIFICATION_NEEDED",
        "OVERLOAD",
        "REJECTED",
        "FALLBACK",
        "QUERY_RESULT",          # UC04: query answered from stored data, no LLM text generation
        "PENDING_APPROVAL",      # UC05: sub-tasks proposed, waiting for the user to approve
    ]
    message: str
    intent: Optional[
        Literal["ADD_TASK", "QUERY_SCHEDULE", "INSERT_URGENT_TASK", "RESCHEDULE_TASK", "OUT_OF_SCOPE"]
    ] = None
    extracted_tasks: list[TaskItem] = Field(default_factory=list)
    template_matches: list[TemplateMatch] = Field(default_factory=list)
    schedule_result: Optional[ScheduleResult] = None
    missing_fields: list[str] = Field(default_factory=list)
    error_code: Optional[str] = None
    # All validation errors found (error_code holds the first one), e.g. a negative
    # duration AND a past deadline in the same request (TC25).
    validation_errors: list[str] = Field(default_factory=list)
    # True when the LLM failed / timed out and the regex fallback parser was used (UC11).
    fallback_mode_active: bool = False
    # True when the UI should open the manual task-entry form (UC11 / TC28).
    open_manual_form: bool = False
    # Which parser read the request: llm | rules_offline | rules_after_llm_failure |
    # llm_schema_failure | none (no LLM needed: queries, clarification answers). Lets the
    # evaluation report how many cases the LLM really handled.
    parser_used: Optional[str] = None
    # v11 (ADR-008): why the Gemini call fell back to the rules (exception class + short message,
    # never the API key), so a live evaluation shows the real cause instead of one generic warning.
    llm_failure_detail: Optional[str] = None
    # ---- Step 5 (ADR-005) ----
    committed: bool = False                                   # True only when the store was changed
    draft_id: Optional[str] = None                            # UC06: send the answer with this id
    proposal_id: Optional[str] = None                         # UC05/UC09: approve or resolve this proposal
    query_filter: Optional[dict] = None                       # UC04: filter read from the question
    query_result: Optional[dict] = None                       # UC04: computed answer (rows, totals)
    overload_resolution: Optional[dict] = None                # UC09: numbers + options A/B/C/D
    preempted_task_ids: list[str] = Field(default_factory=list)      # UC08: tasks moved to make room
    rescheduled_task_ids: list[str] = Field(default_factory=list)    # UC08: tasks moved out of busy time
    blocked_interval: Optional[dict] = None                   # UC08: {"start", "end"} reported busy
    conflicting_fixed_event_ids: list[str] = Field(default_factory=list)  # UC09: user-fixed time hits these
    # A personal appointment whose time hit a class/routine and was moved to the nearest free slot:
    # [{"title", "requested_start", "requested_end", "new_start", "new_end", "conflicts": [names]}]
    moved_commitments: list[dict] = Field(default_factory=list)

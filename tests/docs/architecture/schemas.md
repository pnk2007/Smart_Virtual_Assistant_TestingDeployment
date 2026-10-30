# R3: Data Schemas, Metadata, Provenance & Retrieval Logic

## 1. Data Layer Architecture
The data layer of the Personal Productivity Assistant (Track B) is designed by combining **Structured Data (SQLite)** and **Knowledge Base Templates** to support both Direct Scheduling (R2) and Knowledge Retrieval (R3) workflows.

Every record in the system is accompanied by **Metadata** (creation time, status, priority level) and **Provenance** (data origin) to ensure transparency and auditability in compliance with Requirement 3 (R3).

---

## 2. Structured Data Schemas

### 2.1. Fixed Timetable Schema (`fixed_timetable`)
Stores fixed weekly student schedules and recurring classes (belonging to the $F$ - Fixed Commitments set in R1) so that the automated scheduling algorithm avoids conflicts.

| Column Name | Data Type | Constraints / Description |
| :--- | :--- | :--- |
| `event_id` | VARCHAR(50) | Primary Key, unique identifier for fixed events. |
| `title` | VARCHAR(255) | Event title (e.g., "OOP Theory", "Computer Networks Lab"). |
| `day_of_week` | INT | Day of the week (2 = Monday, ..., 8 = Sunday). |
| `start_time` | TIME | Start time (Format: `HH:MM:SS`). |
| `end_time` | TIME | End time (Format: `HH:MM:SS`). |
| `location` | VARCHAR(100) | Classroom / campus area location. |
| `provenance` | TEXT | Data origin (e.g., "Synchronized from Personal Timetable Semester 1, Year 3"). |
| `created_at` | TIMESTAMP | Timestamp when the record was initialized. |

### 2.2. Tasks Schema (`tasks`)
Stores the complete list of personal tasks entered directly by the user or decomposed by AI.

| Column Name | Data Type | Constraints / Description |
| :--- | :--- | :--- |
| `task_id` | VARCHAR(50) | Primary Key. |
| `title` | VARCHAR(255) | Title of the task to be completed. |
| `duration_hours` | FLOAT | Estimated duration required for completion (in hours). |
| `deadline` | DATETIME | Deadline by which the task must be completed. |
| `priority_level` | VARCHAR(20) | Priority level: `CRITICAL`, `HIGH`, `MEDIUM`, `LOW`. |
| `dependencies` | JSON / TEXT | List of prerequisite `task_id`s that must be finished first (supporting DAG - UC07). |
| `is_splittable` | BOOLEAN | Indicates whether a task can be split into multiple sessions or must be done in one continuous block. |
| `status` | VARCHAR(20) | Current status: `PENDING`, `SCHEDULED`, `COMPLETED`, `CANCELLED`. |
| `scheduled_slots` | JSON / TEXT | Stores specific time slots assigned by the scheduling algorithm. |
| `provenance` | TEXT | Origin of the task (e.g., "Natural Language Input from Chat" or "Decomposed from UC05"). |
| `created_at` | TIMESTAMP | Creation timestamp of the task. |

### 2.3. Knowledge Base Templates Schema (`study_templates`) - *Supporting R3 / UC03*
Stores standard duration templates and classic study/assignment breakdowns for CS students to support retrieval when users input tasks without specifying durations.

| Column Name | Data Type | Constraints / Description |
| :--- | :--- | :--- |
| `template_id` | VARCHAR(50) | Primary Key, template identifier. |
| `keywords` | JSON / TEXT | Recognition keyword array (e.g., `["midterm review", "dsa"]`, `["lab assignment", "oop"]`). |
| `recommended_hours` | FLOAT | Recommended standard total hours for completion. |
| `session_split` | VARCHAR(100)| Suggested session distribution (e.g., "3 sessions x 2 hours"). |
| `provenance` | TEXT | Knowledge source origin (e.g., "Course Syllabus CSC10004 & Survey of 120 previous cohort students"). |
| `metadata_version` | VARCHAR(20) | Version update tag for the template data. |

---

## 3. Retrieval Logic

The system utilizes 2 primary retrieval modules:
1. **TemplateRetriever (Supporting UC03):** When a user inputs a task with missing duration (`duration_hours = null`), the system extracts title keywords, performs Fuzzy Keyword Matching on the `study_templates` table, and retrieves the standard duration along with its `provenance` for transparent display to the user.
2. **DatabaseQueryService (Supporting UC04):** Executes structured SQL queries to filter and aggregate tasks by time range (`current_week`), priority level, or status without incurring LLM overhead, guaranteeing latency $< 50\text{ms}$.

---

## 4. Runtime / In-Memory Pydantic Contracts (`src/schemas.py`)

In addition to SQLite persistence, the system defines strongly-typed Pydantic contracts in `src/schemas.py` used across the Parser, Router, Deterministic Solver, and Orchestration pipeline.

### 4.1. SQLite Record Bindings (`FixedTimetableRecord`, `TaskRecord`, `StudyTemplateRecord`)
Direct 1-to-1 Pydantic models mapping to the database tables defined in Section 2:
- `FixedTimetableRecord`: Maps to `fixed_timetable` table (`event_id`, `title`, `day_of_week`, `start_time`, `end_time`, `location`, `provenance`, `created_at`).
- `TaskRecord`: Maps to `tasks` table (`task_id`, `title`, `duration_hours`, `deadline`, `priority_level`, `dependencies`, `is_splittable`, `status`, `scheduled_slots`, `provenance`, `created_at`).
- `StudyTemplateRecord`: Maps to `study_templates` table (`template_id`, `keywords`, `recommended_hours`, `session_split`, `provenance`, `metadata_version`).

### 4.2. Task Item (`TaskItem`)
Core task object passed between Parser, Router, and the Deterministic Constraint Solver.

| Field Name | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `task_id` | `str` | *required* | Unique task identifier. |
| `title` | `str` | *required* | Task title / description. |
| `deadline` | `Optional[datetime]` | `None` | Strict completion deadline. |
| `estimated_minutes` | `Optional[int]` | `None` | Duration in minutes (converted from/to `duration_hours`). |
| `importance` | `int` | `3` | Mathematical priority score input $I(t) \in [1, 5]$. |
| `priority_score` | `float` | `0.0` | Scalar priority computed via deterministic formula $P(t)$. |
| `is_decomposed` | `bool` | `False` | Indicates whether this task was split into subtasks. |
| `parent_task_id` | `Optional[str]` | `None` | Parent task ID if decomposed. |
| `duration_provenance`| `Optional[str]` | `"user_explicit"`| Provenance source for duration estimation. |
| `dependencies` | `list[str]` | `[]` | Prerequisite task IDs that must precede this task. |
| `is_splittable` | `bool` | `True` | Whether the solver may chunk this task across multiple sessions. |
| `status` | `Literal["PENDING", "SCHEDULED", "COMPLETED", "CANCELLED"]` | `"PENDING"` | Lifecycle status of the task. |

### 4.3. Fixed Calendar Slot (`FixedSlot`)
Represents hard calendar commitments (classes, sleep, meals) loaded for the current schedule window.

| Field Name | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `event_id` | `str` | *required* | Unique event identifier. |
| `title` | `str` | *required* | Event name. |
| `category` | `Literal["lecture", "lab", "sleep", "meal", "personal"]` | *required* | Commitment classification. |
| `start_time` | `datetime` | *required* | Concrete start datetime for the target week. |
| `end_time` | `datetime` | *required* | Concrete end datetime for the target week. |
| `is_locked` | `bool` | `True` | Immovable constraint flag for solver. |
| `source_provenance`| `str` | `"university_timetable"` | Source origin (e.g. portal sync). |
| `location` | `Optional[str]` | `None` | Optional physical or virtual classroom location. |
| `day_of_week` | `Optional[int]` | `None` | Day of week index (2 = Monday, ..., 8 = Sunday). |

### 4.4. Template Match Result (`TemplateMatch`)
Metadata returned by `TemplateRetriever` (UC03) when estimating duration from the knowledge base.

| Field Name | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `template_id` | `str` | *required* | Matched template ID from `study_templates`. |
| `matched_title` | `str` | *required* | Best-matched title/keyword reference. |
| `category` | `str` | *required* | Subject/domain category. |
| `estimated_minutes`| `int` | *required (> 0)* | Recommended total minutes ($= \text{recommended\_hours} \times 60$). |
| `default_importance`| `int` | `3` (1-5) | Baseline importance level. |
| `confidence_score` | `float` | *required (0-1)*| Confidence score of fuzzy keyword match. |
| `source_provenance`| `str` | *required* | Auditable evidence source citation. |
| `sample_size` | `int` | `1` | Historical student cohort sample count. |
| `last_updated` | `str` | *required* | Revision date or metadata version. |

### 4.5. Scheduled Block (`ScheduledBlock`)
Concrete placement of a task chunk into a specific timetable window.

| Field Name | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `block_id` | `str` | *required* | Unique allocation block identifier. |
| `task_id` | `str` | *required* | Referenced task identifier. |
| `title` | `str` | *required* | Task title. |
| `start_time` | `datetime` | *required* | Concrete scheduled start datetime. |
| `end_time` | `datetime` | *required* | Concrete scheduled end datetime. |
| `duration_minutes` | `int` | *required* | Allocated block duration in minutes. |
| `priority_score` | `float` | *required* | Priority score $P(t)$ evaluated at schedule time. |

### 4.6. Schedule Result (`ScheduleResult`)
Output contract emitted by the deterministic solver (`src/capabilities/scheduler.py`).

| Field Name | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `status` | `Literal["SUCCESS", "OVERLOAD"]` | *required* | Solver completion status. |
| `scheduled_blocks` | `list[ScheduledBlock]` | `[]` | Chronological list of allocated time blocks. |
| `unscheduled_tasks`| `list[TaskItem]` | `[]` | Tasks that could not fit before deadline (overload set). |
| `total_scheduled_minutes` | `int` | `0` | Sum of all scheduled minutes. |
| `explanation` | `str` | `""` | Human-readable explanation of solver decisions/warnings. |

### 4.7. Orchestrator Response (`OrchestratorResponse`)
Top-level response contract returned to the UI and Evaluation framework.

| Field Name | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `route` | `Literal[...]` | *required* | Selected execution route (e.g. `SCHEDULE_EXECUTION`, `ASK_CLARIFICATION`, etc.). |
| `status` | `Literal["OK", "CLARIFICATION_NEEDED", "OVERLOAD", "REJECTED", "FALLBACK"]` | *required* | System-wide status code. |
| `message` | `str` | *required* | User-facing response message. |
| `extracted_tasks` | `list[TaskItem]` | `[]` | Parsed tasks from natural language or database. |
| `template_matches`| `list[TemplateMatch]` | `[]` | Retrieved template records with provenance. |
| `schedule_result` | `Optional[ScheduleResult]`| `None` | Scheduler execution output if applicable. |
| `missing_fields` | `list[str]` | `[]` | Missing information requiring clarification. |
| `error_code` | `Optional[str]` | `None` | Standardized error code if rejected/fallback. |

---

## 5. Bidirectional Schema Mapping & Conflict Resolution

### 5.1. Unit & Type Conversion Rules
When bridging between persistent SQLite storage and in-memory Pydantic models:
1. **Duration Unit Conversion:**
   $$\text{estimated\_minutes} = \text{round}(\text{duration\_hours} \times 60)$$
   $$\text{duration\_hours} = \frac{\text{estimated\_minutes}}{60.0}$$
2. **Priority Representation:**
   - SQLite `priority_level`: `CRITICAL` (5), `HIGH` (4), `MEDIUM` (3), `LOW` (1–2).
   - In-memory `importance`: Integer scale $1 \le I(t) \le 5$, mapping to deterministic formula $P(t)$.
3. **Calendar Representation:**
   - SQLite `fixed_timetable`: Weekly template with `day_of_week` (2..8) and `start_time`/`end_time` (`TIME`).
   - In-memory `FixedSlot`: Resolved concrete `datetime` instances bounded to the current scheduling week.

### 5.2. Synchronization Protocol
To prevent conflicts and data loss across changes:
- **Preservation Principle:** Never overwrite fields without checking dependencies across both layers. If a field exists in SQLite, it must be represented in `src/schemas.py`.
- **Default Tolerance:** Any new field added to either layer must provide a default value to preserve backward compatibility.
- **Auditable Provenance:** Every schema retains provenance tracking (`provenance` / `duration_provenance` / `source_provenance`) to guarantee compliance with Requirement R3.
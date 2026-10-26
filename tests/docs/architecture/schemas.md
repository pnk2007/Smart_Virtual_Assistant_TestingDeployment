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
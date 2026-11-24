# Data Schemas, Metadata, Provenance & Retrieval Logic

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

**Current file representation (`data/sample_calendar.json`).** Until the SQLite layer exists, the timetable is stored as JSON with two lists:

* `recurring_slots` — weekly commitments: `event_id`, `title`, `category` (`lecture`, `lab`, `meeting`, `meal`, `sleep`, `personal`), `days_of_week` (list, 2 = Monday … 8 = Sunday), `start_time` / `end_time` (`HH:MM`; an end earlier than the start means the slot ends the next day, e.g. sleep 23:00 → 07:00), `location`, `source_provenance`.
* `fixed_slots` — one-off dated events with ISO-8601 `start_time` / `end_time` (e.g. an exam or a doctor's appointment).

`RetrievalEngine.load_fixed_calendar(window_start, window_end)` expands the recurring slots into concrete dated `FixedSlot` objects for the requested window (including the day before, so an overnight sleep slot still blocks the early morning). The sample file contains the 8 classes of the reference timetable plus daily lunch (11:30–12:45), dinner (18:00–19:00) and sleep (23:00–07:00), so tasks are only ever placed between 07:00 and 23:00. **Provenance:** the sample timetable was written by the team for development and evaluation; it is not exported from a real student portal.

### 2.2. Schedule State (`src/storage/schedule_store.py`, SQLite) - *ADR-005*
Stores what the assistant has committed to the student's schedule. Units follow ADR-003 (minutes, importance 1–5). The database is in memory by default (tests, evaluation) and a file in the API.

**`tasks`** — one row per committed task.

| Column | Type | Description |
| :--- | :--- | :--- |
| `task_id` | TEXT PK | Store-wide id `T0001`, `T0002`, … (assigned at commit; the parser's `TSK_01` ids are rewritten). |
| `title` | TEXT | Task title in the user's words. |
| `estimated_minutes` | INTEGER | Duration in minutes. |
| `deadline` | TEXT (ISO-8601) | Deadline. |
| `importance` | INTEGER | 1–5 (LOW = 2, MEDIUM = 3, HIGH = 4, CRITICAL = 5). |
| `priority_score` | REAL | P(t) at commit time (recomputed when re-planning). |
| `dependencies` | TEXT (JSON) | Prerequisite `task_id`s (DAG, UC07). |
| `is_splittable` | INTEGER | 0 = must be done in one block. |
| `status` | TEXT | `PENDING`, `SCHEDULED`, `COMPLETED`, `CANCELLED`. |
| `parent_task_id` | TEXT | Set for the parts of a decomposed task (UC05). |
| `provenance` | TEXT | `user_explicit`, a template provenance string, or `benchmark_fixture`. |
| `created_at` | TEXT | Commit time. |

**`scheduled_blocks`** — one row per time block (`block_id`, `task_id`, `title`, `start_time`, `end_time`, `duration_minutes`, `priority_score`). Normalised instead of the JSON `scheduled_slots` column of the Week-2 design, so per-day totals are one SQL `GROUP BY`.

**`busy_slots`** — one-off times the user reported as unavailable (`busy_id`, `start_time`, `end_time`, `note`); loaded as hard constraints next to the timetable (UC08).

**`pending`** — work waiting for the user (`pending_id`, `kind` = `clarification` | `proposal`, `payload_json`, `created_at`): a clarification draft with the template suggestions (UC06), or a schedule proposal waiting for approval or an overload choice (UC05, UC09).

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

**Current file representation (`data/task_templates.json`).** Each template has `template_id`, `matched_title`, `category`, `keywords` (phrases, Vietnamese or English), `estimated_minutes` (ADR-003: minutes), `default_importance` (1–5), `session_split`, `source_provenance`, `sample_size` and `last_updated`. `sample_size` is `null` when the duration is a team estimate rather than a measured average — the system never invents a sample size. The 8 Vietnamese templates are team estimates from the Week 2 design and are labelled as such in their provenance.

---

## 3. Retrieval Logic

The system utilizes 2 primary retrieval modules:
1. **TemplateRetriever (Supporting UC03)** — `RetrievalEngine.retrieve_task_duration(title)` in `src/capabilities/retrieval.py`. When a user inputs a task with a missing duration, the router looks the title up in the template store and, on a hit, fills `estimated_minutes` together with the template's `provenance` for transparent display to the user.
2. **DatabaseQueryService (Supporting UC04)** — executes structured queries to filter and aggregate tasks by time range (`current_week`), priority level, or status without incurring LLM overhead (planned together with the SQLite layer).

### 3.1. Template matching algorithm (keyword-phrase matching)

1. **Normalise** title and keywords: lower-case, remove Vietnamese diacritics (`đ` → `d`), split into word tokens (technical tokens such as `c++`, `c#`, `tcp/ip` are kept whole). Input typed without accents therefore matches: "on thi giua ky" = "Ôn thi giữa kỳ".
2. For every template $M$ with keyword phrases $KW(M)$:
   $$\text{MatchedCount}(M) = \sum_{w \in KW(M)} \mathbb{I}(w \text{ appears as consecutive whole words in the title}),\qquad \text{MatchScore}(M) = \frac{\text{MatchedCount}(M)}{|KW(M)|}$$
3. Choose $M^*$ with the highest MatchedCount; ties are broken by the higher MatchScore, then by file order.
4. **Hit** if $\text{MatchedCount}(M^*) \ge 2$, or $\text{MatchedCount}(M^*) \ge 1$ and $\text{MatchScore}(M^*) \ge 0.5$. The result includes the matched keyword phrases (`matched_keywords`) for explainability.
5. **Miss (FM06)** otherwise → `None`; the router asks the user for the duration instead of guessing.

**Why phrases and whole words:** a single generic keyword such as "bài tập" (homework) appears in several templates and must not decide alone; whole-word matching prevents false hits such as `lab` inside `label`.

**Interaction with decomposition:** a duration taken from a template is *not* sent to the AI decomposer even if it exceeds 240 minutes, because the template already carries a session plan (`session_split`). Example: "Ôn thi giữa kỳ DSA" → `TPL_DSA_MIDTERM`, 360 min, scheduled directly as study sessions (benchmark TC11).

| Title (benchmark) | Matched phrases | Result |
| :--- | :--- | :--- |
| Ôn thi giữa kỳ môn Cấu trúc dữ liệu và Giải thuật (TC11) | ôn thi, giữa kỳ, cấu trúc dữ liệu, giải thuật | Hit `TPL_DSA_MIDTERM`, 360 min |
| Đọc slide mạng máy tính bài TCP/IP (TC12) | đọc slide, mạng máy tính, tcp/ip | Hit `TPL_NETWORKING_READING`, 120 min |
| Làm bài tập nhóm môn Kinh tế vi mô (TC14) | bài tập nhóm, kinh tế vi mô | Hit `TPL_MICROECON_GROUP`, 180 min |
| Quay video TikTok giới thiệu câu lạc bộ (TC13) | — | Miss → ask for duration |

These cases are pinned by `tests/test_retrieval.py`.

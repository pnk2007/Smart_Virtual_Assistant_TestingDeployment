# Academic Scheduling Assistant — System Architecture & Design (v2)
 
> **Document Overview**
>
> This document provides a complete architectural view of the **Academic Scheduling Assistant**, structured from high-level system boundaries down to internal components, runtime request handling, and the internal pipeline of the Deterministic Scheduling Core.
>
> **v2** updates the original three diagrams with the details from the *Deterministic Scheduling Core — Technical Description & Implementation Guide*, and adds a fourth diagram for the core's `ScheduleSolver.solve()` pipeline. Where the two sections of that PDF disagree, the diagrams follow the **Implementation Guide** and flag the spot with an **OPEN ITEM (OI-n)** note. All open items are listed in [Section 5](#5-open-items).
 
### Table of Contents
1. [System Context Diagram](#1-system-context-diagram)
2. [System Component Diagram](#2-system-component-diagram)
3. [Request-Handling Flowchart](#3-request-handling-flowchart)
4. [Deterministic Scheduling Core — Internal Pipeline](#4-deterministic-scheduling-core--internal-pipeline)
5. [Open Items](#5-open-items)
### What Changed in v2
 
| Area | Change |
| :--- | :--- |
| **Layers** | Components are now grouped into the five official layers: Web UI, Validation & Safety, Orchestration, Service Layer (Core, Retrieval, AI, Fallback), SQLite. |
| **Scheduling core** | Added working windows, two-tier daily cap (6 h hard / 8 h soft), 15-minute break rule, semi-greedy placement with the temporary anti-greedy rule, data models, and the `ScheduleSolver.solve()` workflow. |
| **Verification** | The core now calls `verify_schedule() → (bool, str)` in the guardrail layer before any database write. |
| **Persistence** | The core writes to SQLite only after `(True, "OK")`. Overload and error results never modify the database. |
| **Result contract** | The core returns a `ScheduleResult` with status `SUCCESS`, `OVERLOAD` or `ERROR`. |
| **Urgent insertion** | Preemption applies only when `P(existing) < P(urgent)`. Displaced tasks go back through `IntervalScheduler`. |
| **Fallback fix** | The regex fallback now goes straight to intent routing instead of looping back through the LLM `NLParser`. |
| **New diagram** | Section 4 shows the core's internal pipeline. |
 
---
 
## 1. System Context Diagram
 
*The system is shown as a single black box, illustrating who uses it, which external systems it communicates with, and what remains explicitly out of scope.*
 
```mermaid
%%{init: {'theme': 'base', 'themeVariables': { 'fontFamily': 'Inter, system-ui, -apple-system, sans-serif', 'fontSize': '13px', 'lineColor': '#475569' }, 'flowchart': { 'curve': 'basis', 'nodeSpacing': 45, 'rankSpacing': 55 }}}%%
flowchart TD
    classDef titleBox fill:#f8fafc,stroke:#cbd5e1,stroke-width:1px,color:#0f172a,rx:6px,ry:6px;
    classDef system fill:#dbeafe,stroke:#2563eb,stroke-width:2.5px,color:#1e3a8a,rx:10px,ry:10px;
    classDef person fill:#e0f2fe,stroke:#0284c7,stroke-width:2px,color:#0c4a6e,rx:10px,ry:10px;
    classDef external fill:#ffffff,stroke:#3b82f6,stroke-width:2px,color:#1e293b,rx:8px,ry:8px;
    classDef datasource fill:#fef3c7,stroke:#d97706,stroke-width:2px,color:#78350f;
    classDef outOfScope fill:#f1f5f9,stroke:#dc2626,stroke-width:1.5px,stroke-dasharray: 5 5,color:#64748b,rx:8px,ry:8px;
 
    title["<b>Academic Scheduling Assistant — System Context Diagram</b><br/><i>The system is shown as one box: who uses it, and which outside systems it talks to.</i>"]:::titleBox
 
    sys["<b>Academic Scheduling Assistant</b><br/>[Software system, Python]<br/><br/>Turns study requests written in everyday language into a conflict-free weekly schedule. AI only understands the input. Every scheduling decision is made by a deterministic core.<br/><br/>Contains: web UI, orchestrator, AI client, deterministic scheduling core, local SQLite database."]:::system
    student["<b>Student</b><br/>[Person]<br/>undergraduate / graduate<br/>with limited time-management skills"]:::person
    llm["<b>LLM API</b><br/>[External system]<br/>language-understanding service<br/>(input understanding only)"]:::external
    syl[("<b>Course syllabi & past-cohort statistics</b><br/>[Data source, loaded in advance]")]:::datasource
    lms["<b>University LMS / academic portal</b><br/>[External system — out of scope]"]:::outOfScope
    mail["<b>Email & messaging services</b><br/>[External system — out of scope]"]:::outOfScope
 
    title ~~~ student
 
    student -->|"Sends requests in everyday language,<br/>manual form input, answers to follow-up<br/>questions, approvals of subtasks,<br/>choice of overload option A / B / C"| sys
    sys -->|"Returns weekly calendar, confirmations,<br/>follow-up questions, overload warnings (shortfall Δ),<br/>specific error codes, refusals, offline-mode notice"| student
    sys -->|"Sends sanitized text to parse<br/>or a task over 4 h to decompose.<br/>Never called by the scheduling core"| llm
    llm -.->|"Returns structured JSON<br/>(intent, fields, subtasks).<br/>No answer in 5 s → fallback mode"| sys
    syl -.->|"Provides standard durations<br/>with provenance (study templates)"| sys
    sys -.-x|"No integration<br/>(non-goal for demo)"| lms
    sys -.-x|"No automatic emails<br/>or messages (non-goal)"| mail
```
 
| Legend / Node Type | Visual Style | Architectural Role |
| :--- | :--- | :--- |
| **Primary Actor / System** | Blue Solid Fill | Core user (`Student`) and the target `Academic Scheduling Assistant` system. |
| **Active External Dependency** | White / Amber Fill | External `LLM API` and pre-loaded `Course syllabi & past-cohort statistics`. |
| **Out-of-Scope System** | Grey Dashed Border | `University LMS` and `Email & messaging services` (explicit non-goals for demo). |
 
---
 
## 2. System Component Diagram
 
*Internal modular breakdown, grouped into the five layers of the architecture: (1) Web UI, (2) Validation & Safety, (3) Orchestration, (4) Service Layer containing the Deterministic Scheduling Core, Retrieval Services, Fallback Path and AI Services, and (5) SQLite Data Layer.*
 
```mermaid
%%{init: {'theme': 'base', 'themeVariables': { 'fontFamily': 'Inter, system-ui, -apple-system, sans-serif', 'fontSize': '13px', 'lineColor': '#475569' }, 'flowchart': { 'curve': 'basis', 'nodeSpacing': 35, 'rankSpacing': 45 }}}%%
flowchart TD
    classDef ui fill:#dbeafe,stroke:#2563eb,stroke-width:1.5px,color:#1e3a8a,rx:8px,ry:8px;
    classDef guard fill:#fee2e2,stroke:#dc2626,stroke-width:1.5px,color:#7f1d1d,rx:8px,ry:8px;
    classDef orch fill:#f3e8ff,stroke:#9333ea,stroke-width:1.5px,color:#581c87,rx:8px,ry:8px;
    classDef core fill:#dcfce7,stroke:#16a34a,stroke-width:1.5px,color:#14532d,rx:8px,ry:8px;
    classDef ret fill:#ffedd5,stroke:#ea580c,stroke-width:1.5px,color:#7c2d12,rx:8px,ry:8px;
    classDef fb fill:#fef9c3,stroke:#ca8a04,stroke-width:1.5px,color:#713f12,rx:8px,ry:8px;
    classDef ai fill:#e0f2fe,stroke:#0284c7,stroke-width:1.5px,color:#0c4a6e,rx:8px,ry:8px;
    classDef data fill:#f1f5f9,stroke:#475569,stroke-width:1.5px,color:#0f172a;
    classDef ext fill:#ffffff,stroke:#475569,stroke-width:2px,stroke-dasharray: 4 4,color:#0f172a,rx:8px,ry:8px;
    classDef model fill:#f0fdf4,stroke:#16a34a,stroke-width:1.5px,stroke-dasharray: 4 3,color:#14532d,rx:8px,ry:8px;
 
    subgraph L_ui["<b>Layer 1 — Presentation (Web UI)</b>"]
        ui_chat["<b>Chat Interface</b><br/>natural-language input"]:::ui
        ui_cal["<b>Weekly Calendar</b><br/>task blocks, DAG arrows"]:::ui
        ui_form["<b>Manual Task Form</b><br/>fallback / pre-filled fields"]:::ui
        ui_side["<b>Sidebar & Notifications</b><br/>summary table, overload options A / B / C, offline notice"]:::ui
    end
 
    subgraph L_guard["<b>Layer 2 — Validation & Safety Guardrails (R7)</b>"]
        g_san["<b>InputSanitizer</b><br/>injection / out-of-scope patterns"]:::guard
        g_val["<b>ConstraintValidator</b><br/>ranges, past deadline, hard-constraint check<br/>+ verify_schedule(candidate) → (bool, str)<br/>shared with the core"]:::guard
        g_ref["<b>GuardrailResponder</b><br/>polite-refusal templates"]:::guard
        g_log["<b>AuditLogger</b><br/>SECURITY_ALERT / WARN events"]:::guard
    end
 
    subgraph L_orch["<b>Layer 3 — Orchestration & Routing (R5)</b>"]
        o_orch["<b>Orchestrator</b><br/>routes by intent, missing_fields, duration, dependencies, errors<br/>only caller of the scheduling core"]:::orch
        o_state["<b>StateManager</b><br/>session state, DraftTask"]:::orch
        o_clar["<b>ClarificationHandler</b><br/>follow-up questions, WAITING_FOR_CLARIFICATION"]:::orch
    end
 
    subgraph L_svc["<b>Layer 4 — Service Layer</b>"]
        subgraph L_core["<b>Deterministic Scheduling Core (R2) — no LLM calls</b>"]
            c_solver["<b>ScheduleSolver</b><br/>facade: solve()<br/>fetch data, build slots from working windows<br/>(07–11, 13–16, 17–21), order, place, verify, persist"]:::core
            c_models["<b>Data models</b><br/>Task, FixedCommitment, TimeSlot,<br/>ScheduleResult, OverloadPayload"]:::model
            c_dag["<b>DAGResolver</b><br/>Kahn topological sort, cycle detection<br/>→ ERR_CYCLIC_DEPENDENCY"]:::core
            c_prio["<b>PriorityScorer</b><br/>P(t) = w1·I(t) + w2·H(t) + w3·D(t)<br/>Max-Heap (heapq) — terms and weights TBD (OI-5)"]:::core
            c_greedy["<b>IntervalScheduler</b><br/>semi-greedy, earliest suitable slot<br/>daily cap 6 h hard / 8 h soft, 15-min break,<br/>user preferences, anti-greedy check (x, y, z TBD)"]:::core
            c_bt["<b>BacktrackingSolver</b><br/>only on local conflict<br/>+ overload handler: shortfall Δ, options A / B / C"]:::core
            c_reopt["<b>ReoptimizationEngine</b><br/>preempts tasks where P(existing) &lt; P(urgent)"]:::core
        end
 
        subgraph L_ret["<b>Retrieval Services (R3)</b>"]
            r_tpl["<b>TemplateRetriever</b><br/>get_estimated_duration(task_type)<br/>standard durations + provenance"]:::ret
            r_db["<b>DatabaseQueryService</b><br/>get_fixed_commitments(user_id, time_range)<br/>SQL filters, SUM(duration), peak-day check"]:::ret
        end
 
        subgraph L_fb["<b>Fallback Path (R5/R7)</b>"]
            f_rx["<b>RegexFallbackParser</b><br/>duration, date, priority keywords"]:::fb
            f_form["<b>ManualFormAdapter</b><br/>pre-fills form with recognised fields"]:::fb
        end
 
        subgraph L_ai["<b>AI Services (R4) — input understanding only</b>"]
            a_llm["<b>LLMService</b><br/>API client, 5 s timeout → LLMTimeoutError"]:::ai
            a_nlp["<b>NLParser</b><br/>text → JSON intent + entities"]:::ai
            a_dec["<b>TaskDecomposer</b><br/>over 4 h → subtasks of at most 4 h + dependency chain"]:::ai
        end
    end
 
    subgraph L_data["<b>Layer 5 — Data Layer (SQLite)</b>"]
        d_fix[("<b>fixed_timetable</b><br/>classes, fixed commitments")]:::data
        d_task[("<b>tasks</b><br/>status, slot_start, slot_end, deps")]:::data
        d_tpl[("<b>study_templates</b><br/>hours, split, provenance")]:::data
        d_log[("<b>event_log</b><br/>SECURITY_ALERT / WARN")]:::data
    end
 
    x_api["<b>LLM API</b><br/>external service"]:::ext
 
    L_ui -->|"user text / form data"| L_guard
    L_guard -->|"sanitized, validated input"| L_orch
    L_orch -->|"schedule / re-optimise route"| L_core
    L_orch -->|"templates & queries"| L_ret
    L_orch -->|"on LLM timeout"| L_fb
    L_orch -->|"parse / decompose"| L_ai
    L_orch -.->|"results, errors, notifications back to UI"| L_ui
    L_core -.->|"ScheduleResult: SUCCESS / OVERLOAD / ERROR"| L_orch
    L_fb -.->|"recognised fields to intent routing"| L_orch
 
    c_solver -->|"get_fixed_commitments"| r_db
    c_solver -->|"get_estimated_duration<br/>if duration is missing"| r_tpl
    c_solver -->|"verify_schedule() → (bool, str)<br/>final pass before any write"| g_val
    c_solver -->|"persist only after (True, OK)"| d_task
    L_ret -->|"SELECT"| L_data
 
    c_solver --> c_dag
    c_solver --> c_prio
    c_dag -->|"order"| c_greedy
    c_prio -->|"heap"| c_greedy
    c_greedy -->|"unplaced tasks (local conflict)"| c_bt
    c_bt -->|"resolved schedule or overload"| c_solver
    c_reopt -->|"displaced tasks"| c_greedy
    c_models -.- c_solver
 
    a_nlp --> a_llm
    a_dec --> a_llm
    a_llm <-->|"HTTPS"| x_api
    f_rx -->|"partial fields"| f_form
 
    style L_ui fill:#f8fafc,stroke:#93c5fd,stroke-width:1.5px,color:#1e3a8a
    style L_guard fill:#fff1f2,stroke:#fca5a5,stroke-width:1.5px,color:#7f1d1d
    style L_orch fill:#faf5ff,stroke:#d8b4fe,stroke-width:1.5px,color:#581c87
    style L_svc fill:#ffffff,stroke:#94a3b8,stroke-width:2px,color:#0f172a
    style L_core fill:#f0fdf4,stroke:#86efac,stroke-width:1.5px,color:#14532d
    style L_ret fill:#fff7ed,stroke:#fdba74,stroke-width:1.5px,color:#7c2d12
    style L_fb fill:#fefce8,stroke:#fde047,stroke-width:1.5px,color:#713f12
    style L_ai fill:#f0f9ff,stroke:#7dd3fc,stroke-width:1.5px,color:#0c4a6e
    style L_data fill:#f8fafc,stroke:#cbd5e1,stroke-width:1.5px,color:#0f172a
```
 
**Core dependency rules (from the spec):**
- The core is invoked **only** by the Orchestrator. It never talks to the UI, the guardrail layer's input path, or the AI services.
- The core depends on Retrieval Services (fixed commitments, templates), on the guardrail layer's `verify_schedule()` (final check), and on SQLite (final write).
- Algorithms inside the core are synchronous, deterministic CPU computations. They make no network or async calls and do not mutate input task objects.
---
 
## 3. Request-Handling Flowchart
 
*End-to-end control flow for processing user input: security sanitization, LLM parsing with regex fallback, intent routing, template retrieval, task decomposition, validation, hand-off to the Deterministic Scheduling Core (detailed in Section 4), and handling of its three possible results.*
 
```mermaid
%%{init: {'theme': 'base', 'themeVariables': { 'fontFamily': 'Inter, system-ui, -apple-system, sans-serif', 'fontSize': '13px', 'lineColor': '#475569' }, 'flowchart': { 'curve': 'basis', 'nodeSpacing': 35, 'rankSpacing': 45 }}}%%
flowchart TD
    classDef startEnd fill:#f1f5f9,stroke:#475569,stroke-width:2px,color:#0f172a,rx:16px,ry:16px;
    classDef guard fill:#fee2e2,stroke:#dc2626,stroke-width:1.5px,color:#7f1d1d,rx:8px,ry:8px;
    classDef ai fill:#dbeafe,stroke:#2563eb,stroke-width:1.5px,color:#1e3a8a,rx:8px,ry:8px;
    classDef orch fill:#f3e8ff,stroke:#9333ea,stroke-width:1.5px,color:#581c87,rx:8px,ry:8px;
    classDef core fill:#dcfce7,stroke:#16a34a,stroke-width:1.5px,color:#14532d,rx:8px,ry:8px;
    classDef ret fill:#ffedd5,stroke:#ea580c,stroke-width:1.5px,color:#7c2d12,rx:8px,ry:8px;
    classDef fb fill:#fef9c3,stroke:#ca8a04,stroke-width:1.5px,color:#713f12,rx:8px,ry:8px;
    classDef note fill:#fffbeb,stroke:#d97706,stroke-width:1.5px,stroke-dasharray: 4 3,color:#78350f,rx:6px,ry:6px;
 
    start["<b>User request (chat or form)</b>"]:::startEnd
    san["<b>InputSanitizer</b><br/>scan for injection / out-of-scope"]:::guard
    d1{"<b>Adversarial or</b><br/>out-of-scope?"}:::guard
    d2{"<b>LLM API reachable</b><br/>(response within 5 s)?"}:::ai
    parse["<b>NLParser (LLM)</b><br/>intent + entities as JSON"]:::ai
    d3{"<b>Intent?</b>"}:::orch
    d4{"<b>Required fields</b><br/>missing?"}:::orch
    d5{"<b>Duration over 4 h?</b>"}:::orch
    val["<b>ConstraintValidator + DAGResolver</b><br/>value ranges, past deadline,<br/>Kahn cycle check"]:::core
    d7{"<b>Input valid?</b>"}:::core
 
    solver["<b>ScheduleSolver.solve()</b><br/>Deterministic Scheduling Core, no LLM<br/>build slots, DAG order, priority heap,<br/>semi-greedy placement, backtracking,<br/>verify_schedule, persist (see Section 4)"]:::core
    d8{"<b>ScheduleResult.status?</b>"}:::core
    verify{"<b>verify_schedule()</b><br/>valid? (bool, str)<br/>no overlap, deadlines, DAG order, daily cap"}:::core
    save["<b>Persist to SQLite</b> (only after True, OK)<br/>tasks: status SCHEDULED, slot_start, slot_end<br/>update Weekly Calendar + chat confirmation"]:::startEnd
    done["<b>Done</b>"]:::startEnd
 
    refuse["<b>Guardrail Rejection Path</b><br/>log SECURITY_ALERT, polite refusal,<br/>no LLM / DB call (UC12)"]:::guard
    refuse_end["<b>Refusal sent</b>"]:::startEnd
 
    query["<b>DatabaseQueryService</b><br/>SQL SELECT, SUM(duration),<br/>peak-day check (UC04)"]:::ret
    query_end["<b>Stats table +</b><br/>highlighted calendar"]:::startEnd
 
    tpl["<b>TemplateRetriever</b><br/>standard duration + provenance,<br/>suggest to user (UC03)"]:::ret
    decomp["<b>TaskDecomposer (LLM)</b><br/>split into subtasks of at most 4 h +<br/>dependency chain; user clicks Approve (UC05)"]:::ai
 
    fb["<b>RegexFallbackParser + pre-filled Manual Form</b><br/>log WARN: LLM_TIMEOUT_FALLBACK,<br/>show offline-mode notice (UC11)"]:::fb
    reopt["<b>ReoptimizationEngine</b><br/>preempt tasks where P(existing) is lower than P(urgent),<br/>place urgent task, re-queue displaced tasks<br/>via IntervalScheduler (UC08)"]:::core
    clar["<b>Clarification Path</b><br/>state = WAITING_FOR_CLARIFICATION,<br/>save DraftTask, ask follow-up (UC06)"]:::orch
    rej["<b>Reject, no DB write</b><br/>ERR_INVALID_DURATION /<br/>ERR_PAST_DEADLINE /<br/>ERR_CYCLIC_DEPENDENCY (UC10)"]:::guard
    rej_end["<b>Specific errors shown</b>"]:::startEnd
    over["<b>Overload warning, shortfall Δ (minutes)</b><br/>no DB write<br/>A: move lower-priority task<br/>B: accept partial schedule<br/>C: raise daily cap limit (UC09)"]:::guard
    over_end["<b>Await user choice</b>"]:::startEnd
    verr["<b>Verification failed</b><br/>abort persistence, no DB write,<br/>return error context with failure reason"]:::guard
    verr_end["<b>Error shown to user</b>"]:::startEnd
 
    oi2["<b>OPEN ITEM OI-2</b><br/>Option B (partial schedule) implies a later save,<br/>but overload must not touch the DB.<br/>Follow-up persistence path is unspecified."]:::note
    oi3["<b>OPEN ITEM OI-3</b><br/>No error code is defined for a failed<br/>verification. ScheduleResult.error_code lists<br/>only the three validation codes."]:::note
 
    start --> san
    san --> d1
    d1 -->|"No"| d2
    d1 -->|"Yes"| refuse
    refuse --> refuse_end
 
    d2 -->|"Yes"| parse
    d2 -->|"No (timeout / error)"| fb
    fb -->|"recognised fields,<br/>no LLM call"| d3
 
    parse --> d3
    d3 -->|"ADD_TASK"| d4
    d3 -->|"QUERY_SCHEDULE"| query
    query --> query_end
    d3 -->|"INSERT_URGENT"| reopt
    reopt --> verify
 
    d4 -->|"No (complete)"| d5
    d4 -->|"only duration missing"| tpl
    tpl --> d5
    d4 -->|"deadline missing"| clar
    clar -->|"user reply merged into DraftTask"| d4
 
    d5 -->|"No"| val
    d5 -->|"Yes"| decomp
    decomp --> val
 
    val --> d7
    d7 -->|"Yes"| solver
    d7 -->|"No"| rej
    rej --> rej_end
 
    solver --> d8
    d8 -->|"SUCCESS"| save
    d8 -->|"OVERLOAD"| over
    d8 -->|"ERROR"| verr
 
    verify -->|"(True, OK)"| save
    verify -->|"(False, reason)"| verr
 
    over --> over_end
    verr --> verr_end
    save --> done
 
    over_end -.- oi2
    verr_end -.- oi3
```
 
### Layer & Flow Color Key
 
| Color Theme | Layer / Responsibility | Associated Requirement |
| :--- | :--- | :--- |
| **Blue (`#dbeafe` / `#e0f2fe`)** | Presentation UI & AI Input Understanding | Web UI / R4 |
| **Red (`#fee2e2`)** | Validation, Safety & Guardrails | R7 (UC09, UC10, UC12) |
| **Purple (`#f3e8ff`)** | Orchestration, Routing & Session State | R5 (UC06) |
| **Green (`#dcfce7`)** | Deterministic Scheduling Core (DAG, Heap, Semi-Greedy, Backtracking, Re-optimisation) | R2 (UC08) |
| **Orange (`#ffedd5`)** | Retrieval Services (Study Templates & SQL Analytics) | R3 (UC03, UC04) |
| **Yellow (`#fef9c3`)** | Offline / Timeout Fallback Path (Regex + Manual Form) | R5 / R7 (UC11) |
| **Slate (`#f1f5f9`)** | SQLite Persistence & Terminal Flow States | Data Layer |
| **Amber dashed** | Open item note (needs a team decision) | See Section 5 |
 
---
 
## 4. Deterministic Scheduling Core — Internal Pipeline
 
*Internal control flow of `ScheduleSolver.solve()` and of the re-optimisation path. Given the same validated input and database state, this pipeline always produces the same schedule. It makes no LLM calls, and the database is written only after final verification passes.*
 
```mermaid
%%{init: {'theme': 'base', 'themeVariables': { 'fontFamily': 'Inter, system-ui, -apple-system, sans-serif', 'fontSize': '13px', 'lineColor': '#475569' }, 'flowchart': { 'curve': 'basis', 'nodeSpacing': 35, 'rankSpacing': 45 }}}%%
flowchart TD
    classDef startEnd fill:#f1f5f9,stroke:#475569,stroke-width:2px,color:#0f172a,rx:16px,ry:16px;
    classDef guard fill:#fee2e2,stroke:#dc2626,stroke-width:1.5px,color:#7f1d1d,rx:8px,ry:8px;
    classDef core fill:#dcfce7,stroke:#16a34a,stroke-width:1.5px,color:#14532d,rx:8px,ry:8px;
    classDef ret fill:#ffedd5,stroke:#ea580c,stroke-width:1.5px,color:#7c2d12,rx:8px,ry:8px;
    classDef data fill:#f1f5f9,stroke:#475569,stroke-width:1.5px,color:#0f172a;
    classDef note fill:#fffbeb,stroke:#d97706,stroke-width:1.5px,stroke-dasharray: 4 3,color:#78350f,rx:6px,ry:6px;
 
    in_s["<b>Orchestrator: schedule route</b><br/>solve(validated tasks, preferences, constraints)<br/>Task: task_id, title, duration_minutes, deadline,<br/>dependencies, priority_inputs, user_preferences"]:::startEnd
    in_r["<b>Orchestrator: re-optimise route</b><br/>urgent task + existing schedule"]:::startEnd
 
    s1["<b>1. Fetch dependencies</b><br/>get_fixed_commitments(user_id, time_range)<br/>get_estimated_duration(task_type) if duration is None"]:::ret
    s2["<b>2. Build slots</b><br/>working windows MORNING 07:00–11:00,<br/>AFTERNOON 13:00–16:00, EVENING 17:00–21:00<br/>minus fixed commitments and existing tasks<br/>→ TimeSlot list"]:::core
    s3["<b>3. DAGResolver.resolve_order()</b><br/>Kahn topological sort"]:::core
    d_cyc{"<b>Cycle detected?</b><br/>(processed count differs from total)"}:::core
    e_cyc["<b>Return ScheduleResult: ERROR</b><br/>ERR_CYCLIC_DEPENDENCY<br/>no DB write"]:::guard
    s4["<b>4. PriorityScorer.build_max_heap()</b><br/>P(t) = w1·I(t) + w2·H(t) + w3·D(t)<br/>heapq, inverted for max-heap, O(log N) extraction"]:::core
 
    subgraph IS["<b>5. IntervalScheduler.schedule_interval(ordered_tasks, task_heap, available_slots)</b>"]
        p1["<b>Pick next eligible task</b><br/>highest priority among tasks<br/>whose prerequisites are already placed"]:::core
        p2{"<b>Anti-greedy check (temporary rule)</b><br/>P(t) below x AND deadline more than y days away<br/>AND fewer than z tasks already on that day?"}:::core
        p2a["<b>Limit to one task per working window</b><br/>spread over morning / afternoon / evening"]:::core
        p2b["<b>Ordinary earliest-slot placement</b>"]:::core
        p3{"<b>Deadline pressure?</b><br/>remaining work exceeds the remaining<br/>6 h daily caps"}:::core
        p3a["<b>Daily cap is SOFT</b><br/>up to 480 min (8 h) per day"]:::core
        p3b["<b>Daily cap is HARD</b><br/>360 min (6 h) per day"]:::core
        p4["<b>Place in earliest suitable slot</b><br/>no overlap with fixed commitments,<br/>respect user preferences,<br/>15-minute break after the task"]:::core
        p5{"<b>Placed?</b>"}:::core
        p5n["<b>Add to unplaced list</b>"]:::core
        p6{"<b>More tasks<br/>in queue?</b>"}:::core
    end
 
    d_un{"<b>Unplaced tasks remain?</b><br/>(local conflict)"}:::core
    bt["<b>6. BacktrackingSolver.resolve_conflict()</b><br/>undo recent non-critical placements,<br/>try alternative assignments on retrieved data<br/>→ (resolved, schedule, shortfall)"]:::core
    d_bt{"<b>Resolved and every</b><br/>deadline still met?"}:::core
    ov["<b>7. Overload guard</b><br/>halt persistence, compute shortfall Δ in minutes,<br/>build OverloadPayload with options<br/>A: move lower-priority task<br/>B: accept partial schedule<br/>C: raise daily cap limit"]:::guard
    ov_end["<b>Return ScheduleResult: OVERLOAD</b><br/>no DB write, wait for user choice"]:::startEnd
 
    r1["<b>ReoptimizationEngine.insert_urgent_task()</b><br/>find overlapping scheduled tasks<br/>where P(existing) is lower than P(urgent)"]:::core
    r2["<b>Preempt and place</b><br/>evict lower-priority assignments,<br/>put urgent task into the freed slot"]:::core
 
    s8["<b>8. Verification pass</b><br/>verify_schedule(candidate_schedule) → (bool, str)<br/>Layer 2 ConstraintValidator:<br/>no overlap (tasks and fixed commitments),<br/>end_time within deadline, DAG order, daily cap"]:::guard
    d_v{"<b>isValid?</b>"}:::guard
    e_ver["<b>Abort persistence</b><br/>return ScheduleResult: ERROR<br/>with failure reason, no DB write"]:::guard
    s9["<b>9. Persist to SQLite</b><br/>tasks: status SCHEDULED, slot_start,<br/>slot_end, dependencies"]:::data
    s10["<b>10. Return ScheduleResult: SUCCESS</b><br/>scheduled_tasks: task_id, start_time, end_time"]:::startEnd
 
    oi8["<b>OPEN ITEM OI-8</b><br/>Exact input JSON schema and output<br/>structure to be confirmed with the<br/>parser-contract owners."]:::note
    oi5["<b>OPEN ITEM OI-5</b><br/>I(t), H(t), D(t), w1–w3 undefined.<br/>Mapping from priority_inputs<br/>(urgency_weight, importance_score,<br/>difficulty_factor) is unclear."]:::note
    oi4["<b>OPEN ITEM OI-4</b><br/>How the heap and topological order combine<br/>is not spelled out (assumed as shown).<br/>heapq needs a deterministic tie-breaker,<br/>for example task_id or a sequence number."]:::note
    oi6["<b>OPEN ITEM OI-6</b><br/>x, y, z are TBD<br/>(examples: 2.5, 3 days, 2 tasks).<br/>Rule is temporary until a formal<br/>anti-greedy score exists."]:::note
    oi7["<b>OPEN ITEM OI-7</b><br/>Soft-cap trigger is worded two ways in the spec.<br/>Relation of the 8 h ceiling to<br/>overload option C is unconfirmed."]:::note
    oi1["<b>OPEN ITEM OI-1</b><br/>Break rule: 15 min between work blocks<br/>(description) vs after every scheduled<br/>task (guide). Diagram follows the guide."]:::note
    oi2["<b>OPEN ITEM OI-2</b><br/>Option B implies a later save, but overload<br/>must not modify the DB. Follow-up path<br/>after the user's choice is unspecified."]:::note
    oi3["<b>OPEN ITEM OI-3</b><br/>No error code exists for a failed verification."]:::note
 
    in_s --> s1
    s1 --> s2
    s2 --> s3
    s3 --> d_cyc
    d_cyc -->|"Yes"| e_cyc
    d_cyc -->|"No (topological order)"| s4
    s4 -->|"ordered tasks + heap"| p1
 
    p1 --> p2
    p2 -->|"Yes"| p2a
    p2 -->|"No"| p2b
    p2a --> p3
    p2b --> p3
    p3 -->|"Yes"| p3a
    p3 -->|"No"| p3b
    p3a --> p4
    p3b --> p4
    p4 --> p5
    p5 -->|"Yes"| p6
    p5 -->|"No"| p5n
    p5n --> p6
    p6 -->|"Yes"| p1
    p6 -->|"No"| d_un
 
    d_un -->|"No"| s8
    d_un -->|"Yes"| bt
    bt --> d_bt
    d_bt -->|"Yes"| s8
    d_bt -->|"No"| ov
    ov --> ov_end
 
    in_r --> r1
    r1 --> r2
    r2 -->|"displaced tasks re-queued"| p1
 
    s8 --> d_v
    d_v -->|"Yes: (True, OK)"| s9
    d_v -->|"No: (False, reason)"| e_ver
    s9 --> s10
 
    in_s -.- oi8
    s4 -.- oi5
    p1 -.- oi4
    p2 -.- oi6
    p3 -.- oi7
    p4 -.- oi1
    ov_end -.- oi2
    e_ver -.- oi3
 
    style IS fill:#f0fdf4,stroke:#86efac,stroke-width:1.5px,color:#14532d
```
 
### Core Parameters (as drawn above)
 
| Parameter | Value | Notes |
| :--- | :--- | :--- |
| Max task duration before decomposition | 240 min (4 h) | Handled upstream by `TaskDecomposer`. |
| Daily cap, hard | 360 min (6 h) | Applies while there is enough time before the deadlines. |
| Daily cap, soft ceiling | 480 min (8 h) | Applies under deadline pressure. |
| Break duration | 15 min | See OI-1 for the wording difference. |
| Working windows | 07:00–11:00, 13:00–16:00, 17:00–21:00 | Default configuration. |
| Anti-greedy `x` / `y` / `z` | TBD (examples: 2.5 / 3 days / 2 tasks) | Temporary rule, see OI-6. |
| LLM timeout (upstream) | 5 s | Then the fallback path is used. |
 
---
 
## 5. Open Items
 
*Items marked in the diagrams. Where the PDF's two sections disagree, the diagrams follow the **Implementation Guide**. To be resolved with the team leader or a responsible person before coding.*
 
| ID | Topic | Where it appears | What is unclear | Interpretation used in the diagrams |
| :--- | :--- | :--- | :--- | :--- |
| **OI-1** | Break rule | Diagram 4 (placement) | Technical description: 15 min between work blocks. Guide: 15 min after every scheduled task. | Guide: a 15-minute buffer after every scheduled task. |
| **OI-2** | Option B vs "no DB write on overload" | Diagrams 3 and 4 (overload) | On overload nothing is written, but accepting a partial schedule implies a save after the user chooses. | Overload returns `OVERLOAD` with no DB write. The follow-up path is not drawn. |
| **OI-3** | Failed verification | Diagrams 3 and 4 | The guide says "return error context", but `error_code` only lists `ERR_INVALID_DURATION`, `ERR_PAST_DEADLINE`, `ERR_CYCLIC_DEPENDENCY`. | Return `ERROR` with the failure reason string from `verify_schedule`, no DB write. |
| **OI-4** | Heap vs topological order | Diagram 4 (task pick) | Both are passed to `schedule_interval`, but how they combine is not stated. `heapq` on `(score, Task)` also fails on equal scores. | The heap picks the highest-priority task among those whose prerequisites are already placed. A tie-breaker (such as `task_id`) is needed for determinism. |
| **OI-5** | Priority formula | Diagrams 2 and 4 | `I(t)`, `H(t)`, `D(t)` and `w1`–`w3` are undefined. The mapping from `urgency_weight`, `importance_score`, `difficulty_factor` is unclear. | Formula shown as given, terms left generic. |
| **OI-6** | Anti-greedy thresholds | Diagrams 2 and 4 | `x`, `y`, `z` are TBD, and the rule is temporary. | Rule drawn as specified, with the example values from the guide. |
| **OI-7** | Soft daily cap | Diagram 4 (cap check) | "Time is running low" (description) and "remaining work exceeds the remaining 6 h caps" (guide) are different tests. The link to option C is unconfirmed. | Guide wording. |
| **OI-8** | Input and output schema | Diagram 4 (entry) | The description says the JSON schema is still to be added, while the guide lists a `Task` model. | Guide data models. To be confirmed with the parser-contract owners. |
 
# Academic Scheduling Assistant — System Architecture & Design

> **Document Overview**
>
> This document provides a complete architectural view of the **Academic Scheduling Assistant**, structured from high-level system boundaries down to internal components and runtime request-handling workflows.

### Table of Contents
1. [System Context Diagram](#1-system-context-diagram)
2. [System Component Diagram](#2-system-component-diagram)
3. [Request-Handling Flowchart](#3-request-handling-flowchart)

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
    
    sys["<b>Academic Scheduling Assistant</b><br/>[Software system]<br/><br/>Turns study requests written in everyday language into a conflict-free weekly schedule.<br/><br/>Contains: web UI, orchestrator, AI client, deterministic scheduler, local SQLite database."]:::system
    student["<b>Student</b><br/>[Person]<br/>undergraduate / graduate<br/>with limited time-management skills"]:::person
    llm["<b>LLM API</b><br/>[External system]<br/>language-understanding service"]:::external
    syl[("<b>Course syllabi & past-cohort statistics</b><br/>[Data source, loaded in advance]")]:::datasource
    lms["<b>University LMS / academic portal</b><br/>[External system — out of scope]"]:::outOfScope
    mail["<b>Email & messaging services</b><br/>[External system — out of scope]"]:::outOfScope

    title ~~~ student

    student -->|"Sends requests in everyday language,<br/>manual form input, answers to follow-up<br/>questions, approvals of subtasks"| sys
    sys -->|"Returns weekly calendar, confirmations,<br/>follow-up questions, overload warnings,<br/>refusals, offline-mode notice"| student
    sys -->|"Sends sanitized text to parse<br/>or a large task to decompose"| llm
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

*Internal modular breakdown across the Presentation, Validation & Safety, Orchestration, Deterministic Core, Retrieval, Fallback, AI, and SQLite Data layers.*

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

    subgraph L_ui["<b>Presentation Layer (Web UI)</b>"]
        ui_chat["<b>Chat Interface</b><br/>natural-language input"]:::ui
        ui_cal["<b>Weekly Calendar</b><br/>task blocks, DAG arrows"]:::ui
        ui_form["<b>Manual Task Form</b><br/>fallback / pre-filled fields"]:::ui
        ui_side["<b>Sidebar & Notifications</b><br/>summary table, overload options, offline notice"]:::ui
    end

    subgraph L_guard["<b>Validation & Safety Layer (R7)</b>"]
        g_san["<b>InputSanitizer</b><br/>injection / out-of-scope patterns"]:::guard
        g_val["<b>ConstraintValidator</b><br/>ranges, past deadline, hard-constraint check"]:::guard
        g_ref["<b>GuardrailResponder</b><br/>polite-refusal templates"]:::guard
        g_log["<b>AuditLogger</b><br/>SECURITY_ALERT / WARN events"]:::guard
    end

    subgraph L_orch["<b>Orchestration Layer (R5)</b>"]
        o_orch["<b>Orchestrator</b><br/>routes by intent, missing_fields, duration, dependencies, errors"]:::orch
        o_state["<b>StateManager</b><br/>session state, DraftTask"]:::orch
        o_clar["<b>ClarificationHandler</b><br/>follow-up questions, WAITING_FOR_CLARIFICATION"]:::orch
    end

    subgraph L_core["<b>Deterministic Scheduling Core (R2)</b>"]
        c_solver["<b>ScheduleSolver</b><br/>facade: build slots, order tasks, place, verify"]:::core
        c_dag["<b>DAGResolver</b><br/>Kahn topological sort, cycle detection"]:::core
        c_prio["<b>PriorityScorer</b><br/>PriorityScore + Max-Heap"]:::core
        c_greedy["<b>IntervalScheduler</b><br/>Greedy, earliest free slot"]:::core
        c_bt["<b>BacktrackingSolver</b><br/>only on local conflict"]:::core
        c_reopt["<b>ReoptimizationEngine</b><br/>preemption of lower-priority tasks"]:::core
    end

    subgraph L_ret["<b>Retrieval Services (R3)</b>"]
        r_tpl["<b>TemplateRetriever</b><br/>standard durations + provenance"]:::ret
        r_db["<b>DatabaseQueryService</b><br/>SQL filters, SUM(duration), peak-day check"]:::ret
    end

    subgraph L_fb["<b>Fallback Path (R5/R7)</b>"]
        f_rx["<b>RegexFallbackParser</b><br/>duration, date, priority keywords"]:::fb
        f_form["<b>ManualFormAdapter</b><br/>pre-fills form with recognised fields"]:::fb
    end

    subgraph L_ai["<b>AI Services (R4) — input understanding only</b>"]
        a_llm["<b>LLMService</b><br/>API client, 5 s timeout → LLMTimeoutError"]:::ai
        a_nlp["<b>NLParser</b><br/>text → JSON intent + entities"]:::ai
        a_dec["<b>TaskDecomposer</b><br/>> 4 h → subtasks"]:::ai
    end

    subgraph L_data["<b>Data Layer (SQLite)</b>"]
        d_fix[("<b>fixed_timetable</b><br/>classes, fixed commitments")]:::data
        d_task[("<b>tasks</b><br/>status, scheduled_slot, deps")]:::data
        d_tpl[("<b>study_templates</b><br/>hours, split, provenance")]:::data
        d_log[("<b>event_log</b><br/>SECURITY_ALERT / WARN")]:::data
    end

    x_api["<b>LLM API</b><br/>external service"]:::ext

    L_ui -->|"user text / form data"| L_guard
    L_guard -->|"sanitized, validated input"| L_orch
    L_orch -->|"schedule / re-optimise"| L_core
    L_orch -->|"templates & queries"| L_ret
    L_orch -->|"on LLM timeout"| L_fb
    L_orch -->|"parse / decompose"| L_ai
    L_orch -.->|"results, errors, notifications back to UI"| L_ui

    L_core <-->|"read slots / write schedule"| L_data
    L_ret -->|"SELECT"| L_data

    c_solver --> c_dag
    c_solver --> c_prio
    c_dag -->|"order"| c_greedy
    c_prio -->|"heap"| c_greedy
    c_greedy -->|"on conflict"| c_bt
    c_reopt -->|"preempt"| c_greedy

    a_nlp --> a_llm
    a_dec --> a_llm
    a_llm <-->|"HTTPS"| x_api
    f_rx -->|"partial fields"| f_form

    style L_ui fill:#f8fafc,stroke:#93c5fd,stroke-width:1.5px,color:#1e3a8a
    style L_guard fill:#fff1f2,stroke:#fca5a5,stroke-width:1.5px,color:#7f1d1d
    style L_orch fill:#faf5ff,stroke:#d8b4fe,stroke-width:1.5px,color:#581c87
    style L_core fill:#f0fdf4,stroke:#86efac,stroke-width:1.5px,color:#14532d
    style L_ret fill:#fff7ed,stroke:#fdba74,stroke-width:1.5px,color:#7c2d12
    style L_fb fill:#fefce8,stroke:#fde047,stroke-width:1.5px,color:#713f12
    style L_ai fill:#f0f9ff,stroke:#7dd3fc,stroke-width:1.5px,color:#0c4a6e
    style L_data fill:#f8fafc,stroke:#cbd5e1,stroke-width:1.5px,color:#0f172a
```

---

## 3. Request-Handling Flowchart

*End-to-end control flow for processing user input—covering security sanitization, LLM parsing with regex fallback, intent routing, template retrieval, task decomposition, DAG validation, greedy/backtracking slot assignment, and conflict/overload resolution.*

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

    start["<b>User request (chat or form)</b>"]:::startEnd
    san["<b>InputSanitizer</b><br/>scan for injection / out-of-scope"]:::guard
    d1{"<b>Adversarial or</b><br/>out-of-scope?"}:::guard
    d2{"<b>LLM API reachable</b><br/>(response < 5 s)?"}:::ai
    parse["<b>NLParser (LLM)</b><br/>intent + entities as JSON"]:::ai
    d3{"<b>Intent?</b>"}:::orch
    d4{"<b>Required fields</b><br/>missing?"}:::orch
    d5{"<b>Duration > 4 h?</b>"}:::orch
    val["<b>ConstraintValidator + DAGResolver</b><br/>value ranges, past deadline,<br/>Kahn cycle check"]:::core
    d7{"<b>Input valid?</b>"}:::core
    score["<b>PriorityScorer</b><br/>PriorityScore → Max-Heap"]:::core
    greedy["<b>IntervalScheduler (Greedy)</b><br/>earliest free slots around fixed<br/>commitments, ≤ 6 h/day, 15-min breaks"]:::core
    d8{"<b>Task cannot be</b><br/>placed (conflict)?"}:::core
    d9{"<b>Feasible before</b><br/>all deadlines?"}:::core
    verify["<b>ConstraintValidator (verify)</b><br/>no overlap, deadlines, DAG order,<br/>daily cap"]:::core
    save["<b>Save to SQLite</b><br/>update Weekly Calendar + chat confirmation"]:::startEnd
    done["<b>Done</b>"]:::startEnd

    refuse["<b>Guardrail Rejection Path</b><br/>log SECURITY_ALERT, polite refusal,<br/>no LLM / DB call (UC12)"]:::guard
    refuse_end["<b>Refusal sent</b>"]:::startEnd

    query["<b>DatabaseQueryService</b><br/>SQL SELECT, SUM(duration),<br/>peak-day check (UC04)"]:::ret
    query_end["<b>Stats table +</b><br/>highlighted calendar"]:::startEnd

    tpl["<b>TemplateRetriever</b><br/>standard duration + provenance,<br/>suggest to user (UC03)"]:::ret
    decomp["<b>TaskDecomposer (LLM)</b><br/>split into ≤ 4 h subtasks +<br/>dependency chain; user clicks Approve (UC05)"]:::ai

    bt["<b>BacktrackingSolver</b><br/>activated only on local conflict"]:::core
    fb["<b>RegexFallbackParser + pre-filled Manual Form</b><br/>log WARN: LLM_TIMEOUT_FALLBACK,<br/>show offline-mode notice (UC11)"]:::fb
    reopt["<b>ReoptimizationEngine</b><br/>preempt lower-priority task, re-queue<br/>it to next free slot (UC08)"]:::core
    clar["<b>Clarification Path</b><br/>state = WAITING_FOR_CLARIFICATION,<br/>save DraftTask, ask follow-up (UC06)"]:::orch
    rej["<b>Reject, no DB write</b><br/>ERR_INVALID_DURATION /<br/>ERR_PAST_DEADLINE /<br/>ERR_CYCLIC_DEPENDENCY (UC10)"]:::guard
    rej_end["<b>Specific errors shown</b>"]:::startEnd
    over["<b>Overload warning, shortfall Δ</b><br/>A: move low-priority task<br/>B: partial schedule<br/>C: raise daily limit (UC09)"]:::guard
    over_end["<b>Await user choice</b>"]:::startEnd

    start --> san
    san --> d1
    d1 -->|"No"| d2
    d1 -->|"Yes"| refuse
    refuse --> refuse_end

    d2 -->|"Yes"| parse
    d2 -->|"No (timeout / error)"| fb
    fb -->|"structured fields"| parse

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
    d7 -->|"Yes"| score
    d7 -->|"No"| rej
    rej --> rej_end

    score --> greedy
    greedy --> d8
    d8 -->|"No"| d9
    d8 -->|"Yes"| bt
    bt --> d9

    d9 -->|"Yes"| verify
    d9 -->|"No"| over
    over --> over_end

    verify --> save
    save --> done
```
### Layer & Flow Color Key

| Color Theme | Layer / Responsibility | Associated Requirement |
| :--- | :--- | :--- |
| **Blue (`#dbeafe` / `#e0f2fe`)** | Presentation UI & AI Input Understanding | Web UI / R4 |
| **Red (`#fee2e2`)** | Validation, Safety & Guardrails | R7 (UC09, UC10, UC12) |
| **Purple (`#f3e8ff`)** | Orchestration, Routing & Session State | R5 (UC06) |
| **Green (`#dcfce7`)** | Deterministic Scheduling Core (DAG, Heap, Greedy, Backtracking) | R2 (UC08) |
| **Orange (`#ffedd5`)** | Retrieval Services (Study Templates & SQL Analytics) | R3 (UC03, UC04) |
| **Yellow (`#fef9c3`)** | Offline / Timeout Fallback Path (Regex + Manual Form) | R5 / R7 (UC11) |
| **Slate (`#f1f5f9`)** | SQLite Persistence & Terminal Flow States | Data Layer |
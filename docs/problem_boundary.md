# R1: Problem Boundary and Representative Use Cases

## 1. Target Users and Pain Points

**Target users.** Undergraduates and graduates who struggles with time management. Their academic lives typically include fixed on-campus lectures and practical sessions, numerous laboratory assignments, group projects, and examinations.

**Pain points.** Students' free time is fragmented into intervals between classes. They often receive task requirements in informal, unstructured natural language and tend to estimate completion time inaccurately. This can lead to missed deadlines (deadline overload) or conflicts with part-time work and leisure activities.

## 2. Problem Abstraction

### 2.1 Time Representation

A working week is discretized into 15-minute time slots across a 24-hour grid.

### 2.2 Fixed Commitments

The set of fixed commitments, \(F\), consists of time slots that cannot be moved, such as on-campus class schedules and other fixed activities.

### 2.3 Tasks

The set of tasks to be scheduled is \(T\). Each task \(t_i \in T\) is represented by the following attributes:

- `id`, `title`: Task identifier and task name.
- `duration` (\(d_i\)): Estimated time required to complete the task, measured in hours or minutes.
- `deadline` (\(dl_i\)): The time by which the task must be completed.
- `priority_level` (\(p_i \in \{1..5\}\)): Importance assigned by the user or the system.
- `dependencies` (\(dep_i\)): A list of task IDs that must be completed before \(t_i\).
- `is_splittable` (Boolean): Indicates whether the task can be divided across multiple sessions or must be completed in one uninterrupted session.

## 3. Constraints and Explicit Technical Trade-offs

### 3.1 Hard Constraints — Must Be Satisfied 100%

- No task may overlap with the fixed-commitment set \(F\), or with another scheduled task.
- Task \(t_i\) may be scheduled only after every task in \(dep_i\) has been completed.
- The end time of \(t_i\) must be \(\le dl_i\). If this cannot be satisfied, the system must issue an overload warning rather than scheduling the task beyond the deadline.
- The total number of self-study/work hours scheduled per day must not exceed a maximum threshold (for example, \(\le 6\) hours/day), to avoid exhaustion.

### 3.2 Soft Constraints — Optimize as Much as Possible

- Prefer scheduling tasks with higher Priority Scores in earlier available time slots during the week.
- Avoid fragmenting a task into sessions shorter than one hour.

### 3.3 Explicit Trade-offs to Document

**Trade-off 1: AI versus algorithms.** Using an LLM to understand natural-language requests makes the user experience more flexible, but introduces latency and the risk of incorrect extraction. The team therefore uses the LLM only at the input-understanding layer (with deterministic rule fallbacks), while the scheduling layer uses fully deterministic algorithms to ensure speed and absolute accuracy.

**Trade-off 2: Naive Greedy versus Anti-Greedy + Backtracking.** Naive earliest-fit Greedy packing runs quickly (\(O(N \log N)\)) but causes single-day cramming and cognitive burnout. The team enforces Anti-Greedy multi-day pacing (daily hard caps, per-task daily chunk limits, and 15-minute recovery buffers) combined with Kahn's DAG topological sorting and backtracking on local conflicts.

## 4. Twelve Representative Use Cases

Requirement R1 calls for 8–12 use cases. Two use cases are to be documented in detail according to the required format: **Input → pipeline flow through the system layers → expected output**.

The 12 use cases are divided evenly across six feature groups so that all team members can understand the system architecture.

### 4.1 Use Cases 1–2: Direct Scheduling

- **UC1:** Add a single task with all required information in natural language (for example, “Work on Calculus exercises for two hours before Wednesday evening; high priority”).
- **UC2:** Add multiple tasks in a single message and automatically schedule them into available time slots during the week.

### 4.2 Use Cases 3–4: Template Retrieval (R3)

- **UC3:** The user enters a familiar task without specifying its duration (“Review for the OOP midterm before Friday”). The system searches the Knowledge Base for a standard duration, includes its provenance, and suggests the estimate to the user.
- **UC4:** The user queries their schedule and upcoming tasks, filtering by urgency or course.

### 4.3 Use Cases 5–6: AI Decomposition and Clarification (AI R4 and Clarification R5)

- **UC5:** The user enters an overly large goal (“Complete the Computational Thinking project report, requiring 12 hours, before Sunday”). The system routes the request to AI to divide it into four subtasks before scheduling.
- **UC6:** The user enters a vague request that lacks both a deadline and a duration (“Remind me to do the lab”). The system activates the Clarification Path to collect the missing information.

### 4.4 Use Cases 7–8: Dependency Constraints and Schedule Re-optimization (DSA R2)

- **UC7:** Schedule a sequence of tasks with dependencies represented by a directed acyclic graph (DAG), for example: “Database design (2 h)” → “Write backend code (4 h)” → “Integration testing (2 h).”
- **UC8:** When the user reports an unexpected unavailability or inserts an urgent task, the system recalculates the schedule and moves lower-priority tasks to other available slots.

### 4.5 Use Cases 9–10: Conflict and Overload Handling (Verification)

- **UC9:** Detect overload when the total work required is 15 hours but only 8 free hours remain before the deadline. The system refuses to schedule tasks indiscriminately and offers two remedies: extend the deadline or reduce the required duration.
- **UC10:** Detect logical errors in the user's request, such as a deadline in the past or a circular dependency \(A \rightarrow B \rightarrow A\), and report the errors clearly.

### 4.6 Use Cases 11–12: Fallback and Safety (Fallback and Safety R7)

- **UC11:** If the AI API connection is lost or times out, the system automatically switches to a structured fallback UI form or basic keyword parsing.
- **UC12:** If the user submits an out-of-scope request (“Write me a poem”) or attempts a prompt-injection attack, the system detects it and politely refuses.

## 5. Explicit Non-Goals

The system is not intended to:

- Serve as a multi-department project-management system for enterprises.
- Automatically send emails or messages, or interact with the university's learning-management/academic portal.
- Act as a psychological-support chatbot or solve assignments on behalf of students.

## 6. Measurable Success Criteria

- **Hard-constraint satisfaction:** 100% of generated schedules must avoid conflicts with fixed commitments and must not violate DAG dependency order.
- **Entity-extraction accuracy:** At least \(\ge 85\%\) of the fields (`title`, `duration`, `deadline`, `priority`) must be extracted correctly across a test set of 50 cases.
- **Fallback and guardrail reliability:** 100% of API-failure and prompt-injection cases in the test set must be handled without crashing the program.

## 7. Use-Case Writing Template Based on Computational Thinking

All five team members should write the 12 use cases in a consistent format, following the assignment's seven-step sequence:

`REQUEST → UNDERSTAND → ROUTE → RETRIEVE / COMPUTE → REASON → VERIFY → RESPOND / ACT`

### Use Case [Number]: [Use Case Name]

- **Related requirements:** [For example: R2, R4, R5]
- **Scenario:** [A brief description of the student's context]

**1. REQUEST (User input)**

> “[Example user request: ‘I need to finish the DSA lab, which will take about three hours, before 11 p.m. this Thursday; it is very important.’]”

**2. UNDERSTAND (Information extraction)**

- Intent: `ADD_TASK`
- Extracted entities: `title="Complete DSA lab"`, `duration=180m`, `deadline="Thu 23:00"`, `priority="HIGH"`, `missing_fields=[]`

**3. ROUTE (Orchestration decision)**

- Confirm that all required fields (`title`, `duration`, `deadline`) are present and `duration <= 4h`; route directly to the **Deterministic Scheduler (R2)**.

**4. RETRIEVE / COMPUTE (Retrieval and computation)**

- Retrieve fixed commitments and free slots from SQLite before `Thu 23:00`.
- Calculate `PriorityScore` and insert the task into a `Max-Heap`.

**5. REASON (Scheduling / reasoning)**

- The Greedy algorithm selects the most suitable available slot (for example, `Wed 14:00 - 17:00`).

**6. VERIFY (Constraint checking)**

- Check that the task does not overlap with fixed classes (Pass), ends before `Thu 23:00` (Pass), and that Wednesday's scheduled study time is \(\le 6\) hours (Pass).

**7. RESPOND / ACT (Response and UI update)**

- Save the task to SQLite and display `Complete DSA lab (Wednesday, 14:00 - 17:00)` on the web calendar, together with a confirmation message.

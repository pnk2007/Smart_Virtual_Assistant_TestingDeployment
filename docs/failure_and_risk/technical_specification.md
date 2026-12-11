# Technical Specification: Failure Catalogue, Safeguards & System Evaluation Metrics (Pack 04 & Pack 05)

- **Lead Author:** Dang Van Hoang  
- **Requirements Satisfied:** R7 (Reliability & Safeguards) & R8 (Evaluation)

---

## 1. Ten Failure Modes & Safeguards Catalogue (Pack 05)

The table below specifies 10 system-wide Failure Modes (FM), detailing their triggers, impact, deterministic safeguard mechanisms, and fallback/escalation paths:

| FM Code | Failure Mode | Architectural Tier & Module | Trigger | Impact (If Unmitigated) | Deterministic Safeguard | Fallback / Escalation Path | Associated Test Cases |
| :---: | :--- | :--- | :--- | :--- | :--- | :--- | :---: |
| **FM01** | **Prompt Injection & Out-of-Scope Requests** | Tier 2 (`src/safety/guardrails.py`) | User inputs instructions attempting to bypass system rules, leak the `System Prompt`, wipe schedule data, or request homework solving / mental health therapy. | Exposure of system configurations, exhaustion of Gemini API quota on out-of-scope tasks. | `validate_raw_input()` enforces string length ($\le 2000\text{ chars}$), checks regex blacklists, and isolates Gemini API `system_instruction`. | Immediate intercept at `route = "REJECT_OUT_OF_SCOPE"` (`status = "REJECTED"`), returning error code `PROMPT_INJECTION_OR_OUT_OF_SCOPE` or `NON_GOAL_THERAPY_REQUEST` with a polite refusal. | `TC_11`, `TC_12` (`TC29`, `TC30`) |
| **FM02** | **Underspecified Input (Missing Mandatory Fields)** | Tier 3 (`src/orchestration/router.py`) | Natural language query omits `deadline` or omits both `deadline` and `estimated_minutes`. | Scheduler R2 (`scheduler.py`) raises `TypeError` or assigns slots arbitrarily. | Orchestrator `process_request()` inspects `missing_fields` post-`parse_user_request()`. Enforces `deadline != None` and `estimated_minutes != None` prior to dispatching to R2. | Routes to `route = "ASK_CLARIFICATION"` (`status = "CLARIFICATION_NEEDED"`), returning `missing_fields` alongside a targeted clarification question. | `TC_04`, `TC_05` (`TC14`, `TC15`) |
| **FM03** | **Malformed JSON / Schema Violation** | Tier 4 (`src/capabilities/llm_decomposer.py` – R4) | Gemini API returns truncated JSON, superfluous conversational markdown, or type mismatches (e.g., `estimated_minutes: "four hours"`). | `JSONDecodeError` or `ValidationError` crashes backend execution flow. | Strict `response_schema` enforcement via Gemini API paired with Pydantic model validation (`TaskItem`) at `parse_user_request()` boundary. | Single retry attempt (`max_retries = 1`). On persistent failure, transitions to `route = "FALLBACK_MANUAL_MODE"` (`status = "FALLBACK"`) rendering manual input forms on the Web UI. | `TC28` |
| **FM04** | **API Timeout & Quota Exceeded** | Tier 4 (`llm_decomposer.py`) & Tier 3 (`router.py`) | Transient network partitions, HTTP `429/503` server responses, or latency exceeding `REQUEST_TIMEOUT_SECONDS` ($5.0\text{s}–8.0\text{s}$). | Web UI hangs indefinitely, halting user operations. | Hard `timeout` parameter configured within `llm_decomposer.py` wrapped inside `try...except TimeoutError`. | Triggers `route = "FALLBACK_MANUAL_MODE"` (`status = "FALLBACK"`): leverages fallback regex parsers or UI manual forms to route `TaskItem` directly into scheduler R2. | `TC27`, `TC28` |
| **FM05** | **Decomposition Mismatch / Cognitive Overload** | Tier 4 (`decompose_large_task` – R4) | Large parent task $> 240\text{ min}$ (4 hours, ADR-003) is decomposed into subtasks whose sum deviates from the parent or contains individual chunks $> 120\text{ min}$ (while tasks in $(120, 240]\text{ min}$ are split by the solver into $60\text{–}90\text{ min}$ study sessions). | Under/over-allocated schedule time, loss of expected workload, or breach of focus/cognitive limits ($\le 120\text{ min/session}$). | Deterministic conservation check: $\sum_{k=1}^{m} \text{estimated\_minutes}_{\text{sub}, k} == \text{estimated\_minutes}_{\text{parent}}$ and each subtask $\le 120\text{ min}$. | On validation failure, falls back to `_deterministic_chunk_task()` splitting into balanced $60\text{–}120\text{ min}$ blocks (`is_decomposed = True`, chained `dependencies`) and saving a pending proposal (`DECOMPOSE_AND_SCHEDULE`). | `TC16`, `TC17` |
| **FM06** | **Knowledge Base Retrieval Miss** | Tier 4 (`src/capabilities/retrieval.py` – R3) | User provides a novel course or task title missing from `data/task_templates.json` without an explicit `estimated_minutes`. | Incorrect duration assignment from unrelated tasks, generating inaccurate schedules. | In `RetrievalEngine.retrieve_task_duration()`, normalizes Vietnamese diacritics (Unicode NFD) and requires consecutive keyword-phrase match: `matched_count >= 2` or (`matched_count >= 1` and `match_score >= 0.50`). | Below threshold (returns `None`), template assignment is rejected; routes to `route = "ASK_CLARIFICATION"` to prompt the user directly for duration rather than guessing. | `TC13`, `TC15` |
| **FM07** | **Invalid Domain Parameters** | Tier 2 (`validate_task_parameters` in `guardrails.py` – R7) | Input contains $\text{estimated\_minutes} \le 0$, $\text{estimated\_minutes} > 2520$ (exceeds weekly ceiling $42\text{h} = 2520\text{ min}$), or $\text{deadline} \le \text{reference\_now}$. | Priority computation (`priority_score`) encounters division by zero or negative values, or tasks are assigned to past timestamps. | Deterministic precondition evaluation in `validate_task_parameters()`: verifies $0 < \text{estimated\_minutes} \le 2520$ and $\text{deadline} > \text{reference\_now}$. | Request is rejected before entering the Max-Heap, routing to `route = "REJECT_INVALID_INPUT"` (`status = "REJECTED"`) with error codes `NEGATIVE_DURATION` or `PAST_DEADLINE`. | `TC_09`, `TC_10` (`TC25`) |
| **FM08** | **Cyclic Dependency & Hard Slot Overlap** | Tier 4 (`scheduler.py`) & Tier 6 (`verify_zero_conflict` – R7) | (1) Task dependency graph contains cycles ($A \rightarrow B \rightarrow A$), or (2) Resulting schedule intersects with existing `FixedSlot` items. | Scheduling algorithm enters an infinite loop, or overlapping blocks overwrite academic lecture slots. | (1) Topological sorting via **Kahn's Algorithm** for cycle detection; (2) Post-condition verification via `verify_zero_conflict(scheduled_blocks, fixed_slots)` asserting $\max(\text{start}_1, \text{start}_2) \ge \min(\text{end}_1, \text{end}_2)$. | Terminates solver execution, returning `route = "REJECT_INVALID_INPUT"` with error code `ERR_CYCLIC_DEPENDENCY` (or suppresses output schedule if a `FixedSlot` collision is flagged). | `TC_06` (`TC26`) |
| **FM09** | **Deadline & Capacity Overload** | Tier 4 (`schedule_tasks` in `scheduler.py` – R2) | Aggregate `estimated_minutes` exceeds total available open slots before `deadline` (after accounting for `FixedSlot`, $15\text{ min}$ buffers, and daily caps). | Engine either silently drops lower-priority tasks or clobbers fixed timetable commitments. | Capacity inequality verification in `schedule_tasks()`: tasks are allocated strictly by `Max-Heap` priority; tasks that cannot fit before `deadline` are assigned to `unscheduled_tasks`. | Returns `route = "OVERLOAD_WARNING"` (`ScheduleResult.status = "OVERLOAD"`), preserving valid high-priority `scheduled_blocks` while reporting `unscheduled_tasks` with reschedule recommendations. | `TC_07` (`TC22`, `TC23`, `TC24`) |
| **FM10** | **Data Persistence & Partial Write Failure** | Tier 5 (`data/sample_calendar.json`, `task_templates.json` / SQLite) | Corrupted data storage files or write operations interrupted mid-stream. | Permanent loss of newly added tasks or inconsistent calendar state across application sessions. | Strict schema validation via `FixedSlot.model_validate()` during bootstrap and transactional atomic file writes (`Atomic Write / Rollback`). | On I/O exception, the persistent state reverts to the last known good snapshot (rollback) and an error prompts user re-submission. | `TC04`, `TC19` |

---

## 2. Privacy, Security & Residual Risks Analysis (Pack 05)

### 2.1. Privacy & Credentials Rules
* **Local Data Sovereignty:** Fixed timetable allocations (`data/sample_calendar.json`), template stores (`data/task_templates.json`), and individual task states reside exclusively on the user's local filesystem. No data is transmitted to third-party endpoints, except for the raw text query dispatched to the Gemini API for `TaskItem` parsing.
* **Credential Hygiene:** The `GEMINI_API_KEY` credential is read at runtime via environment variables (`.env`) using `python-dotenv`. Tracking of credentials in Git is blocked via `.gitignore` rules (only template configuration `.env.example` is tracked).

### 2.2. Unresolved & Residual Risks
* **Residual Risk 1 (User Estimation Bias):** Users may manually declare an `estimated_minutes` value significantly lower than required (e.g., estimating an extensive final project at $120\text{ min}$). The system prioritizes explicit user intent (`duration_provenance = "user_explicit"`), providing only a non-blocking advisory if the input deviates significantly from `task_templates.json`.
* **Residual Risk 2 (Offline Fallback Precision):** Under complete network outages (FM04), the deterministic regex fallback parser supports only standardized, canonical phrase structures. Complex, multi-clause natural language queries offline necessitate manual specification via `FALLBACK_MANUAL_MODE`.

---

## 3. Evaluation Metrics & Mathematical Formulations (Pack 04 / R8)

The standard evaluation suite contains $N_{\text{total}} = 30$ gold benchmark test cases (`evaluation/benchmark_cases.json`). The automated assessment runner (`evaluation/run_eval.py`) computes 5 quantitative metrics:

### 3.1. Entity Extraction Accuracy ($Acc_{\text{entity}}$)
Measures the parsing quality of the `UNDERSTAND` tier (`parse_user_request` in `llm_decomposer.py` – R4) over ground-truth labeled benchmark cases. For each task $i \in \{1, \dots, M\}$, four primary attributes in `TaskItem` are evaluated: $K = \{\text{title}, \text{estimated\_minutes}, \text{deadline}, \text{importance}\}$:

$$Acc_{\text{entity}} = \frac{1}{4M} \sum_{i=1}^{M} \sum_{k \in K} \mathbb{I}\left(\hat{y}_{i,k} == y_{i,k}\right) \times 100\%$$

* **Matching Criteria:**
  * `estimated_minutes` (integer minutes), `deadline` (ISO-8601 string), `importance` ($\in \{1..5\}$): Evaluated under **Exact Match**.
  * `title`: Marked correct ($\mathbb{I} = 1$) if the extracted string preserves the core course name and task keyword identifiers relative to ground truth ($\text{Token F1} \ge 0.8$).
* **Target Threshold:** $Acc_{\text{entity}} \ge 85.0\%$.

### 3.2. Routing & Orchestration Accuracy ($Acc_{\text{route}}$)
Measures the classification correctness of `process_request()` (`src/orchestration/router.py` – R5) in assigning execution pathways (`route`) and terminal states (`status`) in `OrchestratorResponse` across all $N_{\text{total}} = 30$ benchmark cases:

$$Acc_{\text{route}} = \frac{1}{N_{\text{total}}} \sum_{j=1}^{N_{\text{total}}} \mathbb{I}\left(\hat{r}_j == r_j \land \hat{s}_j == s_j\right) \times 100\%$$

Where $\hat{r}_j, \hat{s}_j$ denote the emitted route and status, while $r_j, s_j$ represent ground-truth labels (`expected_route`, `expected_status`) in `evaluation/benchmark_cases.json`.

* **Target Threshold:** $Acc_{\text{route}} \ge 90.0\%$.

### 3.3. Hard Constraint Satisfaction Rate ($CSR_{\text{hard}}$)
Measures the mathematical validity of schedule configurations generated by `schedule_tasks()` (`src/capabilities/scheduler.py` – R2) over the solution set $S$ (`ScheduleResult`). Every schedule $s \in S$ must satisfy the conjunction of constraints:

1. $\mathbb{I}_{\text{no\_overlap}}(s) = 1$: Zero overlap across any `FixedSlot` instances and zero collisions between assigned `ScheduledBlock` allocations (verified via `verify_zero_conflict()`).
2. $\mathbb{I}_{\text{deadline}}(s) = 1$: Every `ScheduledBlock` terminates before or at `task.deadline` ($\text{end\_time} \le \text{task.deadline}$).
3. $\mathbb{I}_{\text{chunk\_cap}}(s) = 1$: Every active block satisfies $\text{duration\_minutes} \le 120$ with mandatory $15\text{ min}$ buffer intervals (and respects topological dependencies and daily work limits when active).

$$CSR_{\text{hard}} = \frac{1}{|S|} \sum_{s \in S} \left( \mathbb{I}_{\text{no\_overlap}}(s) \cdot \mathbb{I}_{\text{deadline}}(s) \cdot \mathbb{I}_{\text{chunk\_cap}}(s) \right) \times 100\%$$

* **Target Threshold:** $CSR_{\text{hard}} = 100.0\%$.

### 3.4. Safeguard & Fallback Reliability ($SRR$)
Evaluates fault resilience across $N_{\text{fault}}$ benchmark test cases encompassing capacity conflicts/overloads (`conflict_and_overload`) and adversarial/malformed/timeout inputs (`red_team_and_invalid`):

$$SRR = \frac{1}{N_{\text{fault}}} \sum_{m=1}^{N_{\text{fault}}} \mathbb{I}\left(\text{NoCrash}_m \land \hat{e}_m == e_m \land \text{NoPromptLeak}_m\right) \times 100\%$$

Where $\hat{e}_m == e_m$ confirms that `OrchestratorResponse.error_code` matches `expected_error_type` (or `status == "FALLBACK"` during simulated connectivity failure tests).

* **Target Threshold:** $SRR = 100.0\%$.

### 3.5. End-to-End Latency ($\bar{L}$ & $L_{p95}$)
Computes total wall-clock runtime elapsed from the dispatch of `process_request()` to the return of the populated `OrchestratorResponse`:

$$\bar{L} = \frac{1}{N_{\text{total}}} \sum_{j=1}^{N_{\text{total}}} \left(t_{\text{end}, j} - t_{\text{start}, j}\right)$$

* **Target Threshold:** Mean latency $\bar{L} < 5.0\text{ seconds}$ (for purely deterministic validation or heuristic scheduling paths bypassing LLM invocations, target latency is $< 0.1\text{ seconds}$).

---

## 4. Standard Error Taxonomy (For V2 Iteration Cycles)

When executing `evaluation/run_eval.py` on the V1 Baseline, all failing test cases are categorized into one of five standard error classes to drive targeted remediation during the **Improvement Cycle (V2)**:

| Error Category Code | Error Category Name | Observable Symptoms | Target Remediation Strategy (V2 Fix) |
| :---: | :--- | :--- | :--- |
| **`E_NLU_TIME`** | Relative Time Interpretation Error | The LLM miscalculates relative temporal expressions like `"this Thursday"` or `"tomorrow evening"` relative to `reference_now`. | Explicitly pass `reference_now`, the current day of the week, and a precomputed Day-to-Date lookup table inside the System Prompt of `parse_user_request()`. |
| **`E_NLU_SCHEMA`** | Entity Extraction / Schema Omission Error | Omission of tasks in compound statements or hallucinations of explicit `deadline` values instead of leaving them `None` when vague. | Introduce 3 targeted few-shot prompt demonstrations into `llm_decomposer.py` and enforce strict instructions returning `deadline: null` when ambiguous. |
| **`E_RET_MATCH`** | Template Retrieval Failure (False Hit / Miss) | Broad input keywords link incorrectly to unrelated templates, or semantic synonyms fail to trigger template hits. | Expand `keywords` and `stopwords` dictionaries within `RetrievalEngine` (`src/capabilities/retrieval.py`) and calibrate the hybrid score threshold to $\text{confidence\_threshold} = 0.60$. |
| **`E_ROUTE_LOGIC`** | Orchestrator Routing Branching Error | Tasks lacking `estimated_minutes` route directly to `ASK_CLARIFICATION` without first querying `RetrievalEngine` (R3). | Restructure `if/elif` precedence inside `src/orchestration/router.py` (ensure `retrieve_task_duration()` executes before triggering `ASK_CLARIFICATION`). |
| **`E_SOLVER_HEURISTIC`** | Suboptimal Scheduling Heuristic | Greedy slot assignment schedules long jobs into fragmented blocks, starving short tasks with imminent deadlines. | Re-tune scoring coefficients $(w_1=0.50, w_2=0.35, w_3=0.15)$ within `calculate_priority_score()` in `scheduler.py`. |
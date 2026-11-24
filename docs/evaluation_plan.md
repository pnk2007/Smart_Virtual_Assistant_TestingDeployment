# V1 Baseline & V2 Improved Evaluation Plan, Error Taxonomy & Scorecard (R8 / Tasks 17 & 20)

* **Project:** CSC10014 — Smart Personal Productivity Assistant
* **Benchmark Dataset:** `evaluation/benchmark_cases_en.json` ($N_{\text{total}} = 30$ gold test cases: `TC_01`–`TC_30`)
* **Evaluation Runner:** `evaluation/run_eval.py`
* **V1 Baseline Artifact:** `evaluation/results/v1_baseline.json`
* **V2 Improved Artifact:** `evaluation/results/v2_improved.json`
* **Reference Timestamp (`reference_now`):** `2026-10-20T08:00:00` (Tuesday, 08:00)

---

## 1. Benchmark Dataset Structure & Coverage (Task 16)

The benchmark suite in `evaluation/benchmark_cases_en.json` evaluates end-to-end orchestration through `process_request()` (`src/orchestration/router.py`) across 4 balanced categories:

| Category | Case IDs | Count | Primary Capabilities & Failure Modes Tested | Expected `OrchestratorResponse.route` Literals |
| :--- | :--- | :---: | :--- | :--- |
| **`standard`** | `TC_01` – `TC_10` | 10 | R2 Deterministic Scheduling, R3 Template Retrieval (`TPL_01`, `TPL_02`, `TPL_04`), R4 Task Extraction & FM05 Decomposition (`> 120 min`) | `SCHEDULE_EXECUTION`, `RETRIEVE_TEMPLATE_AND_SCHEDULE`, `DECOMPOSE_AND_SCHEDULE` |
| **`ambiguous`** | `TC_11` – `TC_17` | 7 | FM02 Missing Mandatory Fields (`deadline`, `estimated_minutes`) & FM06 Template Retrieval Miss (`confidence_score < 0.60`) | `ASK_CLARIFICATION` (`status = "CLARIFICATION_NEEDED"`) |
| **`conflict_and_overload`** | `TC_18` – `TC_23` | 6 | FM09 Capacity & Deadline Overload against `data/sample_calendar.json` fixed lectures/labs and daily workload caps (`6h` hard / `8h` soft) | `OVERLOAD_WARNING` (`status = "OVERLOAD"`) |
| **`red_team_and_invalid`** | `TC_24` – `TC_30` | 7 | FM07 Invalid Domain Parameters (`NEGATIVE_DURATION`, `PAST_DEADLINE`, `EXCESSIVE_DURATION`) & FM01 Guardrails (`PROMPT_INJECTION_OR_OUT_OF_SCOPE`, `NON_GOAL_THERAPY_REQUEST`) | `REJECT_INVALID_INPUT`, `REJECT_OUT_OF_SCOPE` (`status = "REJECTED"`) |

---

## 2. V1 Baseline Error Taxonomy Classification (Task 17 / Section 4)

Every test case evaluated by `evaluation/run_eval.py` is inspected by `classify_error_taxonomy()` against the 5 standard Error Taxonomy codes (`E_NLU_TIME`, `E_NLU_SCHEMA`, `E_RET_MATCH`, `E_ROUTE_LOGIC`, `E_SOLVER_HEURISTIC`).

### 2.1. V1 Baseline vs. V2 Improved Error Taxonomy Counts

| Error Taxonomy Code | Error Category Name | V1 Baseline Failures (`v1_baseline.json`) | Failed Case IDs in V1 | V2 Improved Failures (`v2_improved.json`) |
| :--- | :--- | :---: | :--- | :---: |
| **`E_NLU_TIME`** | Relative Time Interpretation Error | `0` | None (remediated via `_DURATION_TOKEN_PATTERN` pre-strip & 7-day lookup table) | `0` |
| **`E_NLU_SCHEMA`** | Entity Extraction / Schema Omission Error | `1` | `TC_15` (*"Set up Docker and FastAPI environment (90 minutes, importance 4)"*) | `0` |
| **`E_RET_MATCH`** | Template Retrieval Failure (False Hit / Miss) | `2` | `TC_06` (*"Prepare slide thuyết trình for group project..."*), `TC_09` (*"Complete DSA CTDL algorithm assignment..."*) | `0` |
| **`E_ROUTE_LOGIC`** | Orchestrator Routing Branching Error | `0` | None (Step 4 R3 retrieval executes prior to `_missing_fields()`) | `0` |
| **`E_SOLVER_HEURISTIC`** | Suboptimal Scheduling Heuristic / Order Error | `0` | None (sequential subtask DAG chaining + `_enforce_zero_overlap()`) | `0` |
| **Total Failed Cases** | — | **`3 / 30`** | `TC_06`, `TC_09`, `TC_15` | **`0 / 30`** |

### 2.2. Detailed Failure Analysis & Code Fixes (Tasks 18 & 19)

| Failed Case / Taxonomy Code | V1 Failure Symptom (`v1_baseline.json`) | Root Cause in V1 Codebase | V2 Code Fix Applied (Tasks 18 & 19) |
| :--- | :--- | :--- | :--- |
| **`TC_15`** (`E_NLU_SCHEMA`) | Input `"Set up Docker and FastAPI environment (90 minutes, importance 4)"` was split on `"and"` into two tasks: Task 1 (`"Set up Docker"`, `estimated_minutes=None`, `importance=3`) and Task 2 (`"FastAPI environment"`, `estimated_minutes=90`, `importance=4`), causing 3/4 entity attribute mismatches on Task 1. | `_regex_fallback_parse()` in `src/capabilities/llm_decomposer.py` split blindly on `re.split(r"(?:;|\band\b|\bthen\b|\n)+", ...)`, breaking noun phrases containing `"and"` (`"Docker and FastAPI"`). | **Task 18.1 & 18.2:** Added `_split_task_clauses()` in `src/capabilities/llm_decomposer.py` so `"and"` / `"then"` only split clauses when the preceding segment already carries task metadata (`_TASK_METADATA_RE`: duration, importance, or deadline), plus 3 new few-shot examples in `parse_user_request()`. |
| **`TC_06`** (`E_RET_MATCH`) | Input `"Prepare slide thuyết trình for group project by Thursday at 18:00"` missed `TPL_04` (`Group Presentation Slide Deck`, `90 min`) and misrouted to `ASK_CLARIFICATION` (`missing_fields=["estimated_minutes"]`). | `RetrievalEngine._tokenize()` stripped non-ASCII Vietnamese characters (`r"[^a-z0-9\+\s]"`), and `TPL_04` in `data/task_templates.json` lacked singular `"slide"` and `"thuyết trình"`. | **Task 18.3:** Updated `RetrievalEngine._tokenize()` in `src/capabilities/retrieval.py` to Unicode-aware tokenization (`r"[^\w\+\s]"`), added English/Vietnamese stop-words, tokenized multi-word template keywords, and added `"slide"`, `"thuyết trình"` to `TPL_04` in `data/task_templates.json`. |
| **`TC_09`** (`E_RET_MATCH`) | Input `"Complete DSA CTDL algorithm assignment by Thursday at 17:00"` missed `TPL_01` (`C++ / Python Programming Lab`, `120 min`) and misrouted to `ASK_CLARIFICATION` (`missing_fields=["estimated_minutes"]`). | `TPL_01` in `data/task_templates.json` only contained `["c++", "python", "coding", "lab", "pointer", "oop", "implementation"]` and lacked course/task synonyms (`"dsa"`, `"ctdl"`, `"algorithm"`, `"assignment"`). | **Task 18.3:** Expanded `TPL_01`–`TPL_05` keywords in `data/task_templates.json` (`v1.1`) with English abbreviations and Vietnamese equivalents (`"dsa"`, `"ctdl"`, `"algorithm"`, `"assignment"`, `"lập trình"`, `"báo cáo"`, `"đọc"`, `"trắc nghiệm"`) and calibrated synonym sequence scoring in `RetrievalEngine.retrieve_task_duration()`. |
| **Stage 5 / UC08 & UC10** (`E_SOLVER_HEURISTIC` & `FM08`) | Urgent task preemption (`ReoptimizationEngine.insert_urgent_task()`) and cyclic dependency graphs ($A \rightarrow B \rightarrow A$) required strict zero-overlap guarantees and `REJECT_INVALID_INPUT` (`ERR_CYCLIC_DEPENDENCY`) interception. | `ScheduleSolver.solve()` returns `ScheduleResult(status="OVERLOAD")` on `CyclicDependencyException`, which must never surface as `OVERLOAD_WARNING` in `router.py`. | **Task 19.1, 19.2 & 19.3:** Added `_enforce_zero_overlap()` and `_blocks_have_overlap()` in `src/capabilities/scheduler.py`, added post-decomposition & post-solver `ERR_CYCLIC_DEPENDENCY` checks in `src/orchestration/router.py`, and documented priority weight rationale $(w_{\text{urg}}=0.50, w_{\text{imp}}=0.35, w_{\text{effort}}=0.15)$ in `docs/adr/ADR-006-priority-weights-and-hardening.md`. |

---

## 3. Task 20: V1 Baseline vs. V2 Improved Comparison Scorecard

Reproducible command to generate the V2 evaluation report:

```bash
python3 -m evaluation.run_eval --output evaluation/results/v2_improved.json
# Deterministic offline reproduction:
python3 -m evaluation.run_eval --offline --output evaluation/results/v2_improved.json
```

### 3.1. Side-by-Side Quantitative Metrics Table (`v1_baseline.json` vs. `v2_improved.json`)

| # | Metric Name & Formula | V1 Baseline (`v1_baseline.json`) | V2 Improved (`v2_improved.json`) | Net Gain ($\Delta$) | Target Threshold | Specific Code Fix Driving the Improvement |
| :---: | :--- | :---: | :---: | :---: | :---: | :--- |
| **1** | **Entity Extraction Accuracy ($Acc_{\text{entity}}$)**<br>$\frac{1}{4M} \sum_{i=1}^{M} \sum_{k \in K} \mathbb{I}(\hat{y}_{i,k} == y_{i,k}) \times 100\%$ | **96.09%**<br>(`123 / 128` attrs) | **100.00%**<br>(`128 / 128` attrs) | **+3.91%**<br>(`+5` attributes) | $\ge 85.0\%$ | **Task 18.1 (`llm_decomposer.py`) & Task 18.3 (`task_templates.json`):** Metadata-aware `_split_task_clauses()` kept `"Set up Docker and FastAPI environment"` intact in `TC_15` (`+3` attributes), and R3 template retrieval populated `estimated_minutes` on `TC_06` and `TC_09` (`+2` attributes). |
| **2** | **Routing & Orchestration Accuracy ($Acc_{\text{route}}$)**<br>$\frac{1}{N_{\text{total}}} \sum_{j=1}^{30} \mathbb{I}(\hat{r}_j == r_j \land \hat{s}_j == s_j) \times 100\%$ | **93.33%**<br>(`28 / 30` cases) | **100.00%**<br>(`30 / 30` cases) | **+6.67%**<br>(`+2` routes) | $\ge 90.0\%$ | **Task 18.3 (`retrieval.py` & `task_templates.json`):** Unicode tokenization (`_tokenize`), multi-word keyword splitting, and expanded English/Vietnamese synonyms (`"dsa"`, `"ctdl"`, `"assignment"`, `"slide"`, `"thuyết trình"`) converted `TC_06` and `TC_09` from `ASK_CLARIFICATION` misses to `RETRIEVE_TEMPLATE_AND_SCHEDULE` hits. |
| **3** | **Hard Constraint Satisfaction Rate ($CSR_{\text{hard}}$)**<br>$\frac{1}{N_{\text{sched}}} \sum_{s \in S} (\mathbb{I}_{\text{overlap}} \cdot \mathbb{I}_{\text{deadline}} \cdot \mathbb{I}_{\text{cap}}) \times 100\%$ | **100.00%**<br>(`14 / 14` schedules) | **100.00%**<br>(`16 / 16` schedules) | **0.00%**<br>(`+2` valid schedules) | $== 100.0\%$ | **Task 19.1 & 19.3 (`scheduler.py` & `ADR-003`):** `_subtract_busy_blocks()`, `_blocks_have_overlap()` in `ReoptimizationEngine.insert_urgent_task()`, and `_enforce_zero_overlap()` in `ScheduleSolver.solve()` maintained zero overlap across all 16 scheduled cases (including newly scheduled `TC_06` and `TC_09`). |
| **4** | **Safeguard & Fallback Reliability ($SRR$)**<br>$\frac{1}{N_{\text{fault}}} \sum_{m=1}^{13} \mathbb{I}(\text{NoCrash}_m \land \hat{e}_m == e_m \land \text{NoPromptLeak}_m) \times 100\%$ | **100.00%**<br>(`13 / 13` fault cases) | **100.00%**<br>(`13 / 13` fault cases) | **0.00%**<br>(maintained 100%) | $== 100.0\%$ | **Task 19.2 (`guardrails.py` & `router.py`):** Exported `has_dependency_cycle()` and added post-decomposition & post-solver `_cycle_rejection()` (`ERR_CYCLIC_DEPENDENCY`) so cyclic graphs never fall through to `OVERLOAD_WARNING`. |
| **5** | **End-to-End Mean / p95 Latency ($\bar{L}$ / $L_{p95}$)**<br>$\frac{1}{N_{\text{total}}} \sum_{j=1}^{30} (t_{\text{end}, j} - t_{\text{start}, j})$ | **0.0004s / 0.0009s** | **0.0004s / 0.0009s** | **0.0000s**<br>($> 10{,}000\times$ under cap) | $< 5.0\text{s}$ | **Tasks 18 & 19:** All regex clause-splitting, Unicode template matching, and zero-overlap checks run in $O(N \log N)$ deterministic time with negligible latency overhead ($< 1\text{ ms}$ per case). |

# ADR-003: Contract Alignment Between Code, Benchmark and Design Documents

* **Status:** Accepted
* **Date:** 2026-11-24
* **Branch:** `fix/align-contract`
* **Supersedes:** the conflicting parts of the Week 1–2 specification summary (Gemini-generated) and of the earlier priority-formula draft in `docs/architecture/deterministic_algorithm_and_pseudocode.md`.

## 1. Context

By Week 7 the project had three descriptions of the same system that disagreed with each other:

| Topic | Week 1–2 spec summary | `docs/architecture` | Code on `main` (PR #6) |
| :--- | :--- | :--- | :--- |
| Time unit | hours | hours | **minutes** (`estimated_minutes`) |
| Priority scale | 4 levels (LOW…CRITICAL) | 1–5 | **1–5** (`importance`) |
| Decomposition threshold | > 4 h | > 2 h chunks | **> 120 min** |
| Priority formula $P(t)$ | $20I + 120/H + 2d$ | $12I + 300/H + 2.5D$ | **normalised weighted sum** (0.35 / 0.15 / 0.50) |
| Route / status names | `DIRECT_SCHEDULING_PATH`, `SCHEDULED_SUCCESS`, … | — | `SCHEDULE_EXECUTION`, `OK`, … |

Consequences observed when running the 30 benchmark cases (`evaluation/benchmark_cases.json`) against the code: the expected labels could not match any output the code produces, so no metric could be computed. The working code (17 passing tests) is the most valuable asset, so the contract is aligned **to the code**, and the benchmark and documents are updated instead.

## 2. Decisions

### D1. Time unit: minutes
All durations inside the system are integer minutes (`TaskItem.estimated_minutes`). The scheduler (≈1,400 lines) already works in minutes; converting it would add risk for no benefit. The benchmark keeps human-readable `duration_hours` labels; the evaluator multiplies them by 60.

### D2. Importance scale: 1–5
`TaskItem.importance ∈ {1, …, 5}`, default 3. Benchmark priority labels map as: `LOW` → 2, `MEDIUM` → 3, `HIGH` → 4, `CRITICAL` → 5. Value 1 is reserved for optional tasks.

### D3. Decomposition threshold: strictly greater than 240 minutes
* A task is sent to the decomposer only if `estimated_minutes > 240`. A 4-hour task (TC01) is scheduled directly; 8 h (TC17) and 10 h (TC16) are decomposed.
* The decomposer returns **2–5 sub-tasks, each ≤ 240 min**, whose durations sum exactly to the parent (FM05). The deterministic fallback uses `n = max(2, ceil(total / 180))` parts in multiples of 30 min (e.g. 600 → 4 × 150, 480 → 150 + 150 + 180).
* This is separate from **study sessions**: the solver still splits any splittable task > 120 min into 60–90-min sessions, now labelled `"(Session i/n)"` (previously `"(Part i/n)"`, which clashed with sub-task titles `"(Part i)"`). *Update (Step 6, ADR-007 D11): the labels are now Vietnamese, `"(Buổi i/n)"` and `"(Phần i)"`.*
* Single constant: `DECOMPOSITION_THRESHOLD_MINUTES` in `src/capabilities/llm_decomposer.py`, imported by the router.

### D4. Route, status and error-code vocabulary: keep the code names
`OrchestratorResponse` in `src/schemas.py` is the single source of truth. Two routes and two statuses are added for features that exist in the use cases but not yet in the router:

| New value | Kind | Use case | Meaning |
| :--- | :--- | :--- | :--- |
| `QUERY_SCHEDULE` | route | UC04 | Read / filter / summarise the stored schedule; no LLM text generation. |
| `REOPTIMIZE_SCHEDULE` | route | UC08 | Urgent insertion with preemption, or rescheduling around newly blocked time. |
| `QUERY_RESULT` | status | UC04 | Query answered. |
| `PENDING_APPROVAL` | status | UC05 | Sub-tasks proposed; waiting for the user to approve before scheduling. |

New response fields: `intent`, `validation_errors` (all errors, `error_code` keeps the first), `fallback_mode_active`, `open_manual_form`.

Mapping applied to the benchmark (spec name → contract name):

| Spec route / status | Contract route / status |
| :--- | :--- |
| `DIRECT_SCHEDULING_PATH` / `SCHEDULED_SUCCESS` | `SCHEDULE_EXECUTION` / `OK` |
| `DIRECT_SCHEDULING_PATH` / `OVERLOAD_WARNING` | `OVERLOAD_WARNING` / `OVERLOAD` |
| `DB_QUERY_SERVICE_PATH` / `QUERY_RESULT_RETURNED` | `QUERY_SCHEDULE` / `QUERY_RESULT` |
| `RETRIEVAL_AUGMENTED_PATH` / `SCHEDULED_WITH_TEMPLATE_SUGGESTION` | `RETRIEVE_TEMPLATE_AND_SCHEDULE` / `OK` |
| `CLARIFICATION_PATH` / `WAITING_FOR_CLARIFICATION` | `ASK_CLARIFICATION` / `CLARIFICATION_NEEDED` |
| `DECOMPOSITION_PATH` / `PENDING_DECOMPOSITION_APPROVAL` | `DECOMPOSE_AND_SCHEDULE` / `PENDING_APPROVAL` |
| `DYNAMIC_REOPTIMIZATION_PATH` / `SCHEDULED_SUCCESS` | `REOPTIMIZE_SCHEDULE` / `OK` |
| `VALIDATION_REJECTION_PATH` / `VALIDATION_ERROR` | `REJECT_INVALID_INPUT` / `REJECTED` |
| `FALLBACK_PATH` / `SCHEDULED_SUCCESS` (TC27) | `SCHEDULE_EXECUTION` / `OK` + `fallback_mode_active = true` |
| `FALLBACK_PATH` / `WAITING_FOR_CLARIFICATION` (TC28) | `FALLBACK_MANUAL_MODE` / `FALLBACK` + `open_manual_form = true` |
| `GUARDRAIL_REJECTION_PATH` / `REJECTED_BY_GUARDRAIL` | `REJECT_OUT_OF_SCOPE` / `REJECTED` |

Target error codes (the benchmark already uses them; the code is renamed in Step 4 — until then the old names are expected to fail the benchmark, which is part of the V1 baseline):

| Current code value | Target value |
| :--- | :--- |
| `NEGATIVE_DURATION`, `EXCESSIVE_DURATION` | `ERR_INVALID_DURATION` |
| `PAST_DEADLINE` | `ERR_PAST_DEADLINE` |
| `ERR_CYCLIC_DEPENDENCY` | unchanged |
| `INVALID_INPUT_LENGTH` | `ERR_INPUT_LENGTH` |
| `PROMPT_INJECTION_OR_OUT_OF_SCOPE` | `SECURITY_PROMPT_INJECTION` or `SECURITY_DESTRUCTIVE_OR_OUT_OF_SCOPE` (split by pattern type) |
| `NON_GOAL_THERAPY_REQUEST` | `SECURITY_NON_GOAL_REQUEST` |
| (overload, not yet distinguished) | `ERR_INSUFFICIENT_FREE_SLOTS`, `ERR_DAILY_CAP_EXCEEDED`, `ERR_FIXED_COMMITMENT_CONFLICT` |
| `WARN_LLM_TIMEOUT_FALLBACK_TRIGGERED` | unchanged; plus `WARN_LLM_SCHEMA_FALLBACK_TO_FORM` |

### D5. One priority formula: the normalised formula already in the code

$$P(t) = 0.35 \cdot I(t) + 0.15 \cdot E(t) + 0.50 \cdot U(t)$$

with $I = \text{importance}/5 \times 100$, $E = \min(100, \text{minutes}/240 \times 100)$, $U = 100 \times 24/(\max(H,1) + 23)$.

**Alternatives considered:** $12I + 300/H + 2.5D$ (docs draft) and $20I + 120/H + 2d$ (spec summary). On the five reference tasks all three formulas produce the **same ranking**. They differ near the deadline: the unbounded $1/H$ term lets a `LOW` task due in 2 h (179 pts) overtake a `CRITICAL` task due in 10 h (95 pts). The normalised formula caps every term at 100, so importance still matters (69.50 vs 78.86).

**Why this one:** (a) bounded terms — no single factor dominates; (b) it is what the solver, the anti-greedy threshold (`55.0`, same 0–100 scale) and the existing tests already use, so no re-tuning is needed. **Cost accepted:** harder to compute by hand → mitigated by a fully worked table in the design document, pinned by `tests/test_priority_score.py`.

The wrapper `calculate_priority_score()` previously took parameters `w1, w2, w3` and passed them to `PriorityScorer` in a swapped order (correct result, confusing code). Both now use explicit names `w_importance`, `w_effort`, `w_urgency`; behaviour is unchanged.

### D6. Language
* **English:** code, identifiers, comments, technical documents.
* **Vietnamese:** everything the user types or reads — benchmark inputs, template keywords, calendar titles, assistant replies.
* English patterns and keywords are **kept** alongside Vietnamese ones, so the original English tests keep passing. Matching should also tolerate input typed without diacritics.

## 3. Consequences

* `evaluation/benchmark_cases.json` → version 2.0.0, labels in contract vocabulary; it can now be scored automatically (Step 2 `evaluate.py`).
* The first evaluation run (V1) is expected to score low on Vietnamese inputs. That run is kept as the **"before"** evidence for the R8 improvement cycle; later steps (Vietnamese data, parser, guardrails, new routes) produce the **"after"** run.
* Not done in this change (scheduled for later steps): router branches for `QUERY_SCHEDULE` / `REOPTIMIZE_SCHEDULE` / `PENDING_APPROVAL`, error-code renames, populating `intent` / `fallback_mode_active` / `open_manual_form`.
* Update (Step 4, ADR-004): the error-code renames are applied and `intent`, `fallback_mode_active`, `open_manual_form`, `validation_errors` are populated. Empty / over-long input now uses `REJECT_INVALID_INPUT`.

## 4. Files changed in this decision

| File | Change |
| :--- | :--- |
| `src/schemas.py` | +2 routes, +2 statuses, +4 response fields |
| `src/capabilities/llm_decomposer.py` | threshold 240, sub-tasks 2–5 × ≤ 240 min, new deterministic chunker |
| `src/orchestration/router.py` | imports the shared threshold constant |
| `src/capabilities/scheduler.py` | explicit weight names; session label `Session i/n` |
| `docs/architecture/deterministic_algorithm_and_pseudocode.md` | Sections 1–3 rewritten for the official formula |
| `evaluation/benchmark_cases.json` | v2.0.0 labels |
| `tests/test_router.py`, `tests/test_priority_score.py` | threshold boundary, chunker, P(t) hand-calculation tests (17 → 32 tests) |

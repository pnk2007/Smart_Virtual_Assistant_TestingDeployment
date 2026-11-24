# ADR-006: Priority Score Weights, Zero-Overlap Safety Net & Cyclic Dependency Hardening (Task 19)

> **Merge note (2026-11-24):** written as "ADR-003" on `main`; renumbered to ADR-006 because ADR-003 is the
> contract-alignment record on `fix/align-contract`. In the merged code the pre-solver check lives in
> `collect_validation_errors()` (it reports every domain error, not only the first), the router's
> `_cycle_rejection()` is the inner helper `cycle_rejection()` in `_plan_and_respond()`, and the English
> benchmark used by `evaluation/run_eval.py` is `evaluation/benchmark_cases_en.json`.

* **Status:** Accepted
* **Date:** 2026-11-24
* **Deciders:** Engineering Team (R2 Deterministic Scheduler & R7 Safety Guardrails)
* **Related Modules:** `src/capabilities/scheduler.py`, `src/safety/guardrails.py`, `src/orchestration/router.py`
* **Related Failure Modes & Taxonomy Codes:** `E_SOLVER_HEURISTIC`, `FM08` (`ERR_CYCLIC_DEPENDENCY`, Hard Slot Overlap), `FM09` (`OVERLOAD_WARNING`)

---

## 1. Context & Problem Statement

During V1 → V2 integration and stress testing of the Deterministic Scheduling Core (`src/capabilities/scheduler.py`) and the R5 Orchestrator (`src/orchestration/router.py`), three architectural concerns were identified:

1. **Priority Score Weight Calibration (`E_SOLVER_HEURISTIC`):**
   When multiple tasks compete for constrained time slots before imminent deadlines (`TC_07`, `TC_18`–`TC_23`, and Scenario 2 Backtracking), the scalar priority function
   $$P(t) = w_{\text{imp}} \cdot I(t) + w_{\text{effort}} \cdot H(t) + w_{\text{urg}} \cdot D(t)$$
   must prioritize deadline proximity ($D(t)$) strongly enough that short, urgent tasks are never starved behind long, low-urgency tasks, while still respecting user-assigned importance ($I(t) \in \{1..5\}$) when deadlines are equal (`TC_07`). Additionally, the standalone wrapper `calculate_priority_score(task, reference_now, w1=0.50, w2=0.35, w3=0.15)` in `scheduler.py` orders its positional defaults by descending magnitude (`0.50, 0.35, 0.15`), whereas `PriorityScorer.__init__(w1=0.35, w2=0.15, w3=0.50)` orders them by formula term ($I(t), H(t), D(t)$).
2. **Urgent-Task & Solver Zero-Overlap Guarantee (`FM08` / `CSR_hard`):**
   When `ReoptimizationEngine.insert_urgent_task()` preempts a lower-priority block and re-allocates the displaced task across `available_slots`, or when `ScheduleSolver.solve()` combines greedy placement with backtracking, no code path may ever emit overlapping `ScheduledBlock` intervals or blocks that collide with a `FixedSlot`.
3. **Cyclic Dependency Interception (`FM08` / `ERR_CYCLIC_DEPENDENCY`):**
   If a cyclic dependency graph ($A \rightarrow B \rightarrow A$) reaches `ScheduleSolver.solve()`, `DAGResolver.resolve_order()` raises `CyclicDependencyException`, which `ScheduleSolver.solve()` catches and packages into `ScheduleResult(status="OVERLOAD", explanation="Rejected: ERR_CYCLIC_DEPENDENCY ...")`. Without explicit cycle interception in `guardrails.py` and `router.py`, a cyclic graph could fall through to `route = "OVERLOAD_WARNING"` instead of `route = "REJECT_INVALID_INPUT"` with `error_code = "ERR_CYCLIC_DEPENDENCY"`.

---

## 2. Decisions

### Decision 1: Lock Priority Weight Distribution at $(w_{\text{urg}} = 0.50, w_{\text{imp}} = 0.35, w_{\text{effort}} = 0.15)$
We retain and codify the weight mapping:
* **Deadline Urgency Weight ($w_{\text{urg}} = 0.50$)** on $D(t) = 100 \cdot \frac{24}{\max(h, 1) + 23}$
* **Importance Weight ($w_{\text{imp}} = 0.35$)** on $I(t) = \frac{\text{importance}}{5} \cdot 100$
* **Historic Effort / Complexity Weight ($w_{\text{effort}} = 0.15$)** on $H(t) = \min\!\left(100, \frac{\text{estimated\_minutes}}{240} \cdot 100\right)$

**Rationale:**
* Giving deadline urgency $50\%$ of total weight prevents starvation of short, imminent tasks, while pairing with `BacktrackingSolver` (DFS depth $\le 2$) so that if a high-importance flexible task (`T_HIGH`) claims an early morning slot needed by a strict-deadline task (`T_TIGHT`), `BacktrackingSolver` evicts `T_HIGH` to the afternoon and places `T_TIGHT` before its deadline.
* Giving importance $35\%$ ensures that when two tasks share the same deadline (`TC_07`: Friday 17:00, importance `5` vs. `2`, or `TC_22`: tomorrow 12:00, importance `5`, `4`, `2`), the Max-Heap strictly schedules higher-importance tasks first and defers the lowest-importance task under capacity overload (`FM09`).
* Keeping effort at $15\%$ breaks ties in favor of larger tasks that require contiguous chunks without allowing long, distant tasks to crowd out short, urgent tasks.
* Documented the parameter-to-term mapping directly on `calculate_priority_score()` in `src/capabilities/scheduler.py` so `PriorityScorer` and `calculate_priority_score()` produce identical scores ($P(t)$).

### Decision 2: Multi-Layer Zero-Overlap Hardening in `scheduler.py`
* In `ReoptimizationEngine.insert_urgent_task()`, all currently active `remaining_schedule` blocks (padded by `break_duration = 15` minutes) are subtracted from `slots_copy` via `_subtract_busy_blocks()` before re-scheduling the displaced task, followed by an explicit `_blocks_have_overlap(remaining_schedule)` guard.
* In `ScheduleSolver.solve()`, added Step 4b (`_enforce_zero_overlap()`), which scans sorted blocks against all `FixedSlot` entries and previously accepted blocks, dropping any colliding task (and its transitive DAG dependents) into `unscheduled_tasks` before returning.

### Decision 3: Dual-Checkpoint Cyclic Dependency Rejection (`ERR_CYCLIC_DEPENDENCY`)
* **Checkpoint 1 (Pre-Solver Guardrail):** `validate_task_parameters()` in `src/safety/guardrails.py` runs Kahn's topological sort (`_has_dependency_cycle()`) and immediately rejects cyclic task lists with `(False, "ERR_CYCLIC_DEPENDENCY", ...)`.
* **Checkpoint 2 (Post-Decomposition & Post-Solver Guard in `router.py`):** Exported `has_dependency_cycle()` from `src/safety/guardrails.py` and added `_cycle_rejection()` in `src/orchestration/router.py` both immediately after Step 5 decomposition and after Step 6 `schedule_tasks()` (checking `ERR_CYCLIC_DEPENDENCY in schedule_result.explanation`), guaranteeing that cyclic dependencies always return `route = "REJECT_INVALID_INPUT"`, `status = "REJECTED"`, `error_code = "ERR_CYCLIC_DEPENDENCY"`.

---

## 3. Consequences & Verification

* **100% Hard Constraint Satisfaction ($CSR_{\text{hard}} = 100.0\%$):** Verified across all 16 scheduled benchmark cases in `evaluation/benchmark_cases.json` and `tests/test_router.py::test_urgent_insertion_never_overlaps_existing_blocks`.
* **100% Safeguard Reliability ($SRR = 100.0\%$):** Verified across all 13 conflict/overload and red-team/invalid benchmark cases (`TC_18`–`TC_30`) and `tests/test_router.py::test_cyclic_dependency_rejected_by_guardrail`.

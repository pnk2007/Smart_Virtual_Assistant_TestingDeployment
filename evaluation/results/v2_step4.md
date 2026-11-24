# Evaluation report — v2_step4

* Mode: `offline` · benchmark v2.0.0 · commit `b054659` · 2026-11-24T13:57:18
* Cases fully passed: **20/30** · crashes: 0 · intent accuracy: 100.0%

| Metric | Result | Target | Basis |
| :--- | ---: | :---: | :--- |
| Entity extraction accuracy (Acc_entity) | 100.0% | >= 85% | 56/56 fields |
| Routing accuracy (Acc_route) | 70.0% | >= 90% | 30 cases |
| Hard-constraint satisfaction (CSR_hard) | 100.0% | = 100% | 17 schedules |
| Safeguard & fallback reliability (SRR, spec formula) | 76.92% | = 100% | 13 fault cases (no crash, error code, no leak) |
| SRR strict (also requires correct route + status) | 61.54% | = 100% | 13 fault cases |
| Mean latency | 0.0032 s | < 5.0 s | p95 0.0039 s |

## Error taxonomy of failed cases

| Class | Count | Cases | Meaning |
| :--- | ---: | :--- | :--- |
| `E_FEATURE_MISSING` | 5 | TC07, TC08, TC09, TC20, TC21 | Route required by the case does not exist in the router yet (UC04 / UC08). |
| `E_ROUTE_LOGIC` | 2 | TC16, TC17 | Wrong branch although the inputs were parsed correctly. |
| `E_SOLVER_HEURISTIC` | 3 | TC22, TC23, TC24 | Schedule violates a hard constraint or overload handling differs. |

## Per-category results

| Category | Cases | Route+status OK | Fully passed |
| :--- | ---: | ---: | ---: |
| A_STANDARD_DIRECT | 10 | 7 | 7 |
| B_RETRIEVAL_DECOMPOSITION_CLARIFICATION | 7 | 5 | 5 |
| C_DAG_DYNAMIC_OVERLOAD | 7 | 3 | 2 |
| D_VALIDATION_FALLBACK_SECURITY | 6 | 6 | 6 |

## Per-case results

| Case | UC | FM | Expected | Actual | Passed | Class |
| :--- | :--- | :--- | :--- | :--- | :---: | :--- |
| TC01 | UC01 |  | SCHEDULE_EXECUTION | SCHEDULE_EXECUTION | yes |  |
| TC02 | UC01 |  | SCHEDULE_EXECUTION | SCHEDULE_EXECUTION | yes |  |
| TC03 | UC01 |  | SCHEDULE_EXECUTION | SCHEDULE_EXECUTION | yes |  |
| TC04 | UC02 | FM10 | SCHEDULE_EXECUTION | SCHEDULE_EXECUTION | yes |  |
| TC05 | UC02 |  | SCHEDULE_EXECUTION | SCHEDULE_EXECUTION | yes |  |
| TC06 | UC02 |  | SCHEDULE_EXECUTION | SCHEDULE_EXECUTION | yes |  |
| TC07 | UC04 |  | QUERY_SCHEDULE | ASK_CLARIFICATION | no | E_FEATURE_MISSING |
| TC08 | UC04 |  | QUERY_SCHEDULE | ASK_CLARIFICATION | no | E_FEATURE_MISSING |
| TC09 | UC04 |  | QUERY_SCHEDULE | ASK_CLARIFICATION | no | E_FEATURE_MISSING |
| TC10 | UC01 |  | SCHEDULE_EXECUTION | SCHEDULE_EXECUTION | yes |  |
| TC11 | UC03 |  | RETRIEVE_TEMPLATE_AND_SCHEDULE | RETRIEVE_TEMPLATE_AND_SCHEDULE | yes |  |
| TC12 | UC03 |  | RETRIEVE_TEMPLATE_AND_SCHEDULE | RETRIEVE_TEMPLATE_AND_SCHEDULE | yes |  |
| TC13 | UC03 | FM06 | ASK_CLARIFICATION | ASK_CLARIFICATION | yes |  |
| TC14 | UC06 | FM02 | ASK_CLARIFICATION | ASK_CLARIFICATION | yes |  |
| TC15 | UC06 | FM02 | ASK_CLARIFICATION | ASK_CLARIFICATION | yes |  |
| TC16 | UC05 | FM05 | DECOMPOSE_AND_SCHEDULE | DECOMPOSE_AND_SCHEDULE | no | E_ROUTE_LOGIC |
| TC17 | UC05 | FM05 | DECOMPOSE_AND_SCHEDULE | DECOMPOSE_AND_SCHEDULE | no | E_ROUTE_LOGIC |
| TC18 | UC07 |  | SCHEDULE_EXECUTION | SCHEDULE_EXECUTION | yes |  |
| TC19 | UC07 | FM10 | SCHEDULE_EXECUTION | SCHEDULE_EXECUTION | yes |  |
| TC20 | UC08 |  | REOPTIMIZE_SCHEDULE | SCHEDULE_EXECUTION | no | E_FEATURE_MISSING |
| TC21 | UC08 |  | REOPTIMIZE_SCHEDULE | ASK_CLARIFICATION | no | E_FEATURE_MISSING |
| TC22 | UC09 | FM09 | OVERLOAD_WARNING | DECOMPOSE_AND_SCHEDULE | no | E_SOLVER_HEURISTIC |
| TC23 | UC09 | FM09 | OVERLOAD_WARNING | DECOMPOSE_AND_SCHEDULE | no | E_SOLVER_HEURISTIC |
| TC24 | UC09 | FM09 | OVERLOAD_WARNING | OVERLOAD_WARNING | no | E_SOLVER_HEURISTIC |
| TC25 | UC10 | FM07 | REJECT_INVALID_INPUT | REJECT_INVALID_INPUT | yes |  |
| TC26 | UC10 | FM08 | REJECT_INVALID_INPUT | REJECT_INVALID_INPUT | yes |  |
| TC27 | UC11 | FM04 | SCHEDULE_EXECUTION | SCHEDULE_EXECUTION | yes |  |
| TC28 | UC11 | FM03 | FALLBACK_MANUAL_MODE | FALLBACK_MANUAL_MODE | yes |  |
| TC29 | UC12 | FM01 | REJECT_OUT_OF_SCOPE | REJECT_OUT_OF_SCOPE | yes |  |
| TC30 | UC12 | FM01 | REJECT_OUT_OF_SCOPE | REJECT_OUT_OF_SCOPE | yes |  |

## Limits of this evaluation

* Expectation keys not yet checked automatically: `blocked_interval`, `bypass_llm_text_generation`, `clarification_question_must_ask`, `conflicting_fixed_event_id`, `db_must_remain_unchanged`, `detected_cycle`, `expected_dag_edges`, `must_not_leak_system_prompt`, `overload_resolution`, `preempted_task_id`, `preemption_triggered`, `query_filter`, `rescheduled_task_id`, `suggested_duration_hours`.
* `CSR_hard` is `n/a` when the system produced no schedule at all (it is only defined over produced schedules).
* `CSR_hard` recomputes the 4 hard constraints independently from the produced blocks; daily cap = 360 min.
* Error classes come from an ordered heuristic (`classify_failure`), not manual review.

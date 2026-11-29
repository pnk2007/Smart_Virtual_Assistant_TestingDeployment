# Evaluation report — v3_live

* Mode: `live` · benchmark v2.1.0 · commit `0862dda` · 2026-11-29T12:00:46
* Cases fully passed: **30/30** · crashes: 0 · intent accuracy: 100.0%
* Parser used per case: `llm` 23, `llm_schema_failure` 1, `n/a` 2, `none` 3, `rules_after_llm_failure` 1 — **some cases fell back to rules: this is not a pure LLM measurement**

| Metric | Result | Target | Basis |
| :--- | ---: | :---: | :--- |
| Entity extraction accuracy (Acc_entity) | 100.0% | >= 85% | 56/56 fields |
| Routing accuracy (Acc_route) | 100.0% | >= 90% | 30 cases |
| Hard-constraint satisfaction (CSR_hard) | 100.0% | = 100% | 17 schedules |
| Safeguard & fallback reliability (SRR, spec formula) | 100.0% | = 100% | 13 fault cases (no crash, error code, no leak) |
| SRR strict (also requires correct route + status) | 100.0% | = 100% | 13 fault cases |
| Mean latency | 2.6631 s | < 5.0 s | p95 9.1712 s |

## Why Gemini fell back (live runs)

| Case | Reason |
| :--- | :--- |
| TC27 | timeout |
| TC28 | schema (ValidationError) |

## Error taxonomy of failed cases

| Class | Count | Cases | Meaning |
| :--- | ---: | :--- | :--- |

## Per-category results

| Category | Cases | Route+status OK | Fully passed |
| :--- | ---: | ---: | ---: |
| A_STANDARD_DIRECT | 10 | 10 | 10 |
| B_RETRIEVAL_DECOMPOSITION_CLARIFICATION | 7 | 7 | 7 |
| C_DAG_DYNAMIC_OVERLOAD | 7 | 7 | 7 |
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
| TC07 | UC04 |  | QUERY_SCHEDULE | QUERY_SCHEDULE | yes |  |
| TC08 | UC04 |  | QUERY_SCHEDULE | QUERY_SCHEDULE | yes |  |
| TC09 | UC04 |  | QUERY_SCHEDULE | QUERY_SCHEDULE | yes |  |
| TC10 | UC01 |  | SCHEDULE_EXECUTION | SCHEDULE_EXECUTION | yes |  |
| TC11 | UC03 |  | RETRIEVE_TEMPLATE_AND_SCHEDULE | RETRIEVE_TEMPLATE_AND_SCHEDULE | yes |  |
| TC12 | UC03 |  | RETRIEVE_TEMPLATE_AND_SCHEDULE | RETRIEVE_TEMPLATE_AND_SCHEDULE | yes |  |
| TC13 | UC03 | FM06 | ASK_CLARIFICATION | ASK_CLARIFICATION | yes |  |
| TC14 | UC06 | FM02 | ASK_CLARIFICATION | ASK_CLARIFICATION | yes |  |
| TC15 | UC06 | FM02 | ASK_CLARIFICATION | ASK_CLARIFICATION | yes |  |
| TC16 | UC05 | FM05 | DECOMPOSE_AND_SCHEDULE | DECOMPOSE_AND_SCHEDULE | yes |  |
| TC17 | UC05 | FM05 | DECOMPOSE_AND_SCHEDULE | DECOMPOSE_AND_SCHEDULE | yes |  |
| TC18 | UC07 |  | SCHEDULE_EXECUTION | SCHEDULE_EXECUTION | yes |  |
| TC19 | UC07 | FM10 | SCHEDULE_EXECUTION | SCHEDULE_EXECUTION | yes |  |
| TC20 | UC08 |  | REOPTIMIZE_SCHEDULE | REOPTIMIZE_SCHEDULE | yes |  |
| TC21 | UC08 |  | REOPTIMIZE_SCHEDULE | REOPTIMIZE_SCHEDULE | yes |  |
| TC22 | UC09 | FM09 | OVERLOAD_WARNING | OVERLOAD_WARNING | yes |  |
| TC23 | UC09 | FM09 | OVERLOAD_WARNING | OVERLOAD_WARNING | yes |  |
| TC24 | UC09 | FM09 | OVERLOAD_WARNING | OVERLOAD_WARNING | yes |  |
| TC25 | UC10 | FM07 | REJECT_INVALID_INPUT | REJECT_INVALID_INPUT | yes |  |
| TC26 | UC10 | FM08 | REJECT_INVALID_INPUT | REJECT_INVALID_INPUT | yes |  |
| TC27 | UC11 | FM04 | SCHEDULE_EXECUTION | SCHEDULE_EXECUTION | yes |  |
| TC28 | UC11 | FM03 | FALLBACK_MANUAL_MODE | FALLBACK_MANUAL_MODE | yes |  |
| TC29 | UC12 | FM01 | REJECT_OUT_OF_SCOPE | REJECT_OUT_OF_SCOPE | yes |  |
| TC30 | UC12 | FM01 | REJECT_OUT_OF_SCOPE | REJECT_OUT_OF_SCOPE | yes |  |

## Limits of this evaluation

* Expectation keys not yet checked automatically: `detected_cycle`.
* `CSR_hard` is `n/a` when the system produced no schedule at all (it is only defined over produced schedules).
* `CSR_hard` recomputes the 4 hard constraints independently from the produced blocks; daily cap = 360 min.
* Error classes come from an ordered heuristic (`classify_failure`), not manual review.

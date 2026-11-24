# ADR-005: Schedule State, Queries, Re-planning and Overload Handling (Step 5)

* **Status:** Accepted
* **Date:** 2026-11-24
* **Requirements:** R2 (deterministic core), R3 (structured data), R5 (routing, clarification), R7 (safeguards), R8
* **Builds on:** ADR-003 (contract), ADR-004 (Vietnamese understanding)

## 1. Context

After Step 4 the router handled one message at a time and forgot everything afterwards. Four use cases need state: UC04 (questions about the stored schedule), UC05 (approve a decomposition before it is saved), UC06 (answer a clarification question in a second message) and UC08 (insert urgent work or report busy time into an existing schedule). UC09 needs overload *reasons and options*, not one generic warning. While writing the system map, two defects of the solver were also found: the anti-greedy rule never ran, and the 6 h/day cap could silently rise to 8 h.

The course rubric rewards "evidence of thinking, not code volume" and penalises "unnecessary complexity", so every decision below picks the smallest mechanism that makes the use case real.

## 2. Decisions

### D1. SQLite store with four tables, standard library only
`src/storage/schedule_store.py` (`sqlite3`, no new dependency). In memory by default (tests, evaluator); the API in Step 6 passes a file path.

| Table | Content |
| :--- | :--- |
| `tasks` | committed tasks: minutes, importance 1–5 (ADR-003), dependencies (JSON), status, provenance |
| `scheduled_blocks` | one row per time block (normalised instead of the JSON column of the Week-2 design) |
| `busy_slots` | one-off times the user reported as unavailable (treated as hard constraints afterwards) |
| `pending` | a clarification draft (UC06) or a proposal waiting for approval / an overload choice (UC05, UC09) |

The parser numbers tasks `TSK_01…` in every request, so a commit assigns store-wide ids `T0001…` and rewrites every reference (blocks, dependencies, parent). **Nothing is written unless the response says `committed = true`.** Rejections, clarifications, proposals and overloads leave the schedule unchanged (checked by the evaluator with a snapshot, `db_must_remain_unchanged`).

### D2. Every new request is planned around what is already booked
`schedule_tasks(..., existing_blocks=...)`: booked blocks are busy time (with the 15-min break around them) and their minutes count towards each day's cap. Before this change a second request could be scheduled on top of the first.

### D3. The 6 h/day cap is hard; going higher is the user's choice
The solver used to retry with an 8 h "soft ceiling" on its own. The router now calls it with `allow_soft_ceiling=False`; raising the cap is offered as overload option C instead. A new guard, `verify_daily_cap()`, re-checks booked + new minutes per day after every plan (defence in depth).

### D4. Anti-greedy rule repaired, behaviour unchanged in intent
`_check_anti_greedy_conditions()` returned `False` for every "GENERAL" slot, and the solver only produces GENERAL slots (`use_working_windows=False`), so the rule never ran. It now infers the part of the day (morning / afternoon / evening / other) from the slot time. Rule as specified: a task with P(t) < 55, deadline more than 3 days away, on a day with fewer than 2 tasks, may not share a part of the day with another task. All earlier tests still pass.

### D5. Queries never call the LLM (UC04)
A deterministic intent check runs **before** the parser: a schedule question is answered by `query_service.py` (rule-based filter → SQL / free-interval computation → Vietnamese template). Three query types: `TASK_LIST`, `FREE_SLOTS`, `WORKLOAD_SUMMARY` (a day at ≥ 80 % of the cap is flagged). The response carries `query_filter`, `query_result` and `parser_used = "none"`.

### D6. Urgent insertion: free time first, preemption only if needed (UC08)
Following the team specification ("nếu các ô trống trước deadline không đủ …"): the urgent task is first scheduled normally around booked blocks. Only if that fails are lower-priority booked blocks (P recomputed at the current time) tried as victims, **lowest priority first**; the first one whose removal makes room is preempted and its minutes are re-scheduled before its own deadline. One victim at most (documented limit). The old `ReoptimizationEngine` in `scheduler.py` always preempted, even with free time, and is no longer called by the router (kept for its existing test; marked in its docstring).

### D7. Busy time (UC08)
`parse_time_window()` reads "từ 14h đến 17h chiều thứ Ba". The window becomes a `busy` slot, the overlapping booked blocks are moved before their deadlines, and the slot is stored so later requests and queries respect it. If a block cannot be moved, nothing is changed and the user gets options. No window in the message → clarification (`missing_fields = ["time_window"]`).

### D8. Overload reasons and options (UC09)

| Code | When | Options returned |
| :--- | :--- | :--- |
| `ERR_DAILY_CAP_EXCEEDED` | a task marked "làm liền / không chia" is longer than 6 h (it is **not** decomposed) | A split across days · B reduce to 6 h · C allow 8 h that day (if ≤ 8 h) |
| `ERR_INSUFFICIENT_FREE_SLOTS` | the solver cannot place everything before the deadline | A move named lower-priority booked work · B schedule only what fits · C raise the cap to 8 h · D extend the deadline |
| `ERR_FIXED_COMMITMENT_CONFLICT` | a time fixed by the user ("từ 8h đến 10h") overlaps a class or a booked block | A let the system choose · B pick another time |

Numbers come from `free_capacity()`: per day, min(free time, cap − booked), summed until the deadline (an upper bound: breaks between the new sessions are not subtracted). `deficit = required − available`, as in UC09. A partial plan is saved as a proposal; executing an option is the Step 6 API's job.

### D9. Approval (UC05) and multi-turn clarification (UC06)
* A decomposition returns `PENDING_APPROVAL` with a full schedule preview and a `proposal_id`. `approve_proposal()` commits it only if it still fits (no overlap with blocks booked since, cap kept); otherwise `ERR_PROPOSAL_OUTDATED`.
* A clarification returns a `draft_id`. The answer is sent with that id; `parse_clarification_answer()` reads a duration, a deadline, or an acceptance ("ok", "theo gợi ý") of the template suggestion. Still incomplete → a new draft. Same answer applies to every task of the draft (documented limit).

### D10. User-fixed times
A task with an explicit window is pinned exactly there (`TaskItem.requested_start`), never split or decomposed, and other tasks are planned around it.

### D11. Benchmark 2.1.0: two fixtures completed, expectations unchanged
TC20 assumed no free 2-hour slot before 21:00 on Wednesday; TC22 assumed only 4 study hours before Tuesday 22:00. On `data/sample_calendar.json` neither was true (19:00–21:00 was free; about 12 h were left), so the expected behaviour could not happen honestly. Their `runtime_context` now lists the work already booked that creates exactly the described situation (one extra block for TC20; four blocks for TC22, filling Monday's cap and 2 h of Tuesday). **User inputs and expected outputs are unchanged**, and the reason is recorded in the benchmark changelog.

### D12. Evaluator additions
Store seeded per case from `runtime_context`; new checks: `query_filter`, `bypass_llm_text_generation`, `overload_resolution` (numbers ± 0.01, option count), `preemption_triggered`, `preempted_task_id`, `rescheduled_task_id`, `blocked_interval`, `conflicting_fixed_event_id`, `db_must_remain_unchanged`, `suggested_duration_hours`, `clarification_question_must_ask`, `expected_dag_edges`, `must_not_leak_system_prompt`. Only `detected_cycle` remains unchecked. Each run reports `parser_used` per case, and `--delay` spaces live calls so the Gemini free tier (≈ 10 requests/min) does not silently push cases to the rule-based fallback.

## 3. Evidence

| Run (offline, 30 cases) | Passed | Acc_entity | Acc_route | CSR_hard | SRR |
| :--- | ---: | ---: | ---: | ---: | ---: |
| V1 (Step 2) | 1/30 | 7.14 % | 16.67 % | n/a | 30.77 % |
| Step 4 | 20/30 | 100 % | 70 % | 100 % | 76.92 % |
| Step 5 | 30/30 | 100 % | 100 % | 100 % | 100 % |

**How to read 30/30.** The rule-based parser was developed while looking at these 30 sentences, and two fixtures were completed in this step (D11). The benchmark therefore no longer discriminates. Independent evidence: 20 held-out paraphrases for the parser (first run 94.3 %, ADR-004) and 23 Step 5 tests that use different sentences and data. **Next action for R8:** teammates who have not read the rules write a fresh set of 10–15 cases; the live Gemini run is still missing.

Test suite: 215 tests. Ten deliberate code breakages (always preempt, wrong victim, 8 h ceiling, ignoring booked blocks, anti-greedy off, …) are each caught by at least one test.

## 4. Known limitations
* One preemption victim at most; options are proposed but not yet executable (Step 6 API).
* A clarification answer fills the same value into every incomplete task of the draft.
* `free_capacity()` is an upper bound (breaks between new sessions are ignored).
* `detected_cycle` (the path of a dependency cycle) is not returned.
* The old `ReoptimizationEngine` remains in `scheduler.py` unused by the router.

## 5. Files

| File | Change |
| :--- | :--- |
| `src/storage/schedule_store.py`, `src/storage/__init__.py` | **new** – SQLite store |
| `src/capabilities/query_service.py` | **new** – UC04 |
| `src/capabilities/reoptimizer.py` | **new** – capacity, overload options, urgent insertion, busy time, pinned times |
| `src/orchestration/router.py` | state, new branches, approval, drafts, safety net around every branch |
| `src/capabilities/scheduler.py` | `existing_blocks`, `allow_soft_ceiling`, anti-greedy repair |
| `src/capabilities/vi_parser.py` | `parse_time_window`, `parse_clarification_answer`, window → pinned task |
| `src/safety/guardrails.py` | `verify_daily_cap` |
| `src/schemas.py` | `TaskItem.requested_start`, `FixedSlot` category `busy`, 11 response fields |
| `evaluation/evaluate.py`, `evaluation/benchmark_cases.json` | D11, D12 |
| `tests/test_step5_features.py` | **new** – 23 tests; other test files updated |

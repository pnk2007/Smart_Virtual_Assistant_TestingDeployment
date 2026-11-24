# ADR-007: HTTP API, Task Lifecycle and Web UI (Step 6)

* **Status:** Accepted. API, task lifecycle, web UI and tests implemented.
* **Date:** 2026-11-24
* **Branch:** `feature-ui-fastapi`
* **Requirements:** R5 (routing, clarification), R6 (interface), R7 (safeguards), R3 (structured data)
* **Builds on:** ADR-003 (contract), ADR-005 (schedule state and re-planning)

## 1. Context

Steps 1–5 produced a deterministic core (`src/`, 223 tests) that answers one message at a time through `process_request()` and keeps the schedule in `ScheduleStore`. ADR-005 left three things to Step 6: a file-backed store, a way to *execute* overload options, and an interface. The team needs to run the app with only `pip install` and `uvicorn`, and to demo it at a fixed "now" so results are reproducible.

## 2. Decisions

### D1. Single user, local, no login
The app serves **one student on their own machine**. There are no accounts, sessions or authentication; uvicorn binds to `127.0.0.1` by default. Everything below (one database file, one process-wide lock, a reset endpoint) relies on this. Multi-user use would need per-user stores and authentication first.

### D2. Thin API: the core is called, never re-implemented
`src/api/` only resolves the time, opens the store and calls existing functions (`process_request`, `approve_proposal`, `ScheduleStore`, `RetrievalEngine`). Domain validation (durations, deadlines, injection, cycles) stays in the core so error codes keep the ADR-003 vocabulary; the API validates only structure (types, lengths) and answers `422` for malformed requests.

| Method | Path | Calls |
| :--- | :--- | :--- |
| GET | `/api/health` | env check: `llm_mode` = `gemini` / `rules_offline`, demo time, reset flag |
| POST | `/api/chat` | `process_request(message, reference_now, …, store, draft_id)` |
| POST | `/api/proposals/{id}/approve` | `approve_proposal(id, reference_now, store)` |
| POST | `/api/proposals/{id}/reject` | `store.pop_pending(id, "proposal")` |
| DELETE | `/api/drafts/{id}` | `store.pop_pending(id, "clarification")` |
| POST | `/api/tasks/manual` | manual form → draft → `process_request` (D6) |
| GET | `/api/schedule/week` | `load_fixed_calendar`, `busy_slots`, `blocks`, `tasks` for one Monday–Sunday week |
| POST | `/api/tasks/{id}/complete` | `store.close_tasks([id], "COMPLETED", now)` (D8) |
| POST | `/api/tasks/{id}/cancel` | `store.dependent_task_ids`, `store.close_tasks(…, "CANCELLED", now)` (D8) |
| POST | `/api/demo/reset` | deletes the database file; only with `ALLOW_DEMO_RESET=1` (D9) |

**HTTP status policy.** Every `OrchestratorResponse` is `200`, including `REJECTED` and `OVERLOAD`: they are domain answers the UI renders, not transport errors. `404` = unknown proposal / draft / task, `409` = task already closed, `403` = reset disabled, `422` = malformed request, `503` = timetable file unreadable. A last-resort handler turns any unexpected exception into a Vietnamese `500` message (the router already converts branch errors into `FALLBACK_MANUAL_MODE`).

### D3. File-backed store, one connection per request, one lock
`ScheduleStore(DB_PATH)` with `DB_PATH = data/schedule.db` (git-ignored). `sqlite3.connect()` uses `check_same_thread=True`, and FastAPI may run a sync dependency and the endpoint on different threads, so the store is opened **inside** each endpoint (`deps.open_store()`) and closed on exit. A process-wide lock serialises requests: the router reads booked blocks and then commits, so two overlapping requests (a double click) could otherwise book the same time. With one user (D1) the cost is negligible.

### D4. Explicit `reference_now` on every call; demo time
Every core call receives an explicit time: the request's `reference_now`, else `DEMO_NOW` from the environment, else the real clock (`Asia/Ho_Chi_Minh`, a fixed +07:00 offset — no DST, no `tzdata` needed on Windows). Timezone-aware input is converted to Vietnam time and made naive, which is what the core uses. The UI's "demo time" switch defaults to **Monday 26/10/2026 08:00**, the `reference_week_start` of `data/sample_calendar.json` (a test pins the two together).

### D5. Gemini is optional
`llm_decomposer` already loads `.env` and falls back to `rules_offline` without a key or with the README placeholder. The API adds nothing to that path; `/api/health` mirrors the same check so the UI can show the mode. Every API test forces offline mode, so the suite never calls the network.

### D6. Manual form reuses the clarification draft (no router change)
`process_request()` accepts only text, but its UC06 branch continues from a stored draft of structured tasks through validation → decomposition → scheduling → verification → commit. The form therefore saves its rows as a `"clarification"` draft (`save_pending`) and sends `"ok"` with that `draft_id`. Missing fields are asked for exactly as in chat. **Risk:** the draft format belongs to the router; `test_draft_payload_format_matches_the_router` fails if the router's format changes. Titles on this path never pass the chat guardrail, so each title is screened with the same `validate_raw_input()` before anything is stored. `parser_used` stays `"none"` (no new vocabulary).

### D7. Overload options (UC09): what is executable in this version
| Option | Action | Step 6 behaviour |
| :--- | :--- | :--- |
| B | `PARTIAL` | `approve_proposal(proposal_id)` commits the partial plan the core already saved |
| D | `EXTEND_DEADLINE` (also `PICK_OTHER_TIME`, `AUTO_PLACE`, `REDUCE_DURATION`, `SPLIT_ACROSS_DAYS`) | the UI opens the manual form pre-filled so the user changes the value and resubmits |
| A | `MOVE_LOWER_PRIORITY` | shown **disabled**, "Chưa hỗ trợ trong bản này": needs forced preemption in the core |
| C | `RAISE_DAILY_CAP` | shown **disabled**: needs the solver with `allow_soft_ceiling=True`, i.e. a core change |

### D8. Task lifecycle: complete, cancel, edit (decision E6)
The only core change of this step: **two methods added** to `ScheduleStore`; no existing method, nor the scheduler or router, was modified.

* `close_tasks(task_ids, status, now)` — sets `COMPLETED` or `CANCELLED` and deletes the tasks' blocks that **start at or after `now`**, in one transaction. Blocks that already started are kept as history (documented limit: a block in progress keeps its full length).
* `dependent_task_ids(task_id)` — open tasks that depend on it, transitively, breadth-first. A closed task stops the walk: if B is completed, C (which waits for B) does not care that A is cancelled.

Endpoints: *complete* closes one task. *Cancel* first checks dependents: if there are any, the first call changes nothing and returns `requires_confirmation = true` with the chain; the UI asks, then repeats the call with `confirm_cascade = true`. *Edit* is **cancel + manual form** pre-filled from the returned task (no separate edit logic). Freed time is immediately available: tests fill Monday's 6 h cap, complete or cancel one task, and a new task then fits.

### D9. Demo reset
`POST /api/demo/reset` deletes the SQLite file under the lock; the next request recreates an empty schema. Disabled unless `ALLOW_DEMO_RESET=1`.

### D10. Web UI
Plain HTML + CSS + ES modules in `src/api/static/`, served by FastAPI (`GET /`, `/static`); no Node build, no CDN, works offline. `.js` / `.css` / `.woff2` MIME types are registered explicitly because Windows can map `.js` to `text/plain`, which browsers refuse for modules.

* **Design** (`ui-ux-pro-max` skill): Minimalism & Swiss style; primary `#2563EB`, background `#F8FAFC`, text `#0F172A`; Plus Jakarta Sans self-hosted (latin + vietnamese subsets, OFL licence included), system fallback fonts with Vietnamese glyphs.
* **Accessibility, measured not assumed** (`tests/test_web_ui.py` recomputes the ratios from `tokens.css`): every text pair ≥ 4.5:1; success darkened to `#047857` (5.48:1 with white). The plan's control border `#94A3B8` measured **2.56:1** and was replaced by `#64748B` (4.76:1, WCAG 1.4.11). Also: `lang="vi"`, landmarks, chat as `role="log"`, rejections as `role="alert"`, visible focus ring, 44 px targets, labelled icon-only buttons, field-level errors with a focused summary, `prefers-reduced-motion`, Enter ignored while a Vietnamese IME is composing. Slot types differ by label and pattern, not colour alone.
* **Supported devices:** **laptop / desktop (≥ 1024 px) is the only officially supported target**: chat column | week grid. The team tests and demos on this layout only.
* **Mobile / tablet: best-effort, outside the team's test scope.** The responsive rules are kept (768–1023 px stacked; < 768 px tabs and a one-day calendar). They were looked at once in a headless browser (no horizontal scroll at 390 px) but are not part of any test plan, and regressions there are not treated as defects of this step.
* **Security:** all text goes through `textContent`; a test forbids `innerHTML`, `insertAdjacentHTML`, `document.write`, `eval`.
* **Responses:** one card per route; the overload card wires B to `approve`, D-type options to the pre-filled manual form, A and C disabled with "Chưa hỗ trợ trong bản này" (D7). Tests check that every route, error code, overload action and parser value of the core has a Vietnamese label, and that each welcome example reaches its labelled route at demo time.
* **Clarification UX:** the router accepts a template duration only *together with* the other missing field (TC14), so "use suggestion" sends `ok theo gợi ý` directly only when the duration is the sole missing field; otherwise it pre-fills `ok theo gợi ý, hạn ` for the user to finish. While a question is pending, the next message answers it (banner + "Hủy câu hỏi"); clicking an example discards the pending question first. Both were found by a scripted headless-Chrome run.
* **E6 in the UI:** complete and cancel ask for confirmation; a cancel with dependents asks a second time listing the chain; edit warns that closing the form leaves the old task cancelled.

### D11. Two core fixes after the UI review (approved by the team)
Found while testing the UI in a browser; each is a small, separate change to the core.

1. **Vietnamese labels.** Sub-tasks of the deterministic chunker are titled `"<title> (Phần i)"` (was `(Part i)`, `llm_decomposer.py`), and solver sessions `"<title> (Buổi i/n)"` (was `(Session i/n)`, two places in `scheduler.py`). Sub-tasks written by Gemini keep their `"<title> — <sub-task>"` form. `evaluation/run_eval.py`, which strips the suffix to rebuild the parent title, accepts both forms so older saved runs still read correctly; saved result files are history and are not rewritten.
2. **Option B only with a partial plan.** `analyse_overload()` offered B ("schedule only what fits") whenever capacity was left, but B is executed by approving the saved partial plan, which exists only if the solver placed at least one block. Example (demo time Mon 26/10 08:00, 4.5 h already booked that day): "Ôn thi cuối kỳ 5 tiếng trước 23h tối nay" left 1.5 h of capacity but no session fitted, so B promised 1.5 h and could not deliver. B is no longer offered when no proposal is saved (first done by a filter in the router's `overload()`, moved into `analyse_overload()` by D12); letters keep their UC09 meaning (A, C, D) and the capacity numbers are unchanged. This also covers a failed urgent insertion, which never has a partial plan. The UI's "nothing fits" note for B was removed.

Evidence: the empty case is a new test written first (it failed before the fix), plus a test that B still comes with an approvable plan when part of the work fits. Both offline benchmarks are unchanged: Vietnamese 30/30 (compared with `v2_step5`: 0 regressions), English 30/30 with 128/128 entity attributes. The English benchmark scores titles by token F1, which tolerates the suffix, so the `run_eval.py` regex is covered by a direct test (`Phần`, `Part`, Gemini `—` forms).

### D12. Option B states the hours of the saved partial plan
After D11, B could still announce more than it delivers: its label used `available_free_hours`, the capacity upper bound, while approving B commits the saved partial plan, and the solver places whole sessions. Example (demo time Mon 26/10 08:00, empty schedule): "Ôn thi Giải tích 4 tiếng trước 23h tối nay, Làm bài tập Vật lý 3 tiếng trước 23h tối nay" has 6 h of capacity, but only 4 h of sessions fit; B said "Chỉ xếp 6 giờ … để lại 1 giờ" and approving it saved 4 h.

* `analyse_overload()` takes `partial_plan_minutes` (the router passes the sum of the saved blocks' `duration_minutes`). B is offered only when it is > 0 (this replaces the D11 filter in the router, one rule in one place) and its label and numbers come from it: `"Chỉ xếp 4 giờ trước hạn, để lại 3 giờ chưa xếp"`, with `scheduled_hours` and `unscheduled_hours` (= required − planned) on the option.
* The UC09 capacity numbers of the resolution (`required_hours`, `available_free_hours`, `deficit_hours`) and the message are unchanged: they answer "how much time is left", B answers "what will be saved".

Evidence: the 6 h / 4 h case is a new test written first (it failed before the fix) and also checks that approving B commits exactly the stated minutes. Making the label use the capacity again, or offering B by capacity again, each fails a test. Both offline benchmarks unchanged (Vietnamese 30/30, 0 regressions vs `v2_step5`; English 30/30, 128/128).

## 3. Evidence

| Suite | Tests |
| :--- | ---: |
| Existing (Steps 1–5) | 223, all still passing |
| `tests/test_api.py` (D2–D7, D9) | 45 |
| `tests/test_task_lifecycle.py` (D8) | 17 |
| `tests/test_web_ui.py` (D10) | 40 |
| D11 (`test_step5_features.py` +2, `test_eval.py` +3, `test_web_ui.py` +1) | 6 |
| D12 (`test_step5_features.py` +1) | 1 |
| **Total** | **332** |

Deliberate breakages, each caught by at least one test: ignoring `reference_now` (16 failures), skipping the manual-title guardrail (1), no Monday normalisation (2), deleting past blocks on close (3), walking through closed dependents (1), cancelling a chain without confirmation (1), an `innerHTML` assignment (1), enabling overload option C (1), the 2.56:1 border (1).

Browser check (headless Chrome driven through the DevTools Protocol, not part of the suite): every example sentence, approve, complete, cancel with chain confirmation, edit with a pre-filled form and form validation ran with no console error or exception; screenshots at 1366, 820 and 390 px.

## 4. Known limitations
* Single user, no authentication (D1); not safe to expose on a network.
* Overload options A and C are not executable (D7).
* A block in progress when a task is completed / cancelled keeps its full length (D8).
* Edit of a partly done task re-enters the full duration; the user adjusts it in the form.
* The manual-form path depends on the router's draft format (guarded by a test, D6).
* Officially supported on laptop / desktop (≥ 1024 px) only; mobile / tablet layouts are best-effort and untested.
* Light theme only; `datetime-local` inputs follow the browser's locale format.
* Fallback mode cannot be reached by a sentence offline; the README explains how to show it with a missing `CALENDAR_PATH`.

## 5. Files

| File | Change |
| :--- | :--- |
| `src/api/` (`main.py`, `routes.py`, `deps.py`, `settings.py`, `models.py`, `manual_entry.py`) | **new** |
| `src/storage/schedule_store.py` | **+2 methods** (`dependent_task_ids`, `close_tasks`) and `CLOSED_STATUSES`; nothing else changed |
| `src/api/static/` (`index.html`, `favicon.svg`, `css/`, `js/`, `fonts/`) | **new** – web UI |
| `tests/test_api.py`, `tests/test_task_lifecycle.py`, `tests/test_web_ui.py` | **new** – 102 tests |
| `requirements.txt`, `.env.example` | **new** |
| `.gitignore` | `data/schedule.db` (+ journal files) listed explicitly |
| `README.md` | section 5.6 "Run the Web App"; `data/schedule.db` |
| `src/orchestration/router.py`, `src/capabilities/llm_decomposer.py`, `src/capabilities/scheduler.py` | D11 core fixes (B only with a partial plan; `Phần` / `Buổi` labels) |
| `evaluation/run_eval.py` | D11: parent-title regex accepts `(Phần k)` and `(Part k)` |
| `src/capabilities/reoptimizer.py`, `src/orchestration/router.py` | D12: `analyse_overload(partial_plan_minutes=…)`; B built from the saved plan |
| `.gitignore` | `Claude outputs/` (temporary screenshots from the desktop app) |

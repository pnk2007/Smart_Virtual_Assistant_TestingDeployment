# ADR-007: HTTP API and Web UI (Step 6)

* **Status:** Accepted. API and tests implemented; web UI follows in the next part of Step 6.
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
| POST | `/api/demo/reset` | deletes the database file; only with `ALLOW_DEMO_RESET=1` (D9) |

**HTTP status policy.** Every `OrchestratorResponse` is `200`, including `REJECTED` and `OVERLOAD`: they are domain answers the UI renders, not transport errors. `404` = unknown proposal / draft, `403` = reset disabled, `422` = malformed request, `503` = timetable file unreadable. A last-resort handler turns any unexpected exception into a Vietnamese `500` message (the router already converts branch errors into `FALLBACK_MANUAL_MODE`).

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

### D9. Demo reset
`POST /api/demo/reset` deletes the SQLite file under the lock; the next request recreates an empty schema. Disabled unless `ALLOW_DEMO_RESET=1`.

### D10. Web UI (next part of Step 6)
Plain HTML + CSS + ES modules served by FastAPI, no Node build. Design from the `ui-ux-pro-max` skill: Minimalism & Swiss style; primary `#2563EB`, background `#F8FAFC`, text `#0F172A`; success darkened to `#047857` so white text reaches 4.5:1; Plus Jakarta Sans self-hosted (latin + vietnamese subsets). All user-visible text is Vietnamese; slot types are distinguished by label/pattern, not colour alone.

## 3. Evidence

| Suite | Tests |
| :--- | ---: |
| Existing (Steps 1–5) | 223, all still passing |
| `tests/test_api.py` (D2–D7, D9) | 45 |
| **Total** | **268** |

Deliberate breakages, each caught by at least one test: ignoring `reference_now` (16 failures), skipping the manual-title guardrail (1), no Monday normalisation (2).

## 4. Known limitations
* Single user, no authentication (D1); not safe to expose on a network.
* Overload options A and C are not executable (D7).
* The manual-form path depends on the router's draft format (guarded by a test, D6).

## 5. Files

| File | Change |
| :--- | :--- |
| `src/api/` (`main.py`, `routes.py`, `deps.py`, `settings.py`, `models.py`, `manual_entry.py`) | **new** |
| `tests/test_api.py` | **new** – 45 tests |
| `requirements.txt`, `.env.example` | **new** |
| `.gitignore` | `data/schedule.db` (+ journal files) listed explicitly |
| `README.md` | web app section; `data/schedule.db` |

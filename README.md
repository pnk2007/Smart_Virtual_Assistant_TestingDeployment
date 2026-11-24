# smart-virtual-assistant
A modular, smart personal assistant built to optimize focus, manage schedules, and boost daily efficiency. 🧠

# Developer Setup & Testing Guide

This guide provides step-by-step instructions for developers to set up the Python environment, install dependencies, configure the API key, and run module smoke tests and `pytest` suites across **Linux (Ubuntu/WSL)** and **Windows**.

---

## 1. Project Architecture Overview

```text
smart-virtual-assistant/
├── data/
│   ├── sample_calendar.json      # Fixed calendar slots (lectures, labs, sleep, meals)
│   └── task_templates.json       # Historical task duration templates (R3)
├── src/
│   ├── schemas.py                # Locked Pydantic data contracts (TaskItem, FixedSlot, OrchestratorResponse, ...)
│   ├── capabilities/
│   │   ├── retrieval.py          # R3: Fixed calendar loader & historical duration lookup
│   │   ├── scheduler.py          # R2: Deterministic scheduling solver (DAG, Max-Heap, Backtracking)
│   │   ├── llm_decomposer.py     # R4: Gemini structured task extraction, decomposition & fallbacks (FM03/FM04)
│   │   ├── vi_parser.py          # R4: deterministic Vietnamese parser + intent rules (offline / fallback)
│   │   ├── query_service.py      # UC04: answers schedule questions with SQL, no LLM call
│   │   ├── reoptimizer.py        # UC08/UC09: urgent insertion, busy time, overload reasons + options
│   │   └── validator.py          # Legacy Stage 1/2 input validation helpers
│   ├── storage/
│   │   └── schedule_store.py     # SQLite: tasks, scheduled blocks, busy slots, pending drafts/proposals
│   ├── safety/
│   │   └── guardrails.py         # R7: Pre-LLM guardrails (VI + EN), parameter bounds & zero-conflict verification
│   ├── orchestration/
│   │   └── router.py             # R5: request routing pipeline + approve_proposal() (UC05)
│   └── api/                      # Step 6 (ADR-007): FastAPI layer over the core, single user, local
│       ├── main.py               # create_app() + app (uvicorn src.api.main:app)
│       ├── routes.py             # /api/* endpoints (chat, approval, manual form, week view, complete/cancel)
│       ├── deps.py               # per-request SQLite store, reference_now resolution (Asia/Ho_Chi_Minh)
│       ├── settings.py           # DB_PATH, DEMO_NOW, ALLOW_DEMO_RESET, ... from env / .env
│       ├── models.py             # request / response models of the HTTP API
│       ├── manual_entry.py       # manual task form -> clarification draft -> process_request()
│       └── static/               # web UI: index.html, css/ (tokens, layout), js/ (ES modules), fonts/ (Plus Jakarta Sans, OFL)
├── evaluation/
│   ├── benchmark_cases.json      # 30-case Vietnamese benchmark (contract vocabulary, see ADR-003)
│   ├── benchmark_cases_en.json   # 30-case English benchmark (TC_01-TC_30) from main, aligned to the contract
│   ├── evaluate.py               # R8 evaluation harness for the Vietnamese benchmark (5 metrics + error taxonomy)
│   ├── run_eval.py               # Evaluation runner for the English benchmark (python evaluation/run_eval.py --offline)
│   └── results/                  # Saved runs: v1.* / v2_step*.* (Vietnamese), v1_baseline / v2_improved (English)
└── tests/
    ├── test_router.py            # End-to-end pytest suite for the orchestration router
    ├── test_vietnamese_pipeline.py # End-to-end tests in Vietnamese (guardrails, fallbacks, clarification)
    ├── test_vi_parser.py         # Vietnamese parser rules + held-out paraphrases (data/vi_parser_heldout.json)
    ├── test_llm_fallback.py      # Gemini path with a fake client: timeout / malformed JSON / valid JSON
    ├── test_eval.py              # English benchmark schema, run_eval.py, cycle and priority-weight checks
    ├── test_step5_features.py    # Store, queries, approval, drafts, urgent/busy re-planning, overload, daily cap
    ├── test_retrieval.py         # Recurring calendar + template matching
    ├── test_priority_score.py    # P(t) hand-calculation tests
    ├── test_evaluate.py          # Tests of the evaluation harness itself
    ├── test_api.py               # Step 6 HTTP API with FastAPI TestClient (temporary SQLite file per test)
    ├── test_task_lifecycle.py    # Step 6 complete / cancel (with dependency chain) / edit
    └── test_web_ui.py            # Step 6 web UI: assets, XSS rule, route / error coverage, WCAG contrast, examples
```

---

## 2. Prerequisites

* **Python 3.10+** installed on your system.
* *(Optional for offline testing)* A **Google Gemini API Key** (from [Google AI Studio](https://aistudio.google.com/)).
  * If no API key is configured—or if `GEMINI_API_KEY=your_api_key_here`—the assistant automatically runs in **deterministic offline fallback mode** (regex parser + deterministic task chunker) so all unit tests and smoke tests work without internet access.

---

## 3. Environment Variable Setup (`.env`)

In the root folder of the project (`smart-virtual-assistant/`), create or open the `.env` file:

```env
# Use your real key for live Gemini extraction, or leave the placeholder for offline fallback mode:
GEMINI_API_KEY=your_api_key_here
MODEL_NAME=gemini-2.5-flash
REQUEST_TIMEOUT_SECONDS=5.0
```

*(Ensure `.env` stays listed in `.gitignore` so API keys are never committed to GitHub).*

---

## 4. Environment Setup

### Option A: Linux (Ubuntu / Debian / WSL) / macOS

1. **Open your terminal in the project root** (`smart-virtual-assistant/`).
2. **Ensure `venv` and `pip` are installed** *(Ubuntu/Debian only)*:
   ```bash
   sudo apt update && sudo apt install -y python3-venv python3-pip
   ```
3. **Create and activate the virtual environment**:
   ```bash
   python3 -m venv venv
   source venv/bin/activate
   ```
   *(Once activated, `(venv)` will appear at the start of your prompt).*
4. **Install required dependencies**:
   ```bash
   pip install -r requirements.txt
   ```

### Option B: Windows (PowerShell or Command Prompt)

1. **Open PowerShell or CMD in the project root** (`smart-virtual-assistant/`).
2. **Create the virtual environment**:
   ```powershell
   python -m venv venv
   ```
3. **Activate the virtual environment**:
   * **PowerShell:**
     ```powershell
     .\venv\Scripts\Activate.ps1
     ```
     > **Note:** If PowerShell reports *"running scripts is disabled on this system"*, run this once first:
     > ```powershell
     > Set-ExecutionPolicy -ExecutionPolicy RemoteSigned -Scope CurrentUser
     > ```
   * **Command Prompt (CMD):**
     ```cmd
     venv\Scripts\activate.bat
     ```
4. **Install required dependencies**:
   ```powershell
   pip install -r requirements.txt
   ```

---

## 5. Running Tests & Module Smoke Tests

> **Important:** Always run commands from the **project root directory** (`smart-virtual-assistant/`) with your virtual environment activated, and use `python3 -m ...` (or `python -m ...` on Windows) so Python resolves `src.*` imports cleanly.

### 5.1 Run the Automated Pytest Suite (Recommended First Check)
Runs the full test suite (332 tests: routing, Vietnamese parser, Gemini fallbacks with a fake client, schedule state and re-planning, retrieval, P(t), evaluation harness, HTTP API, task lifecycle, web UI) in deterministic offline mode (no network calls or API quota consumed):

```bash
python3 -m pytest tests -v
```

What this test suite verifies:
* `SCHEDULE_EXECUTION` — Standard task scheduling with zero fixed-slot conflicts.
* `RETRIEVE_TEMPLATE_AND_SCHEDULE` — R3 template lookup before asking for clarification (`E_ROUTE_LOGIC` prevention).
* `DECOMPOSE_AND_SCHEDULE` — FM05 decomposition (strictly `> 240` mins, see `docs/adr/ADR-003-contract-alignment.md`) into 2–5 sub-tasks with exact duration conservation and sequential part ordering.
* `ASK_CLARIFICATION` — Missing mandatory `deadline` or `estimated_minutes`.
* `OVERLOAD_WARNING` — FM09 capacity overload detection when tasks exceed available slots before deadlines.
* `REJECT_INVALID_INPUT` — FM07 negative duration, past deadline, and FM08 cyclic dependency checks.
* `REJECT_OUT_OF_SCOPE` — FM01 prompt injection, destructive SQL/commands, homework/code generation, and therapy non-goal requests.

### 5.2 Run the Orchestration Router Smoke Test (Task 11)
Runs 7 end-to-end scenarios through `process_request()` and prints each route, status, template match, scheduled block, and execution time (completes in `< 5 seconds`):

* **Using your `.env` configuration (live API if key is set, fallback otherwise):**
  ```bash
  python3 -m src.orchestration.router
  ```
* **Force offline deterministic fallback mode (Linux/macOS):**
  ```bash
  GEMINI_API_KEY=your_api_key_here python3 -m src.orchestration.router
  ```
* **Force offline deterministic fallback mode (Windows PowerShell):**
  ```powershell
  $env:GEMINI_API_KEY="your_api_key_here"; python -m src.orchestration.router
  ```

### 5.3 Run Individual Capability Smoke Tests
Each core capability module includes a standalone `__main__` verification block:

```bash
# 1. R3 Retrieval Engine (loads data/sample_calendar.json & tests template matching)
python3 -m src.capabilities.retrieval

# 2. R2 Deterministic Scheduler (runs 5 solver scenarios: DAG, Backtracking, Overload, Cycles, Preemption)
python3 -m src.capabilities.scheduler

# 3. R4 LLM Decomposer (tests multi-task extraction, missing-deadline detection & 240-min decomposition)
python3 -m src.capabilities.llm_decomposer
```

### 5.4 Test a Custom Prompt Interactively
You can test `process_request()` with any custom natural-language request directly from the terminal:

```bash
python3 -c '
from datetime import datetime
from src.orchestration.router import process_request

res = process_request(
    "Mình cần làm lab Python 2 tiếng trước 18h ngày mai",
    datetime(2026, 10, 20, 8, 0, 0),
)
print(res.model_dump_json(indent=2))
'
```

Several messages that share one schedule (Step 5, ADR-005): pass the same `ScheduleStore` to every call. Use `ScheduleStore("data/schedule.db")` to keep the schedule on disk (the same file the web API uses).

```bash
python3 -c '
from datetime import datetime
from src.orchestration.router import process_request, approve_proposal
from src.storage.schedule_store import ScheduleStore

now, store = datetime(2026, 10, 26, 8, 0), ScheduleStore()
print(process_request("Ôn chương 1 Vật lý 3 tiếng trước 23h tối nay", now, store=store).message)
print(process_request("Thống kê giờ học từng ngày tuần này", now, store=store).message)
ask = process_request("Nhớ xếp lịch làm bài tập Đại số tuyến tính nhé", now, store=store)
print(ask.message)
print(process_request("ok theo gợi ý, hạn tối thứ Sáu", now, store=store, draft_id=ask.draft_id).message)
big = process_request("Viết luận văn khoảng 9 tiếng trước 23h Chủ nhật", now, store=store)
print(big.status, approve_proposal(big.proposal_id, now, store).message)
'
```

---

### 5.5 Run the Benchmark Evaluation (R8)
Runs the 30 cases of `evaluation/benchmark_cases.json` through the real orchestrator and computes the five metrics (entity accuracy, routing accuracy, hard-constraint satisfaction, safeguard reliability, latency) plus an error-taxonomy breakdown:

```bash
# Offline: regex parser only, no network, deterministic (default)
python evaluation/evaluate.py --tag v1

# Live: real Gemini API (needs a real GEMINI_API_KEY in .env). --delay 7 keeps the free tier under
# ~10 requests/min; the report shows "parser used per case" so fallbacks to rules are visible.
python evaluation/evaluate.py --tag v1-live --mode live --delay 7

# Before / after comparison of two saved runs (improvement-cycle evidence)
python evaluation/evaluate.py --compare evaluation/results/v1.json evaluation/results/v2.json
```

Each run writes `evaluation/results/<tag>.json` (every case and check) and `<tag>.md` (readable report). Expectation keys the evaluator cannot check yet are listed per case under `unchecked_expectations`, never silently ignored. The evaluator itself is tested by `tests/test_evaluate.py`.

### 5.6 Run the Web App (Step 6, ADR-007)
Single user, local only, no login. No Node / npm build: the page is plain HTML + CSS + JavaScript modules served by FastAPI. The schedule is kept in `data/schedule.db` (git-ignored). Gemini is optional; without a key everything runs offline with the Vietnamese rule-based parser.

```bash
pip install -r requirements.txt
cp .env.example .env              # optional: GEMINI_API_KEY, DEMO_NOW, ALLOW_DEMO_RESET=1
python -m uvicorn src.api.main:app --reload
```

Open **http://127.0.0.1:8000/** in Chrome, Edge or Firefox. The interactive API documentation is at http://127.0.0.1:8000/docs.

> **Supported devices:** laptop / desktop (screen width ≥ 1024 px) is the only officially supported target. Mobile and tablet layouts exist but are **best-effort** and outside the team's test scope (ADR-007 D10).

| Area | What it does |
| :--- | :--- |
| Header | **Giờ demo** switch: every request is sent with this fixed time (default Monday 26/10/2026 08:00, the week of `data/sample_calendar.json`); turn it off to use the real clock. Badge **Offline (luật)** / **Gemini** shows the parser mode. **Làm mới dữ liệu** appears only with `ALLOW_DEMO_RESET=1`. |
| Chat | Vietnamese requests; one card per response route (scheduled, clarification with `draft_id`, approval, overload options A–D, query table / free slots / workload bars, re-planning, rejection with `error_code`, manual-form fallback). Each card shows the route and `parser_used`. The welcome card lists one example sentence per route. |
| Calendar | Week grid 07:00–23:00: fixed timetable (grey), busy times you reported (striped), booked blocks (blue), proposals waiting for approval (dashed), moved / preempted blocks (green outline + label). (Best-effort on phones: one day at a time.) |
| Tasks | Below the calendar: **Hoàn thành**, **Sửa** (cancel + pre-filled form), **Hủy** (asks again before cancelling a dependency chain). Clicking a block opens the same actions. |

**Demo reset.** Start with `ALLOW_DEMO_RESET=1` (in `.env` or the shell) to get the **Làm mới dữ liệu** button, or stop the server and delete `data/schedule.db`.

**Fallback mode (UC11) in the browser.** It cannot be triggered by a sentence offline. Start the server with a timetable path that does not exist, e.g. PowerShell: `$env:CALENDAR_PATH="data/missing.json"; python -m uvicorn src.api.main:app`, then send any task: the manual form opens pre-filled (the week view shows an error, as expected).

**Calling the API directly.**

```bash
curl -s -X POST http://127.0.0.1:8000/api/chat -H "Content-Type: application/json" --data-binary @body.json
curl -s "http://127.0.0.1:8000/api/schedule/week?reference_now=2026-10-26T08:00:00"
```

with `body.json` saved as UTF-8: `{"message": "Ôn chương 1 Vật lý 3 tiếng trước 23h tối nay", "reference_now": "2026-10-26T08:00:00"}`.

> **Windows:** curl in Git Bash / PowerShell may not send Vietnamese typed inside `-d '...'` as UTF-8 (the server then answers `400`). Use a UTF-8 file with `--data-binary @body.json`, or the `/docs` page.

| Endpoint | Purpose |
| :--- | :--- |
| `GET /` | the web app |
| `POST /api/chat` | one message → `OrchestratorResponse` (send `draft_id` to answer a clarification) |
| `POST /api/proposals/{id}/approve` · `/reject` | approve or drop a decomposition / partial overload plan |
| `DELETE /api/drafts/{id}` | drop a pending clarification question |
| `POST /api/tasks/manual` | manual task form (fallback mode, overload options, editing) |
| `POST /api/tasks/{id}/complete` · `/cancel` | mark done / cancel (cancelling a chain needs `confirm_cascade: true`) |
| `GET /api/schedule/week` | fixed timetable, busy times, booked blocks and tasks of one week |
| `GET /api/health` | `llm_mode` (`gemini` / `rules_offline`), demo time |
| `POST /api/demo/reset` | wipe the schedule; only when `ALLOW_DEMO_RESET=1` |

## 6. Common Troubleshooting

| Error | Cause | Solution |
| :--- | :--- | :--- |
| `ModuleNotFoundError: No module named 'dotenv'` (or `pydantic` / `pytest`) | Virtual environment is not activated, or dependencies are missing. | Activate the venv (`source venv/bin/activate` on Linux or `.\venv\Scripts\Activate.ps1` on Windows) and run `pip install -r requirements.txt`. |
| `source venv/bin/activate` does not switch `which python3` | The `venv/` folder was moved or copied from another directory/machine. | Either run `venv/bin/python3 -m ...` directly, or recreate the virtual environment with `rm -rf venv && python3 -m venv venv` and reinstall packages. |
| `ModuleNotFoundError: No module named 'src'` | Running a script from inside a subfolder instead of the repository root. | `cd` to the root `smart-virtual-assistant/` directory and run with `python3 -m src.orchestration.router`. |
| `Error: Unable to locate package pydantic` | Trying to install Python packages via `sudo apt install` instead of `pip`. | Use `pip install ...` inside the activated virtual environment. |

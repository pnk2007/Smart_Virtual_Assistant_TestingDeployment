# Smart Virtual Assistant (`smart-virtual-assistant`)

A modular, local-first personal study & productivity assistant built to extract tasks from natural language (Vietnamese & English), match historical duration templates, decompose large tasks, solve conflict-free schedules around fixed university timetables, and serve a sleek Notion Light/Dark Web UI workspace with full Task CRUD over FastAPI.

---

## Table of Contents
1. [Quick Start (60-Second Setup)](#1-quick-start-60-second-setup)
2. [Project Architecture & Directory Structure](#2-project-architecture--directory-structure)
3. [Step-by-Step Environment & `venv` Setup](#3-step-by-step-environment--venv-setup)
   - [Linux (Ubuntu / Debian / WSL) & macOS](#option-a-linux-ubuntu--debian--wsl--macos)
   - [Windows (PowerShell & CMD)](#option-b-windows-powershell--cmd)
4. [Environment Variables (`.env`) Configuration](#4-environment-variables-env-configuration)
5. [Running & Testing the Web UI (FastAPI Server)](#5-running--testing-the-web-ui-fastapi-server)
   - [Starting the Notion Workspace UI Server](#51-starting-the-notion-workspace-ui-server)
   - [Web UI Walkthrough & Features](#52-web-ui-walkthrough--features)
   - [REST API Endpoints & `curl` Examples](#53-rest-api-endpoints--curl-examples)
   - [Testing Manual Fallback Mode & Demo Reset](#54-testing-manual-fallback-mode--demo-reset)
6. [Running Automated Tests (`pytest`) & Smoke Tests](#6-running-automated-tests-pytest--smoke-tests)
   - [Full Pytest Suite (341 Tests)](#61-run-the-full-pytest-suite-341-tests)
   - [Run Individual Test Suites (Web UI, API, Router, Parser)](#62-run-individual-test-suites)
   - [Run Module Smoke Tests](#63-run-individual-module-smoke-tests)
   - [Interactive CLI Prompt Testing](#64-test-custom-prompts-interactively-from-the-cli)
7. [Running Benchmark Evaluations (R8)](#7-running-benchmark-evaluations-r8)
   - [Vietnamese 30-Case Benchmark (`evaluate.py`)](#71-vietnamese-30-case-benchmark-evaluationevaluatepy)
   - [English 30-Case Benchmark (`run_eval.py`)](#72-english-30-case-benchmark-evaluationrun_evalpy)
8. [Troubleshooting Guide](#8-troubleshooting-guide)

---

## 1. Quick Start (60-Second Setup)

```bash
# 1. Clone and enter the repository root
git clone https://github.com/Cosmify404/smart-virtual-assistant.git
cd smart-virtual-assistant

# 2. Create and activate a fresh Python virtual environment (Python 3.10+)
python3 -m venv venv
source venv/bin/activate          # On Windows PowerShell: .\venv\Scripts\Activate.ps1

# 3. Install all required packages (FastAPI, Uvicorn, Pydantic, Pytest, etc.)
pip install --upgrade pip
pip install -r requirements.txt

# 4. Create your local .env configuration (runs 100% offline if no Gemini key is added)
cp .env.example .env

# 5. Run the automated test suite (412 tests)
python3 -m pytest tests -v

# 6. Start the Notion / Linear Light & Dark Web UI Workspace at http://127.0.0.1:8000
python3 -m uvicorn src.ui.server:app --reload --host 127.0.0.1 --port 8000
```

---

## 2. Project Architecture & Directory Structure

```text
smart-virtual-assistant/
├── .env.example                  # Template environment variables (copy to .env)
├── requirements.txt              # All Python dependencies (Core + FastAPI Web UI + Pytest)
├── data/
│   ├── sample_calendar.json      # Fixed weekly & dated calendar slots (lectures, labs, sleep, meals)
│   ├── task_templates.json       # Historical task duration templates (R3 - Vietnamese & English)
│   └── schedule.db               # Local SQLite database created automatically at runtime (git-ignored)
├── src/
│   ├── schemas.py                # Locked Pydantic data contracts (TaskItem, FixedSlot, OrchestratorResponse)
│   ├── capabilities/
│   │   ├── retrieval.py          # R3: Fixed calendar loader & historical duration lookup + heuristics
│   │   ├── scheduler.py          # R2: Deterministic scheduling solver (15m grid, DAG, Max-Heap, Backtracking)
│   │   ├── llm_decomposer.py     # R4: Bilingual task extraction, compound clause splitter & fallbacks (FM03/FM04)
│   │   ├── vi_parser.py          # R4: Deterministic Vietnamese rule-based parser & intent classifier
│   │   ├── query_service.py      # UC04: Answers schedule queries via SQLite without LLM calls
│   │   ├── reoptimizer.py        # UC08/UC09: Urgent task preemption, busy slot rescheduling, overload options
│   │   └── validator.py          # Stage 1/2 input validation helpers
│   ├── storage/
│   │   └── schedule_store.py     # SQLite persistence for tasks, scheduled blocks, busy slots, drafts & proposals
│   ├── safety/
│   │   └── guardrails.py         # R7: Pre-LLM gatekeeper (safety, trivia, gibberish, injection) & zero-conflict verification
│   ├── orchestration/
│   │   ├── router.py             # R5: End-to-end gatekeeper routing pipeline + approve_proposal() (UC05)
│   │   └── state.py              # Session state tracker (clarification lifecycle, overload candidates, pins, CRUD)
│   ├── ui/                       # FastAPI Web Server & Compiled React/Vite Production Assets
│   │   ├── server.py             # FastAPI UI app + Task CRUD + Greedy vs. Anti-Greedy comparison API
│   │   └── static/               # Compiled production bundle (index.html, style.css, app.js)
├── frontend/                     # React + TypeScript + Tailwind + shadcn/ui + FullCalendar v6 + Recharts
│   ├── src/                      # Components (CalendarStage, RightCopilotDrawer, NotesWorkspace, AlgorithmLabStudio, SettingsWorkspace)
│   └── vite.config.ts            # Builds directly into src/ui/static/ (`npm run build --prefix frontend`)
│   └── api/                      # Core REST API endpoints & settings (Step 6, ADR-007)
│       ├── main.py               # Legacy Step 6 application factory (`src.api.main:app`)
│       ├── routes.py             # /api/* REST endpoints (chat, proposals, drafts, manual tasks, week schedule)
│       ├── deps.py               # Per-request SQLite store & reference_now resolution (Asia/Ho_Chi_Minh)
│       ├── settings.py           # Runtime settings loader (DB_PATH, CALENDAR_PATH, DEMO_NOW, ALLOW_DEMO_RESET)
│       ├── models.py             # HTTP request & response Pydantic schemas
│       ├── manual_entry.py       # Manual task form -> clarification draft -> process_request() bridge
│       └── static/               # Legacy Step 6 frontend assets
├── evaluation/
│   ├── benchmark_cases.json      # 30-case Vietnamese benchmark (TC01–TC30)
│   ├── benchmark_cases_en.json   # 30-case English benchmark (TC_01–TC_30)
│   ├── evaluate.py               # R8 evaluation harness for the Vietnamese benchmark
│   ├── run_eval.py               # R8 evaluation runner for the English benchmark
│   └── results/                  # Saved evaluation reports (v1, v2_step4, v2_step5, v1_baseline, v2_improved)
└── tests/
    ├── test_web_ui.py            # Web UI tests: static assets, XSS safety, route coverage, WCAG contrast
    ├── test_api.py               # HTTP API tests via FastAPI TestClient (isolated temp SQLite DB per test)
    ├── test_task_lifecycle.py    # Complete / cancel (with dependency chain cascade) / edit flows
    ├── test_router.py            # End-to-end orchestration router & V3–V6 QA tests
    ├── test_vietnamese_pipeline.py # End-to-end Vietnamese pipeline tests
    ├── test_vi_parser.py         # Vietnamese parser rules + held-out paraphrases
    ├── test_llm_fallback.py      # Gemini API timeout, malformed JSON retry & fallback tests
    ├── test_step5_features.py    # ScheduleStore, queries, approvals, drafts, urgent/busy re-planning
    ├── test_retrieval.py         # Recurring calendar & template matching tests
    ├── test_priority_score.py    # Priority score P(t) formula verification
    ├── test_evaluate.py          # Vietnamese evaluation harness unit tests
    └── test_eval.py              # English benchmark schema, run_eval.py & V1-vs-V2 improvement tests
```

---

## 3. Step-by-Step Environment & `venv` Setup

### Prerequisites
* **Python 3.10 or higher** installed (`python3 --version` or `python --version`).
* **No Node.js / npm required:** The Web UI uses standard HTML, CSS, and native ES modules served directly by FastAPI.
* *(Optional)* A **Google Gemini API Key** from [Google AI Studio](https://aistudio.google.com/). Without a key, the application runs **100% offline** using the deterministic rule-based parser.

---

### Option A: Linux (Ubuntu / Debian / WSL) & macOS

1. **Open a terminal in the repository root** (`smart-virtual-assistant/`).
2. **Install `python3-venv` and `python3-pip`** *(Ubuntu/Debian only, if not already installed)*:
   ```bash
   sudo apt update && sudo apt install -y python3-venv python3-pip
   ```
3. **Create a fresh virtual environment** *(if an old or copied `venv/` folder exists from another machine, remove it first with `rm -rf venv`)*:
   ```bash
   python3 -m venv venv
   ```
4. **Activate the virtual environment**:
   ```bash
   source venv/bin/activate
   ```
   *(Verify activation: `which python3` should point to `.../smart-virtual-assistant/venv/bin/python3`).*
5. **Install all dependencies from `requirements.txt`**:
   ```bash
   pip install --upgrade pip
   pip install -r requirements.txt
   ```

---

### Option B: Windows (PowerShell & CMD)

1. **Open PowerShell or Command Prompt in the repository root** (`smart-virtual-assistant/`).
2. **Create the virtual environment**:
   ```powershell
   python -m venv venv
   ```
3. **Activate the virtual environment**:
   * **In PowerShell:**
     ```powershell
     .\venv\Scripts\Activate.ps1
     ```
     > **Note:** If PowerShell blocks script execution, run this once first:
     > ```powershell
     > Set-ExecutionPolicy -ExecutionPolicy RemoteSigned -Scope CurrentUser
     > ```
   * **In Command Prompt (CMD):**
     ```cmd
     venv\Scripts\activate.bat
     ```
4. **Install all dependencies from `requirements.txt`**:
   ```powershell
   pip install --upgrade pip
   pip install -r requirements.txt
   ```

### Installed Packages (`requirements.txt`)
| Package | Version | Purpose |
| :--- | :--- | :--- |
| `pydantic` | `>=2.5` | Strict data contracts (`src/schemas.py`) and JSON schema validation |
| `python-dotenv` | `>=1.0` | Loads `.env` configuration at startup |
| `google-genai` | `>=1.0` | Gemini API client for structured LLM extraction & decomposition |
| `fastapi` | `>=0.110` | REST API backend and static Web UI server (`src/ui/` & `src/api/`) |
| `uvicorn` | `>=0.27` | ASGI server to run the FastAPI web application |
| `pytest` | `>=8.0` | Automated unit & integration test runner |
| `httpx` | `>=0.27` | Required by `fastapi.testclient.TestClient` for API & Web UI tests |

---

## 4. Environment Variables (`.env`) Configuration

Copy `.env.example` to `.env` in the repository root:

```bash
cp .env.example .env
```

Default `.env` contents:

```env
# 1. Gemini API (Optional)
# Leave 'your_api_key_here' to run 100% offline with the deterministic rule-based parser.
GEMINI_API_KEY=your_api_key_here
MODEL_NAME=gemini-2.5-flash
REQUEST_TIMEOUT_SECONDS=5.0

# 2. Web App & Storage Paths (Step 6, ADR-007)
DB_PATH=data/schedule.db
# CALENDAR_PATH=data/sample_calendar.json
# TEMPLATES_PATH=data/task_templates.json

# 3. Demo Clock & Reset Controls
# Leave DEMO_NOW commented out to use the live real-time system clock in the Notion UI:
# DEMO_NOW=2026-10-26T08:00:00

# Set to 1 to enable POST /api/demo/reset:
ALLOW_DEMO_RESET=1
```

---

## 5. Running & Testing the Web UI (FastAPI Server)

### 5.1 Starting the Notion Workspace UI Server

From the repository root with your virtual environment activated:

* **Linux / macOS:**
  ```bash
  python3 -m uvicorn src.ui.server:app --reload --host 127.0.0.1 --port 8000
  ```
* **Windows PowerShell:**
  ```powershell
  python -m uvicorn src.ui.server:app --reload --host 127.0.0.1 --port 8000
  ```

Once started, open your browser:
* **Notion Workspace Web UI:** [http://127.0.0.1:8000/](http://127.0.0.1:8000/)
* **Interactive Swagger API Docs (`/docs`):** [http://127.0.0.1:8000/docs](http://127.0.0.1:8000/docs)
* **Health Check (`/api/health`):** [http://127.0.0.1:8000/api/health](http://127.0.0.1:8000/api/health)

*(Optional: To start with a completely empty schedule database, run `rm -f data/schedule.db*` before launching `uvicorn`.)*

---

### 5.2 Web UI Walkthrough & Features

| UI Component | How to Test It in the Browser |
| :--- | :--- |
| **Top Utility Bar** | • **Live Clock Pill:** Real-time system date & clock synchronized with the current calendar week.<br>• **+ Block Busy Time:** Opens the modal to block a personal appointment and automatically shift overlapping study tasks.<br>• **Export .ics:** Downloads your scheduled study blocks as a standard `.ics` calendar file.<br>• **Dark / Light Theme Switcher:** Smoothly toggles between Notion Light and Notion Dark mode (persisted in `localStorage`). |
| **Bilingual Task Planner** | Type natural English, Vietnamese, or compound bilingual prompts:<br>• **Compound Bilingual:** `"Đi chợ ngày mai, and I need 4 hours for Calculus midterm prep before Friday at 6pm"`<br>• **Exact Evening Window:** `"Finish OOP Homework tonight at 8pm, 90 minutes"` → Schedules `OOP Homework` at `20:00 – 21:30` tonight.<br>• **Target Weekday & Clock Time:** `"add reading books on monday night next week at 19:00 for 1.5 hours"` → Schedules `Reading books` on next Monday at `19:00 – 20:30`.<br>• **Target Day:** `"add reading book on this saturday"` → Schedules `Reading book` on Saturday.<br>• **Safety & Gatekeeper Guardrails:** Rejects trivia (`"can you tell me the year that WW2 ended?"`), gibberish (`"asdasfthcyreartyuklhjgfd"`), harmful inputs, and prompt injection cleanly without a false success toast. |
| **Task Detail Popover (Full CRUD)** | Click any blue scheduled study card on the **Agenda List** or **7-Day Board** (auto-flips upward near the bottom of the screen):<br>• **Quick Edit:** Edit the task's **Title**, **Start Time**, or **Duration (Mins)** and click **Save Changes**.<br>• **Pin Time Slot:** Locks the block at its current time slot.<br>• **Mark Completed:** Marks the task completed and immediately frees its capacity for new tasks (use **Clear Completed** in the toolbar to remove completed cards).<br>• **Delete Task:** Deletes the task (or press `Delete` / `Backspace` while the popover is open) and frees the time slot.<br>• **Routine / Class Slots:** Click any grey routine/class card and choose **Remove for This Week** to open up that slot (and click **Restore Hidden Slots** in the toolbar to restore). |

---

### 5.3 REST API Endpoints & `curl` Examples

| HTTP Method & Path | Description |
| :--- | :--- |
| `GET /` | Serves the Notion Light/Dark Web UI (`src/ui/static/index.html`) |
| `GET /api/health` | Returns `llm_mode` (`gemini` or `rules_offline`), `demo_now`, and `allow_demo_reset` |
| `GET /api/schedule/week` | Returns fixed slots, busy intervals, scheduled blocks, and tasks for the 7-day week |
| `POST /api/schedule` | Main natural-language scheduling endpoint (`user_input`, `reference_now`, optional `draft_id`) |
| `POST /api/clarify` | Submits a reply to a clarification prompt (`reply`, `draft_id`, `reference_now`) |
| `POST /api/clarify/cancel` | Clears pending clarification drafts in `ScheduleStore` and `SessionState` |
| `POST /api/overload/resolve` | Resolves an overload (`partial_fit`, `defer_lowest`, or `extend_horizon`) and updates the timetable |
| `POST /api/block/update` | Updates a scheduled block's title, start time, and duration with conflict validation |
| `POST /api/block/pin` | Pins a scheduled block in place and shifts unpinned tasks around it |
| `POST /api/block/complete` | Marks a block completed and frees its capacity in the solver |
| `POST /api/block/delete` / `DELETE /api/block/{id}` | Deletes a scheduled block and frees its time slot |
| `POST /api/tasks/clear-completed` | Removes all completed blocks from the timetable |
| `POST /api/fixed-slot/toggle` / `POST /api/fixed-slot/restore` | Hides or restores a default routine/class slot for the week |
| `POST /api/disrupt` | Blocks a personal busy interval and automatically shifts overlapping study blocks |

**Example CLI requests using `curl`:**

```bash
# 1. Check server health and parser mode
curl -s http://127.0.0.1:8000/api/health

# 2. Schedule a natural-language task
curl -s -X POST http://127.0.0.1:8000/api/schedule \
  -H "Content-Type: application/json" \
  -d '{"user_input": "Finish OOP Homework tonight at 8pm, 90 minutes"}'

# 3. Fetch the current week view
curl -s "http://127.0.0.1:8000/api/schedule/week"
```

---

### 5.4 Testing Manual Fallback Mode & Demo Reset

* **Resetting the Database:**
  * Run `rm -f data/schedule.db*` in the project root, or call `POST /api/demo/reset` when `ALLOW_DEMO_RESET=1`.
* **Simulating Fallback Manual Form (`UC11` / `FALLBACK_MANUAL_MODE`):**
  Start the server with a non-existent calendar file path so the orchestrator degrades gracefully to manual mode:
  ```bash
  CALENDAR_PATH=data/missing.json python3 -m uvicorn src.ui.server:app
  ```

---

## 6. Running Automated Tests (`pytest`) & Smoke Tests

> **Important:** Always run commands from the **repository root** (`smart-virtual-assistant/`) using your virtual environment's Python (`python3 -m ...` on Linux/macOS or `python -m ...` on Windows).

### 6.1 Run the Full Pytest Suite (341 Tests)
Runs all 12 test modules in deterministic offline mode (no internet connection or Gemini API quota needed; each API test uses an isolated temporary SQLite database):

```bash
python3 -m pytest tests -v
```

### 6.2 Run Individual Test Suites

```bash
# 1. Orchestration Router & V3-V6 QA Regression Tests (Guardrails, NLU dates/titles, state & CRUD)
python3 -m pytest tests/test_router.py -v

# 2. Web UI & HTTP API Tests (FastAPI endpoints, static assets, XSS, WCAG contrast, task lifecycle)
python3 -m pytest tests/test_web_ui.py tests/test_api.py tests/test_task_lifecycle.py -v

# 3. Vietnamese Parser, Gemini Fallback & Template Retrieval Tests (R3 & R4)
python3 -m pytest tests/test_vi_parser.py tests/test_vietnamese_pipeline.py tests/test_llm_fallback.py tests/test_retrieval.py -v

# 4. Schedule Store, Queries, Dynamic Re-Planning & Priority Scoring Tests (R2 & Step 5)
python3 -m pytest tests/test_step5_features.py tests/test_priority_score.py -v

# 5. Evaluation Harnesses & Benchmark Dataset Verification (R8)
python3 -m pytest tests/test_evaluate.py tests/test_eval.py -v
```

### 6.3 Run Individual Module Smoke Tests

Each core module has a built-in `__main__` verification script:

```bash
# Orchestration Router smoke test
GEMINI_API_KEY=your_api_key_here python3 -m src.orchestration.router

# R3 Retrieval Engine smoke test (fixed calendar loader + template matching)
python3 -m src.capabilities.retrieval

# R2 Deterministic Scheduler smoke test (5 solver scenarios: DAG, Backtracking, Overload, Cycles, Preemption)
python3 -m src.capabilities.scheduler

# R4 LLM Decomposer smoke test (multi-task extraction, missing deadline & decomposition conservation)
GEMINI_API_KEY=your_api_key_here python3 -m src.capabilities.llm_decomposer
```

### 6.4 Test Custom Prompts Interactively from the CLI

```bash
python3 -c '
from datetime import datetime
from src.orchestration.router import process_request

res = process_request(
    "Đi chợ ngày mai, and I need 4 hours for Calculus midterm prep before Friday at 6pm",
    datetime.now().replace(microsecond=0),
)
print(res.model_dump_json(indent=2))
'
```

---

## 7. Running Benchmark Evaluations (R8)

The project includes two 30-case benchmark suites (Vietnamese and English) evaluating the 5 quantitative metrics ($Acc_{\text{entity}}$, $Acc_{\text{route}}$, $CSR_{\text{hard}}$, $SRR$, and Latency $\bar{L}$ / $L_{p95}$) plus the 5 Error Taxonomy codes.

### 7.1 Vietnamese 30-Case Benchmark (`evaluation/evaluate.py`)
Evaluates `evaluation/benchmark_cases.json` (`TC01`–`TC30`):

```bash
# Run deterministic offline evaluation (writes evaluation/results/v2_step5.json and .md)
python3 evaluation/evaluate.py --tag v2_step5
```

### 7.2 English 30-Case Benchmark (`evaluation/run_eval.py`)
Evaluates `evaluation/benchmark_cases_en.json` (`TC_01`–`TC_30`):

```bash
# Run deterministic offline evaluation
python3 -m evaluation.run_eval --offline --output evaluation/results/v2_improved.json
```

### 7.3 Time Expressions and Live Gemini Checks (v11, ADR-008)
`tests/data/time_expressions.json` holds 23 sentences that say *when* to do the work ("vào thứ 4 từ 8 giờ",
"tối mai", "cuối tuần", "on Monday night next week at 19:00") or *by when* ("trước thứ 4"). They run offline in
`tests/test_time_expressions.py`. With a Gemini key in `.env`:

```bash
# The time set against the real Gemini API (about 25-50 requests); prints the real reason of every fallback
python evaluation/live_time_check.py
# The Vietnamese benchmark against Gemini; the report lists "Why Gemini fell back" per case
python evaluation/evaluate.py --tag v3_live --mode live --delay 10
```

---

## 8. Troubleshooting Guide

| Symptom / Error | Cause | Solution |
| :--- | :--- | :--- |
| `ModuleNotFoundError: No module named 'fastapi'` (or `'pydantic'`, `'dotenv'`, `'pytest'`, `'httpx'`) | Virtual environment is not activated, or `requirements.txt` was not installed. | Activate your venv (`source venv/bin/activate` or `.\venv\Scripts\Activate.ps1`) and run `pip install -r requirements.txt`. |
| `source venv/bin/activate` does not change `which python3` | The `venv/` folder was created in a different folder path or copied from another machine. | Either run `./venv/bin/python3 -m ...` directly, or recreate the venv: `rm -rf venv && python3 -m venv venv && source venv/bin/activate && pip install -r requirements.txt`. |
| `ModuleNotFoundError: No module named 'src'` | Running a script from inside a subdirectory (`cd src/...`) instead of the repository root. | `cd` back to the root `smart-virtual-assistant/` folder and run commands with `python3 -m ...`. |
| Port `8000` is already in use (`[Errno 98] Address already in use`) | Another `uvicorn` instance is still running in the background. | Stop the existing process or choose another port: `python3 -m uvicorn src.ui.server:app --port 8001`. |
| Browser shows stale UI after pulling changes | Browser cached an old JavaScript/CSS file. | Perform a hard refresh (`Ctrl+Shift+R` on Linux/Windows or `Cmd+Shift+R` on macOS). |

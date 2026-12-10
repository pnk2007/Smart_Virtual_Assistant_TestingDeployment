# ADR-009: Post-Milestone 2 Hybrid NLU, Anti-Greedy Benchmark & React/shadcn Web UI

* **Status:** Accepted
* **Date:** 2026-12-09 (Weeks 9–10)
* **Requirements:** R4, R5, R6, R8

## Context
Following Milestone 2 feedback, the team identified three gaps:
1. Lifestyle/habit inputs (e.g., `"go swim at 2pm about 2 hours"`, `"go gym about 1 hour daily"`) were treated identically to academic deadlines, triggering unnecessary clarification prompts or leaving trailing quantifiers in titles.
2. The Anti-Greedy pacing advantage over Naive Earliest-Fit Greedy existed only in backend solver logic and was not visually provable to users or evaluators.
3. The plain vanilla JS/HTML frontend lacked modular state management, rich data visualization, and interactive workspace polish.

## Decisions
1. **`entry_type` Contract (`src/schemas.py`):** Added `entry_type: Literal["academic_task", "personal_commitment"] = "academic_task"` to `TaskItem` and `ScheduledBlock`. Personal commitments (`splittable=False`) skip academic deadline clarification and schedule directly onto the requested slot or Today/Tomorrow, with `"daily"`/`"everyday"` expansion sharing a `series_id`.
2. **Deterministic NLU Pre/Post-Processor (`src/capabilities/llm_decomposer.py`):** Added 12-hour `am/pm` & Vietnamese time normalization, approximate duration extraction, and conversational filler/trailing-preposition title sanitization around structured Gemini calls.
3. **Greedy vs. Anti-Greedy Comparison API (`GET /api/schedule/compare-greedy`, `POST /api/schedule/seed-anti-greedy-demo`):** Runs a deterministic Naive Earliest-Fit Greedy baseline alongside the Anti-Greedy + DAG solver on the active week, computing daily load variance reduction (`variance_reduction_pct`), burnout-day counts, and per-task ADR-003 priority terms (`I(t)`, `E(t)`, `U(t)`, `P(t)`).
4. **React + TypeScript + `shadcn/ui` + FullCalendar v6 + Recharts Frontend (`frontend/`):** Compiles to `src/ui/static/` (`app.js`, `style.css`, `index.html`) preserving all FastAPI routes, static cache headers, and WCAG AA accessibility contracts.

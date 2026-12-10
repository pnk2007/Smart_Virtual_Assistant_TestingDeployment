# ADR-001: Project Track Selection & Problem Scope

* **Status:** Accepted
* **Date:** 2026-10-12 (Week 1)
* **Requirement:** R1 (Problem Boundary)

## Context
University students manage fragmented weekly schedules across fixed lectures/labs, multi-hour assignments with prerequisite dependencies, and personal commitments. Purely conversational chatbots lack constraint verification, while static calendars require manual slot hunting.

## Decision
We selected **Track A + Track B (Intelligent Study Companion & Personal Productivity Assistant)**—scoped specifically to undergraduate/graduate academic planning with:
1. Natural-language task extraction (English & Vietnamese) with deterministic offline fallbacks.
2. Historical duration template retrieval (`data/task_templates.json`) and fixed-timetable awareness (`data/sample_calendar.json`).
3. A deterministic constraint solver combining **Kahn's DAG topological sort**, **Max-Heap priority scoring**, and **Anti-Greedy multi-day pacing** with mandatory 15-minute recovery buffers.
4. Explicit non-goals: no homework/code generation, no medical/psychological therapy, and no destructive calendar wipes (`src/safety/guardrails.py`).

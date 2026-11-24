"""
Package: src/api  (Step 6 - ADR-007)

Thin FastAPI layer over the existing core. It never re-implements scheduling, routing or safety
logic: every endpoint calls `process_request`, `approve_proposal`, `ScheduleStore` or
`RetrievalEngine` and returns their results. Single user, local only, no login (ADR-007).

Run:  python -m uvicorn src.api.main:app --reload
"""

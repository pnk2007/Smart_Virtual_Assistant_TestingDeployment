"""
Live check of time expressions with the real Gemini API (v11, ADR-008).

Runs every sentence of tests/data/time_expressions.json through parse_request() with the key in
.env, at the reference time stored in that file, and prints for each case: which parser answered,
the task, the start / deadline it produced, PASS / FAIL against the expected window, and - when
Gemini failed - the real reason. Nothing is written to the schedule database.

    python evaluation/live_time_check.py              # ~2 requests per case, 5 s apart
    python evaluation/live_time_check.py --delay 8    # slower if you hit the per-minute limit
    python evaluation/live_time_check.py --only T01 T19

Uses about 25-50 requests of the daily free quota.
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from datetime import datetime
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from src.capabilities import llm_decomposer as llm  # noqa: E402

DATA = REPO_ROOT / "tests" / "data" / "time_expressions.json"


def verdict(case: dict, task) -> tuple[bool, str]:
    if task is None:
        return False, "no task"
    if task.title.casefold() != case["title"].casefold():
        return False, f"title {task.title!r}"
    if case["mode"] == "deadline":
        ok = task.requested_start is None and task.deadline == datetime.fromisoformat(case["deadline"])
        return ok, "" if ok else "deadline read as a start time / wrong deadline"
    start, end = (datetime.fromisoformat(x) for x in case["window"])
    if task.requested_start is None:
        return False, "read as a deadline (no start time)"
    if case.get("exact"):
        # The start must be exact; the end may be the duration or a later window end (the solver then
        # books the work at that start when it is free, as the offline end-to-end test checks).
        ok = task.requested_start == start and (task.deadline is None or task.deadline >= end)
        return ok, "" if ok else "wrong start time"
    ok = start <= task.requested_start and (task.deadline is None or task.deadline <= end)
    return ok, "" if ok else "outside the expected window"


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[1])
    ap.add_argument("--delay", type=float, default=5.0, help="seconds between cases (default 5)")
    ap.add_argument("--only", nargs="*", help="case ids to run, e.g. T01 T19")
    args = ap.parse_args()

    data = json.loads(DATA.read_text(encoding="utf-8"))
    now = datetime.fromisoformat(data["reference_now"])
    cases = [c for c in data["cases"] if not args.only or c["id"] in args.only]
    print(f"model={llm.DEFAULT_MODEL} timeout={llm.DEFAULT_TIMEOUT_SECONDS}s now={now:%a %d/%m/%Y %H:%M} cases={len(cases)}\n")

    passed, parsers = 0, {}
    for i, case in enumerate(cases):
        if i:
            time.sleep(args.delay)
        t0 = time.time()
        res = llm.parse_request(case["input"], now)
        task = res.tasks[0] if res.tasks else None
        ok, why = verdict(case, task)
        passed += ok
        parsers[res.parser] = parsers.get(res.parser, 0) + 1
        start = f"{task.requested_start:%a %d/%m %H:%M}" if task and task.requested_start else "-"
        dl = f"{task.deadline:%a %d/%m %H:%M}" if task and task.deadline else "-"
        print(f"{case['id']} {'PASS' if ok else 'FAIL'} [{res.parser}] {time.time() - t0:4.1f}s  {case['input']}")
        print(f"     -> {task.title if task else '-'!r} | {task.estimated_minutes if task else '-'} min | start {start} | end/deadline {dl}"
              + (f"   ({why})" if why else ""))
        if res.failure_detail:
            print(f"     Gemini failed: {res.failure_detail}")

    print(f"\nPASSED {passed}/{len(cases)} · parsers: " + ", ".join(f"{k} {v}" for k, v in sorted(parsers.items())))
    if parsers.get("rules_after_llm_failure"):
        print("Some cases did not reach Gemini (see 'Gemini failed' lines): this run is not a pure Gemini measurement.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

# ADR-008: "Do it at" time windows, Gemini start time, and visible Gemini failures (v11)

* **Status:** Accepted
* **Date:** 2026-11-28
* **Branch:** `v11-gemini-live-fixes` (based on `feat/v10-gcal-grid-notes-analytics-and-fixes`)
* **Builds on:** ADR-003 (contract), ADR-004 (Vietnamese understanding), ADR-005 (schedule state), ADR-007 (API/UI)

## 1. Context

The team's live test (27/11/2026, Gemini key on) reported badly placed tasks. Example: "thực hành dsa vào thứ 4
trong 2 tiếng từ 8 giờ", typed on Saturday 15:21, was booked **Saturday 15:30-17:30** with the title
"Thực hành dsa từ 8 giờ". Reproduced offline, the causes were:

1. **Every time phrase was read as a deadline.** Since Step 1 the system only had "finish before X". "vào thứ 4",
   "tối mai" and "cuối tuần" became deadlines, and the solver books the earliest free slot before a deadline:
   today.
2. **The Vietnamese rules only recognised a start time inside "từ X đến Y".** "từ 8 giờ", "lúc 8h" and
   "8h sáng thứ 4" were not starts. Two token bugs made it worse: "thứ 4 học" was not a weekday (the look-ahead
   that stops "thứ 4 tiếng" also rejected any word starting with *h*), and "chủ nhật này" left "Này" in the title.
3. **Gemini had no field for a start time.** Its JSON schema only had `deadline_iso`; the start was borrowed from
   the rule parser, so whenever the rules missed the phrase, Gemini could not help.
4. A request with only a time ("tonight 7:00pm, 90 minutes") created a task called "Task 1".
5. Every Gemini failure was reported as `WARN_LLM_TIMEOUT_FALLBACK_TRIGGERED`; the real reason (quota, overload,
   bad model name...) was hidden, so the 14/30 fallbacks of the `v3_live` run could not be diagnosed.

The English parser had already been fixed for (1)-(2) in v10 ("on Wednesday at 8am", "tonight").

## 2. Decisions

### D1. Deadline words vs "do it at"
A time phrase is a **deadline** only with a deadline word: `trước, hạn, hạn chót, deadline, trễ nhất, chậm nhất,
cho đến, đến trước, before, due, by` or a hand-in verb (`nộp, submit, hand in, turn in` - "nộp bài lúc 9h tối mai"
is due at 21:00). Any other time phrase says **when to do the work** and becomes a window
(`requested_start`, `deadline` = window end), using the soft-window support the router already had
(`requested_start` = earliest start; strict pin only when `deadline == start + duration`).

| Phrase (no deadline word) | Window |
| :--- | :--- |
| clock time + duration ("từ 8 giờ … 2 tiếng", "lúc 19h", "8h sáng thứ 4") | exactly `[start, start + duration]` (pinned, like "từ 8h đến 10h") |
| clock time, no duration | `[start, 23:00]` |
| part of the day ("sáng/trưa/chiều/tối/đêm" + day) | 07-12, 11-14, 13-18, 18-23, 20-23:30 |
| day only ("vào thứ 4", "chủ nhật này", "ngày mai") | 07:00-23:00 |
| "cuối tuần" | Saturday 07:00 - Sunday 23:00 |

A window that has already started begins at the next quarter hour; a window that is over keeps the old deadline
reading (validation then reports a past deadline). A clock time with no day that has passed today means tomorrow.

### D2. Gemini returns `start_iso`
`_ExtractedTaskSchema` gains `start_iso`; prompt rule 9 states D1 with the same windows and two Vietnamese
few-shot examples. Mapping order: the rule parser's window wins when it finds one (deterministic and tested);
otherwise Gemini's `start_iso` is used after sanity checks (dropped if after the deadline or if the window is
over; moved to now if already started); a deadline word in the text drops any Gemini start.

### D3. No placeholder tasks
A top-level ADD request whose every title is a parser placeholder ("Task N", "Công việc N") is rejected with
`ERR_MISSING_TASK_TITLE` and asks for the task name. Answers to a clarification (draft) are not affected.

### D4. Real Gemini failure reasons
`ParseResult.failure_detail` now carries the exception class and a short message (the key and any `AIza…` token
are masked). It is exposed as `OrchestratorResponse.llm_failure_detail`, stored by `evaluation/evaluate.py` and
listed in its report ("Why Gemini fell back"). `evaluation/live_time_check.py` runs the time set against the
real API and prints the reason next to each fallback.

### D5. Clock times are not "header:" colons (found 28/11)
"làm bài tập giải tích vào 19:00 thứ 5 trong 2 tiếng" lost its title ("00") and its start time: the Step 4
"header: item list" rule ("2 việc ưu tiên cao: …") took the colon of `19:00` as the header separator. A colon
between digits (`\d:\d{2}`) is now never a header colon. Case T24 of the time set.

### D6. The UI shows where the work went
A task booked in another week (e.g. next Thursday) was invisible because the calendar stayed on the current week.
`src/ui/static/app.js` now moves the week view to the week of the first new block and appends each block's day and
time to the assistant message ("→ Thu 03/12 · 19:00 – 21:00"). Blocks shorter than 45 minutes (28 px high) used to show only
their time line, which hid the title ("làm bài tập kinh tế vào 19:20 ngày mai trong 30 phút"); they now show the
title on one line (`is-compact`), and every block has a tooltip with title, time and duration.

### D7. Deterministic deadlines win over Gemini's (live check, 29/11)
First live run of `evaluation/live_time_check.py` (gemini-3.5-flash-lite, reference Fri 27/11/2026 15:00):
**22/24 answered by Gemini, 23/24 PASS**. The failure, T18 "Làm lab OOP 2 tiếng trước 23h thứ Tư", got a Gemini
deadline on the *previous* Wednesday (25/11 23:00). When the rule parser resolves a deadline from the weekday table
and the task is not a "do it at" window, its deadline now replaces Gemini's.

### D8. One retry on "503 UNAVAILABLE - high demand"
T20 fell back because Gemini answered `503 UNAVAILABLE ... experiencing high demand`. That answer comes back at
once (not a slow call), so the parser retries it once after 1 s (`SERVER_BUSY_RETRY_SECONDS`). Timeouts are still
never retried (FM04); a second 503 falls back to the rules with the reason in `llm_failure_detail`.

### D9. "Continuous" from the rules wins (live benchmark, 29/11)
Live Vietnamese benchmark `v3_live` (gemini-3.5-flash-lite): **29/30**, 23 cases answered by Gemini; the only
fallbacks were TC27/TC28, which *simulate* a timeout and a schema failure. The failure, TC23 "cày liền 8 tiếng … trong
ngày thứ Tư", came back splittable from Gemini, so 8 h were decomposed and spread over three days instead of the
expected daily-cap overload. The rules mark a task non-splittable only on an explicit word ("liền", "liên tục",
"không chia"), so that signal now overrides Gemini's `is_splittable`.

### D10. Long work in a soft window is still split (user test, 29/11)
"học vật lý 5 tiếng vào chủ nhật" was booked as one 5-hour block: the Step 5 rule "a task with a requested start is
one piece" (meant for "từ 8h đến 10h") also caught the new soft windows, and decomposed parts lost the window start.
Now only an **exact slot** (`deadline == start + duration`) is kept in one piece; soft windows are split and
decomposed as usual, and every part keeps `requested_start`, so all sessions stay inside the window.

### D11. A long exact slot is kept whole, with a break reminder (team decision, 29/11)
"học vật lý trong 5 tiếng từ 13:00 chủ nhật" is an exact slot chosen by the user, so it stays one block
(13:00-18:00): splitting it would either move work out of the slot or silently drop study time. Options considered:
A keep it silently, B split into sessions with breaks inside the slot (4.5 h instead of 5 h), C keep it and remind.
The team chose **C**: when an exact slot is longer than one study session (`LONG_PINNED_REMINDER_MINUTES` = 120),
the confirmation adds "Lưu ý: '<task>' kéo dài 5 giờ liên tục (13:00–18:00); bạn nên nghỉ 10–15 phút sau mỗi
60–90 phút học."

### D12. Intra-day anti-greedy and 08:00 day start (user tests, 29/11)
"tự học 5 tiếng vào chủ nhật tuần sau" was booked 07:00-08:30, 08:45-09:45, 10:00-11:30, 12:45-13:45 on an almost
empty Sunday. That is the semi-greedy rule working (earliest slot, 60-90 min sessions, 15 min breaks), but the
anti-greedy rule never fires for a one-day window: it needs a deadline more than 3 days away and spreads over
*days*. For a soft window that starts and ends on the same day (`_is_single_day_window`), the solver now first
tries to place at most **1**, then **2** sessions of the same task family (a task and its decomposed parts) per
part of the day (morning < 12:00 <= afternoon < 18:00 <= evening), and only then falls back to the ordinary ladder.
Result: 08:00 morning, 12:45 and 14:00 afternoon, 19:00 evening. A "tối chủ nhật" window stays in the evening;
deadline tasks keep the existing multi-day rule. A whole-day window now starts at **08:00** (was 07:00; "sáng" still
starts at 07:00), in the Vietnamese rules, the English parser and the Gemini prompt.

### D13. A window that is too small is an overload, never a booking outside it (user test, 29/11)
"học lý trong 3 tiếng vào sáng thứ năm": Thursday morning (07:00-12:00) has classes 07:00-10:00 and lunch from 11:30,
so only 1.5 h are free. The interval scheduler correctly failed, but the **backtracking fallback** ignored
`requested_start` and booked Sunday 19:00-22:15. It now starts its search at the window start. The overload
analysis also counted the free time from *now* to the window end (24.75 h, deficit 0); it now counts only the
window (1.5 h free, 1.5 h missing), says "trong khung 07:00 03/12–12:00 03/12" and offers D as "choose another or a
wider window". Removing either fix fails a test.

### D14. Merge with `feat/v11-qa-fixes-undo-tabs-and-focus-mode` (30/11)

* The teammate's UI (Undo/Redo, Notes/Stats/Settings tabs, Focus Mode, right-click menus, 24 h grid, EN/VI
  setting, recurrence) is taken as is. Our time and solver logic (D1–D13) is kept.
* The teammate's rule "continuous events are one sitting" (mock exam, meeting, gym, movie, dentist) is kept,
  but a study verb wins over an event word: "ôn bài kiểm tra 5 tiếng", "đọc tài liệu meeting" stay splittable.
* The English reply text in `src/ui/server.py` keeps the D11 break reminder and the D13 window + shortfall.
* The teammate's new test called `parse_request(..., use_llm=False)`, which does not exist; it was fixed to use
  the real API. Regression tests: `tests/test_v11_merge.py`.

## 3. Evidence

* `tests/data/time_expressions.json` (24 sentences: 17 Vietnamese "do it at", 2 deadlines, the 5 sentences of the
  team report) and `tests/test_time_expressions.py` (end-to-end on an empty schedule, Friday 27/11/2026 15:00).
  **Before the fix: 15 of 23 failed** (every Vietnamese "do it at" sentence except "từ 8h đến 10h"); after: 24/24 (T24 added with D5).
* Fake-Gemini tests: Gemini's start used when the rules find none; rules win over a wrong Gemini reading;
  deadline words drop a Gemini start; sanity checks; failure reason reported without the key.
* Mutation checks: removing Gemini's `start_iso` mapping fails 2 tests; removing the hand-in verbs fails 2 tests.
* Live check (29/11): 23/24 PASS, 22/24 answered by Gemini; T18 and T20 led to D7 and D8 (tests added).
* Live benchmark `v3_live` (29/11): 29/30; TC23 led to D9 (test added).
* After the D14 merge: full suite 408 passed, Vietnamese 30/30, English 30/30.
* Full suite 393 passed; disabling the intra-day rule fails its test. Benchmarks unchanged: Vietnamese 30/30, English 30/30 (128/128 entities).
* Changed expectation: `test_router.py::test_v5_compound_bilingual_clause_splitting_and_multiday_parts` -
  "Đi chợ ngày mai" is now done tomorrow (07:00-23:00) instead of "before tomorrow 21:00".

## 4. Consequences and limits

* "vào thứ 4 … 2 tiếng" without a clock time is placed anywhere on Wednesday, not at a guessed hour.
* A pinned time that hits a class still returns the fixed-commitment conflict (TC24 behaviour).
* Ambiguous phrases without a deadline word ("thứ 6 xong bài tập") are read as "do it on Friday"; users who mean a
  deadline should say "trước" / "hạn".
* The live behaviour of Gemini on these sentences still has to be measured with a key:
  `python evaluation/live_time_check.py`.

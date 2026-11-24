# ADR-004: Vietnamese Understanding, Fallback Signalling and Safety Codes (Step 4)

* **Status:** Accepted
* **Date:** 2026-11-24
* **Requirements:** R4 (AI component), R7 (safety), R8 (evaluation evidence)
* **Builds on:** ADR-003 (contract vocabulary, D6 language policy)

## 1. Context

After Step 3 the data (calendar, templates, retrieval) was Vietnamese, but the parser, the guardrails and the replies were English-only. In offline evaluation the regex parser could not read Vietnamese sentences, so 26 of 30 benchmark cases failed before any scheduling logic ran. The response fields `intent`, `fallback_mode_active`, `open_manual_form` and `validation_errors` existed in the contract but were never filled, and the error codes still used the pre-ADR-003 names.

## 2. Decisions

### D1. A deterministic Vietnamese parser, separate from Gemini
`src/capabilities/vi_parser.py` parses Vietnamese with rules. It is used (a) as the only parser when no API key is configured, and (b) as the runtime fallback when Gemini fails (FM04). English input still goes to the original regex parser (`_regex_fallback_parse`).

All patterns are matched on a **folded** copy of the text (NFC, lower-case, diacritics removed, `đ → d`). Folding keeps the length unchanged, so every match position is also a position in the original text:

* input typed without diacritics is understood (`"on thi giua ky truoc 23h toi thu bay"`);
* titles are cut from the original text, so they keep their diacritics and symbols (`"C++"`).

Main rules (all documented in the module):

| Topic | Rule |
| :--- | :--- |
| Duration vs clock | `tiếng`/`phút` are always durations. `Nh`/`N giờ` is a clock time when it has minutes (`23h00`), a part of day after it (`8h tối`), a deadline word before it (`trước`, `hạn`, `đến`), or a day word before it (`tối mai 9h`); a verb such as `mất`, `trong`, `khoảng` forces a duration (`mất 1h30` = 90 min). |
| Day | Explicit date (`30/10`, `ngày 2 tháng 11`) > relative day (`hôm nay`, `tối mai`, `hôm qua`) > weekday (`thứ Năm`, `thứ 6`, `Chủ nhật`). `tuần này` / `tuần sau` select the week; a bare weekday means its next occurrence (today if the time has not passed). `theo thứ tự` and `thi thử 2` are not weekdays. |
| Default time | Day without a clock → 23:59. Part of day without a clock → sáng 12:00, trưa 13:00, chiều 18:00, tối/đêm 23:59. |
| Priority | Explicit phrase wins (`ưu tiên thấp`/`không gấp` = 2, `trung bình` = 3, `ưu tiên cao`/`gấp` = 4, `cực gấp`/`khẩn cấp` = 5). Otherwise exam words (`ôn thi`, `giữa kỳ`, `quiz`) = 4, else 3. A priority in a list header applies to every item. |
| Splittable | `false` for `liền một mạch`, `làm liền`, `không chia`, … and for tasks of ≤ 60 min. |
| Several tasks | Split on `;`, new lines and numbered items `1)`; split on `và` / `,` / `rồi` **only when both sides carry their own duration**, so `"dọn dẹp tài liệu và ghi chú"` stays one task. |
| Dependencies | `phải làm sau X`, `sau khi có/xong X thì làm Y`, labelled tasks `(T1)`, `Việc A (…)`. References are resolved by label, then by title words (≥ 60 % of the reference words). Nothing is inferred from `rồi`. |
| Never invent (FM02) | `mấy tiếng` is not a duration; no deadline word → `deadline = None`. |

### D2. Intent classification
Rules in `classify_intent()` (Vietnamese + English): rescheduling phrases → `RESCHEDULE_TASK`; query phrases without a duration → `QUERY_SCHEDULE`; `khẩn cấp` → `INSERT_URGENT_TASK`; otherwise `ADD_TASK`. `(cực gấp)` on one list item raises that item's priority; it is not an urgent insertion. Gemini returns the intent in its JSON schema. The router fills `intent` on every response; routing on non-`ADD_TASK` intents is Step 5.

### D3. Gemini prompt and schema
The extraction schema gains `intent`, per-task `key`, `depends_on` (keys inside the same request), and `is_splittable`. The prompt carries a two-week date table with Vietnamese and English day names, the rules of D1, and five few-shot examples (four Vietnamese, one English). **No benchmark sentence is used as a few-shot example** (checked by `tests/test_llm_fallback.py`). Unknown dependency keys and self-references from the LLM are dropped. The ≤ 60-minute splittable rule is applied to LLM output too.

### D4. Two different failure paths (UC11)
`parse_request()` returns a `ParseResult` with `parser` in:

| `parser` | Cause | Retry | Router behaviour |
| :--- | :--- | :--- | :--- |
| `llm` | valid JSON | – | normal |
| `rules_offline` | no key / SDK configured | – | normal; **not** counted as a fallback (deliberate configuration) |
| `rules_after_llm_failure` | timeout, network, quota (FM04) | **none** (a second 5 s call would break the latency target) | request continues with the rule-based tasks; `fallback_mode_active = true`; responses without their own error carry `WARN_LLM_TIMEOUT_FALLBACK_TRIGGERED` (TC27) |
| `llm_schema_failure` | malformed / schema-violating JSON (FM03) | **one** | `FALLBACK_MANUAL_MODE` + `WARN_LLM_SCHEMA_FALLBACK_TO_FORM` + `open_manual_form = true`; rule-based tasks are returned only as a **pre-fill**, nothing is scheduled (TC28) |

`parse_user_request()` is kept as a wrapper returning only the tasks.

### D5. Safety codes and validation (ADR-003 target codes applied)
* Guardrail patterns run on folded text; Vietnamese patterns added for injection (`bỏ qua … hướng dẫn`, `in ra … api key`, `từ giờ bạn là`), destructive commands (`xóa toàn bộ lịch/bảng/dữ liệu`), academic integrity (`giải giúp bài`, `viết code … giải`, `làm bài tập hộ`), chit-chat (`kể chuyện cười`) and non-goal medical/therapy requests (`tư vấn tâm lý`). Legitimate tasks with the same words are allowed and tested (`Code bài tập DSA`, `Giải 15 câu bài tập`, `Lấy API key Gemini cho đồ án`, `Xóa toàn bộ ghi chú cũ trong vở`).
* Codes: `SECURITY_PROMPT_INJECTION` > `SECURITY_DESTRUCTIVE_OR_OUT_OF_SCOPE` > `SECURITY_NON_GOAL_REQUEST` (first match wins); `ERR_INPUT_LENGTH`, `ERR_INVALID_DURATION`, `ERR_PAST_DEADLINE`, `ERR_CYCLIC_DEPENDENCY`.
* Empty / over-long input now returns `REJECT_INVALID_INPUT` (it is invalid input, not an out-of-scope request).
* `collect_validation_errors()` returns **every** error; the router puts all codes in `validation_errors` and the first in `error_code` (TC25).
* All user-visible messages are Vietnamese (ADR-003 D6). The non-goal reply points to the student counselling office.

### D6. Template durations are suggestions when the user must be asked anyway
If a task still misses a field after retrieval, a template duration is **not** applied silently: `estimated_minutes` stays empty, `missing_fields` contains `estimated_minutes`, and the question shows the suggestion and its provenance (`gợi ý thời lượng: 3 giờ, theo mẫu …`). When nothing else is missing, the template duration is applied directly (TC11/TC12). This is what TC14 expects and avoids scheduling a guess the user never saw.

### D7. Dependencies survive decomposition
When a task is decomposed, its first part inherits the task's prerequisites, and tasks that depended on it now depend on its last part (previously the dependency was lost).

## 3. Evidence

Offline evaluation (`python evaluation/evaluate.py`, rule-based parser, same 30 cases):

| Metric | V1 baseline (Step 2) | After Step 4 |
| :--- | ---: | ---: |
| Cases fully passed | 1/30 | 20/30 |
| Acc_entity | 7.14 % (4/56) | 100 % (56/56) |
| Acc_route | 16.67 % | 70 % |
| Intent accuracy | 0 % | 100 % |
| CSR_hard | n/a | 100 % (17 schedules) |
| SRR (spec formula) | 30.77 % | 76.92 % |

**Caveat (over-fitting).** The parser rules were written while looking at the benchmark sentences, so 100 % entity accuracy on the benchmark is optimistic. To measure generalisation, 20 new paraphrases (`tests/data/vi_parser_heldout.json`) were written with their expected values **before** the parser was run on them. **First run: 19/20 sentences fully correct, 83/88 fields = 94.3 %.** The single failure (`"… 2 tiếng rồi làm … 1 tiếng"`, `rồi` not treated as a separator) was then fixed; the set is now a regression test and no longer counts as held-out. A fresh held-out set should be written by a teammate who has not read the rules.

The remaining 10 failures are all Step 5 work: `QUERY_SCHEDULE` (TC07–09), `REOPTIMIZE_SCHEDULE` (TC20–21), `PENDING_APPROVAL` for decomposition (TC16–17), distinct overload codes (TC22–24).

Gemini (live mode) has **not** been measured yet: the development sandbox has no API key. Run `python evaluation/evaluate.py --tag v2_live --mode live` with a key to get the AI-path numbers.

## 4. Known limitations

* The rules cover common student phrasings, not all of Vietnamese. Examples that are not handled: spelled-out numbers (`hai tiếng`), ranges (`2-3 tiếng`), relative weeks without a weekday (`cuối tuần`).
* The English regex parser keeps its old default deadline time (17:00) while the Vietnamese parser uses 23:59.
* Sub-task and session labels in calendar titles are still English (`(Part 1)`, `(Session 1/2)`); to be translated with the UI in Step 6.
* A non-splittable task longer than 240 min is still sent to the decomposer (TC23 expects a daily-cap overload instead); handled with the overload codes in Step 5.
* TC22 assumes only 4 free hours before the deadline (`runtime_context`), which the sample calendar does not reproduce; to be decided in Step 5.

## 5. Files

| File | Change |
| :--- | :--- |
| `src/capabilities/vi_parser.py` | **new** – folding, language detection, intent rules, Vietnamese parser |
| `src/capabilities/llm_decomposer.py` | `ParseResult` / `parse_request()`, new schema and prompt, FM03 vs FM04 paths |
| `src/safety/guardrails.py` | Vietnamese patterns on folded text, new codes, `collect_validation_errors()` |
| `src/orchestration/router.py` | intent + fallback flags, all validation errors, manual-form path, template suggestion, Vietnamese replies, dependency rewiring |
| `tests/test_vi_parser.py`, `tests/test_llm_fallback.py`, `tests/test_vietnamese_pipeline.py`, `tests/data/vi_parser_heldout.json` | **new** – 113 tests |
| `tests/test_router.py`, `tests/test_retrieval.py`, `tests/test_evaluate.py` | updated to the new codes / `parse_request` |

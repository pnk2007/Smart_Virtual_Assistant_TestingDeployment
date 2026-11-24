"""
Unit tests for src/capabilities/vi_parser.py (deterministic Vietnamese understanding, Step 4).

Most sentences here are deliberately NOT benchmark sentences, so a parser that only memorised the
30 benchmark inputs would fail. tests/data/vi_parser_heldout.json holds 20 paraphrases whose
expected values were written before the parser was first run on them (first run: 19/20 cases).

Run:  python -m pytest tests/test_vi_parser.py -v
"""

from __future__ import annotations

import json
import sys
from datetime import datetime
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[1]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from src.capabilities.vi_parser import (  # noqa: E402
    classify_intent,
    fold,
    looks_vietnamese,
    parse_vietnamese_request,
)

NOW = datetime(2026, 10, 26, 8, 0)  # Monday 08:00 (benchmark reference time)
HELDOUT = json.loads((REPO_ROOT / "tests" / "data" / "vi_parser_heldout.json").read_text(encoding="utf-8"))


def one(text: str, now: datetime = NOW):
    tasks = parse_vietnamese_request(text, now).tasks
    assert len(tasks) == 1, [t.title for t in tasks]
    return tasks[0]


def token_f1(a: str, b: str) -> float:
    import re

    ta, tb = re.findall(r"\w+", a.lower()), re.findall(r"\w+", b.lower())
    remaining, common = list(tb), 0
    for tok in ta:
        if tok in remaining:
            remaining.remove(tok)
            common += 1
    if not common:
        return 0.0
    p, r = common / len(ta), common / len(tb)
    return 2 * p * r / (p + r)


# ---------------------------------------------------------------------------
# Folding and language detection
# ---------------------------------------------------------------------------

def test_fold_keeps_length_and_strips_diacritics():
    text = "Ôn thi giữa kỳ Đại số trước 23h tối thứ Bảy"
    assert fold(text) == "on thi giua ky dai so truoc 23h toi thu bay"
    assert len(fold(text)) == len(text)


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("Ôn thi giữa kỳ 3 tiếng", True),
        ("on thi giua ky 3 tieng truoc thu bay", True),        # no diacritics
        ("Finish C++ pointer lab (90 minutes) by tomorrow at 17:00", False),
        ("I can do this later", False),
    ],
)
def test_language_detection(text, expected):
    assert looks_vietnamese(text) is expected


# ---------------------------------------------------------------------------
# Durations vs clock times
# ---------------------------------------------------------------------------

@pytest.mark.parametrize(
    ("text", "minutes"),
    [
        ("Làm lab 3h hạn 30/10", 180),                 # bare "3h" is a duration
        ("Đọc sách mất 1h30 trước thứ Sáu", 90),        # "mất 1h30" is a duration, not 01:30
        ("Viết essay 1 tiếng rưỡi trước thứ Sáu", 90),
        ("Học từ vựng 45p trước thứ Sáu", 45),
        ("Sửa slide 1 tiếng 30 phút trước thứ Sáu", 90),
        ("Đọc lại ghi chú nửa tiếng trước thứ Sáu", 30),
        ("Ôn lại phần con trỏ mấy tiếng trước thứ Sáu", None),   # "mấy tiếng" is NOT a number (FM02)
    ],
)
def test_duration_extraction(text, minutes):
    assert one(text).estimated_minutes == minutes


@pytest.mark.parametrize(
    ("text", "deadline"),
    [
        ("Nộp bài 1 tiếng trước 23h tối thứ Năm", datetime(2026, 10, 29, 23, 0)),
        ("Nộp bài 1 tiếng trước 8h tối thứ Năm", datetime(2026, 10, 29, 20, 0)),   # 8h tối = 20:00
        ("Tối mai 9h nộp bài luận, cần 1 tiếng", datetime(2026, 10, 27, 21, 0)),     # clock after day word
        ("Họp nhóm 1 tiếng hạn 12h trưa thứ Ba", datetime(2026, 10, 27, 12, 0)),
        ("Đọc slide 1 tiếng trước 17:30 thứ Tư", datetime(2026, 10, 28, 17, 30)),
        ("Làm bài 2 tiếng từ 8h00 đến 10h00 sáng thứ Ba", datetime(2026, 10, 27, 10, 0)),  # end of window
    ],
)
def test_clock_times_are_not_durations(text, deadline):
    assert one(text).deadline == deadline


# ---------------------------------------------------------------------------
# Days and dates
# ---------------------------------------------------------------------------

@pytest.mark.parametrize(
    ("text", "deadline"),
    [
        ("Ôn bài 1 tiếng trước thứ Hai", datetime(2026, 10, 26, 23, 59)),            # today, time not passed
        ("Ôn bài 1 tiếng trước thứ Hai tuần sau", datetime(2026, 11, 2, 23, 59)),
        ("Ôn bài 1 tiếng trước thứ 6", datetime(2026, 10, 30, 23, 59)),               # digit weekday
        ("Ôn bài 1 tiếng trước chủ nhật", datetime(2026, 11, 1, 23, 59)),
        ("Ôn bài 1 tiếng hạn 30/10", datetime(2026, 10, 30, 23, 59)),
        ("Ôn bài 1 tiếng trước ngày 2 tháng 11", datetime(2026, 11, 2, 23, 59)),
        ("Ôn bài 1 tiếng trước chiều thứ Tư", datetime(2026, 10, 28, 18, 0)),          # part of day only
        ("Ôn bài 1 tiếng trước ngày mai", datetime(2026, 10, 27, 23, 59)),
        ("Ôn bài 1 tiếng trước 21h", datetime(2026, 10, 26, 21, 0)),                   # clock only -> today
        ("Ôn bài 1 tiếng hạn 20h hôm qua", datetime(2026, 10, 25, 20, 0)),             # past: validator rejects it
    ],
)
def test_deadline_resolution(text, deadline):
    assert one(text).deadline == deadline


def test_new_year_date_rolls_over():
    task = one("Nộp tiểu luận 2 tiếng hạn 05/01", datetime(2026, 11, 20, 8, 0))
    assert task.deadline == datetime(2027, 1, 5, 23, 59)


@pytest.mark.parametrize(
    "text",
    [
        "Sắp xếp tài liệu theo thứ tự 1 tiếng",   # "thứ tự" is not Wednesday
        "Làm bài thi thử 2 tiếng",                # "thử 2" is not Monday
    ],
)
def test_words_that_look_like_weekdays_are_ignored(text):
    assert one(text).deadline is None


def test_no_deadline_is_never_invented():
    task = one("Tập gym 1 tiếng")
    assert task.deadline is None
    assert task.estimated_minutes == 60


# ---------------------------------------------------------------------------
# Priority, splittability, titles
# ---------------------------------------------------------------------------

@pytest.mark.parametrize(
    ("text", "importance"),
    [
        ("Đọc báo 1 tiếng trước thứ Sáu", 3),
        ("Đọc báo 1 tiếng trước thứ Sáu, không gấp", 2),
        ("Đọc báo 1 tiếng trước thứ Sáu, ưu tiên thấp", 2),
        ("Đọc báo 1 tiếng trước thứ Sáu, gấp", 4),
        ("Đọc báo 1 tiếng trước thứ Sáu (cực gấp)", 5),
        ("Ôn thi cuối kỳ 2 tiếng trước thứ Sáu", 4),                  # exam -> HIGH
        ("Ôn thi cuối kỳ 2 tiếng trước thứ Sáu, ưu tiên thấp", 2),    # explicit beats exam keyword
        ("Sau khi xong A 1 tiếng thì làm B 1 tiếng", 3),             # "thì" is not "thi" (exam)
    ],
)
def test_priority(text, importance):
    tasks = parse_vietnamese_request(text, NOW).tasks
    assert tasks and all(t.importance == importance for t in tasks)


@pytest.mark.parametrize(
    ("text", "splittable"),
    [
        ("Làm bài 3 tiếng trước thứ Sáu", True),
        ("Làm liền một mạch bài kiểm tra 2 tiếng trước thứ Sáu", False),
        ("Cày liền 5 tiếng đồ án trước thứ Sáu", False),
        ("Đọc ghi chú 1 tiếng trước thứ Sáu", False),     # <= 60 min is one sitting
    ],
)
def test_splittable(text, splittable):
    assert one(text).is_splittable is splittable


def test_title_keeps_symbols_and_diacritics():
    assert one("Ôn lại con trỏ C++ 2 tiếng trước thứ Sáu nhé").title == "Ôn lại con trỏ C++"


def test_title_from_input_without_diacritics_is_kept_as_typed():
    assert one("on thi giua ky mon CTDL 3 tieng truoc 23h toi thu bay").title == "On thi giua ky mon CTDL"


# ---------------------------------------------------------------------------
# Several tasks and dependencies
# ---------------------------------------------------------------------------

def test_and_inside_a_title_does_not_split():
    task = one("Dọn dẹp tài liệu và ghi chú môn Toán 2 tiếng trước thứ Sáu")
    assert task.title == "Dọn dẹp tài liệu và ghi chú môn Toán"


def test_header_shares_deadline_and_priority():
    tasks = parse_vietnamese_request(
        "Trước 20h thứ Năm có 2 việc ưu tiên cao: viết báo cáo 2 tiếng, làm slide 1 tiếng", NOW
    ).tasks
    assert [t.title for t in tasks] == ["Viết báo cáo", "Làm slide"]
    assert all(t.deadline == datetime(2026, 10, 29, 20, 0) and t.importance == 4 for t in tasks)


def test_dependency_written_after_a_task():
    tasks = parse_vietnamese_request(
        "1) Vẽ sơ đồ lớp (1h), 2) Code các lớp (3h - phải làm sau Vẽ sơ đồ lớp), hạn thứ Sáu", NOW
    ).tasks
    assert tasks[1].dependencies == [tasks[0].task_id]
    assert tasks[0].dependencies == []


def test_fork_join_dependencies_with_labels():
    tasks = parse_vietnamese_request(
        "(T1) Phân tích yêu cầu 1h; sau khi có T1 thì làm (T2) Thiết kế UI 2h và (T3) Thiết kế DB 2h; "
        "sau khi xong cả T2 và T3 thì làm (T4) Viết báo cáo 1h.",
        NOW,
    ).tasks
    ids = [t.task_id for t in tasks]
    assert [t.dependencies for t in tasks] == [[], [ids[0]], [ids[0]], [ids[1], ids[2]]]


def test_labelled_cycle_is_extracted_for_the_validator():
    tasks = parse_vietnamese_request(
        "Hai việc: Việc X (Thu thập dữ liệu 2h) phải làm sau Việc Y (Làm sạch dữ liệu 1h), "
        "và Việc Y phải làm sau Việc X.",
        NOW,
    ).tasks
    assert tasks[0].dependencies == [tasks[1].task_id]
    assert tasks[1].dependencies == [tasks[0].task_id]


# ---------------------------------------------------------------------------
# Intent
# ---------------------------------------------------------------------------

@pytest.mark.parametrize(
    ("text", "intent"),
    [
        ("Thứ mấy mình rảnh buổi tối?", "QUERY_SCHEDULE"),
        ("Liệt kê các việc còn lại tuần này", "QUERY_SCHEDULE"),
        ("Còn trống khung giờ nào chiều thứ Năm không", "QUERY_SCHEDULE"),
        ("Mình bị ốm, hủy lịch học chiều nay giúp mình", "RESCHEDULE_TASK"),
        ("Đổi lịch ôn bài sáng mai sang buổi tối", "RESCHEDULE_TASK"),
        ("Khẩn cấp, chèn bài nộp 1 tiếng trước 15h hôm nay", "INSERT_URGENT_TASK"),
        ("Code bài DSA 2 tiếng (cực gấp) trước thứ Năm", "ADD_TASK"),     # urgent priority, not an insertion
        ("Xếp lịch vào khung giờ còn trống để học 2 tiếng trước thứ Sáu", "ADD_TASK"),
    ],
)
def test_intent(text, intent):
    assert classify_intent(text) == intent


# ---------------------------------------------------------------------------
# Held-out paraphrases (over-fitting check)
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("case", HELDOUT["cases"], ids=[c["id"] for c in HELDOUT["cases"]])
def test_heldout_paraphrases(case):
    now = datetime.fromisoformat(HELDOUT["reference_now"])
    got = parse_vietnamese_request(case["input"], now).tasks
    assert len(got) == len(case["tasks"]), [t.title for t in got]
    for task, exp in zip(got, case["tasks"]):
        assert token_f1(task.title, exp["title"]) >= 0.8, (task.title, exp["title"])
        assert task.estimated_minutes == exp["minutes"]
        assert (task.deadline.isoformat() if task.deadline else None) == exp["deadline"]
        assert task.importance == exp["importance"]

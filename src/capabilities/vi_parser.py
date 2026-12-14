"""
Module: src/capabilities/vi_parser.py  (R4 - deterministic Vietnamese understanding)

Rule-based parser for Vietnamese scheduling requests. It is the deterministic fallback used when
Gemini is not configured, times out, or is unavailable (FM04), and it is the only parser used in
offline evaluation, so its accuracy is measured separately from the LLM (evaluation --mode offline).

Design
------
* Every pattern is matched on a "folded" copy of the input: NFC, lower-case, diacritics removed,
  "đ" -> "d". Folding keeps the string length identical, so a match span in the folded text is also
  a span in the original text. That gives two properties at once:
    - input typed without diacritics ("on thi giua ky truoc 23h toi thu bay") is understood;
    - task titles are cut from the ORIGINAL text, so they keep their diacritics.
* Nothing is invented (FM02): a missing duration or deadline stays None and the router asks for it.
  The only defaults are documented below (time of day when only a day is given, importance 3).
* The rules are written for general phrasings (number + unit, weekday names, clock formats, priority
  phrases), not for specific benchmark sentences. tests/test_vi_parser.py checks paraphrases that
  do not appear in evaluation/benchmark_cases.json to detect over-fitting.

Public API
----------
    fold(text) -> str
    looks_vietnamese(text) -> bool
    classify_intent(text) -> "ADD_TASK" | "QUERY_SCHEDULE" | "INSERT_URGENT_TASK" | "RESCHEDULE_TASK"
    parse_vietnamese_request(text, reference_now) -> ParsedRequest(intent, tasks)
    parse_time_window(text, reference_now) -> (start, end) | None     ("từ 14h đến 17h thứ Ba")
    parse_clarification_answer(text, reference_now) -> {"minutes", "deadline", "accepts_suggestion"}
"""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from typing import Optional

from src.schemas import TaskItem

# =====================================================================
# CONSTANTS
# =====================================================================

# Time of day used when the user names a day but no clock time ("trước thứ Sáu").
DEFAULT_DEADLINE_TIME: tuple[int, int] = (23, 59)
# Time of day used when only a part of the day is given ("trước chiều thứ Sáu").
PERIOD_DEFAULT_TIME: dict[str, tuple[int, int]] = {
    "sang": (12, 0),
    "trua": (13, 0),
    "chieu": (18, 0),
    "toi": (23, 59),
    "dem": (23, 59),
}
DEFAULT_IMPORTANCE: int = 3

# "Do it AT this time" windows (v11, ADR-008). When the user names a day / part of the day / clock
# time WITHOUT a deadline word ("trước", "hạn"...), the work is done inside that window, not merely
# before it: "tối mai" = tomorrow 18:00-23:00, "vào thứ 4" = Wednesday 08:00-23:00. A whole day starts at
# 08:00 (team feedback: 07:00 on a Saturday is too early); "sáng" explicitly still starts at 07:00.
DO_AT_DAY_WINDOW: tuple[tuple[int, int], tuple[int, int]] = ((8, 0), (23, 0))
DO_AT_PERIOD_WINDOW: dict[str, tuple[tuple[int, int], tuple[int, int]]] = {
    "sang": ((7, 0), (12, 0)),
    "trua": ((11, 0), (14, 0)),
    "chieu": ((13, 0), (18, 0)),
    "toi": ((18, 0), (23, 0)),
    "dem": ((20, 0), (23, 30)),
}
# Tasks of at most one hour are done in one sitting (one solver session is >= 60 min anyway).
UNSPLITTABLE_MAX_MINUTES: int = 60

WEEKDAY_INDEX: dict[str, int] = {  # Monday = 0 (datetime.weekday())
    "hai": 0, "2": 0, "ba": 1, "3": 1, "tu": 2, "4": 2,
    "nam": 3, "5": 3, "sau": 4, "6": 4, "bay": 5, "7": 5,
}
RELATIVE_DAY_OFFSET: dict[str, int] = {"nay": 0, "mai": 1, "qua": -1, "kia": 2}

# Explicit priority phrases (folded). Longer phrases are tried first, so "khong gap" wins over "gap".
PRIORITY_PHRASES: dict[str, int] = {
    "uu tien cao nhat": 5, "uu tien rat cao": 5, "cuc ky quan trong": 5, "cuc ky gap": 5,
    "cuc gap": 5, "rat gap": 5, "khan cap": 5,
    "muc do quan trong cao": 4, "quan trong cao": 4, "rat quan trong": 4, "uu tien cao": 4,
    "quan trong": 4, "gap": 4,
    "muc do quan trong trung binh": 3, "quan trong trung binh": 3, "uu tien trung binh": 3,
    "uu tien binh thuong": 3, "binh thuong": 3,
    "uu tien thap": 2, "quan trong thap": 2, "khong quan trong": 2, "it quan trong": 2,
    "khong quan trong lam": 2, "khong gap lam": 2, "khong gap": 2, "uu tien thap nhat": 1,
}
# Exam-like work is HIGH (4) when the user gives no explicit priority.
EXAM_PHRASES: list[str] = [
    "on thi", "ky thi", "bai thi", "di thi", "thi giua ky", "thi cuoi ky", "giua ky", "cuoi ky",
    "bai kiem tra", "quiz", "midterm", "final exam", "exam",
]
SPLITTABLE_FALSE_PHRASES: list[str] = [
    "lien mot mach", "mot mach", "lien mach", "khong chia nho", "khong chia", "khong tach", "lien tuc",
]
# Continuous single-session events (exams/tests, appointments, meetings, workouts/sports, movies, meals, trips/outings)
# Note: "on thi" / "on tap" / "study for exam" are divisible study preparation and stay splittable.
CONTINUOUS_EVENT_TITLE_PHRASES: list[str] = [
    "thi thu", "bai kiem tra", "kiem tra thu", "lam bai thi", "di thi",
    "hop nhom", "cuoc hop", "xem phim", "kham rang", "kham benh", "kham suc khoe", "nha si", "bac si",
    "di bien", "tam bien", "tap gym", "gym", "workout", "da bong", "cau long", "boi loi", "di boi", "swim", "swimming", "chay bo",
    "mock exam", "practice exam", "team meeting", "group meeting", "meeting", "watch a movie", "watch movie", "movie",
    "dentist", "doctor appointment", "appointment", "go to the beach", "go beach",
]

PERSONAL_COMMITMENT_PHRASES: list[str] = [
    "go gym", "go to gym", "go to the gym", "gym", "tap gym", "workout", "work out",
    "go swim", "go swimming", "swim", "swimming", "di boi", "boi loi",
    "run", "running", "jog", "jogging", "chay bo",
    "dinner", "have dinner", "eat dinner", "an toi",
    "lunch", "have lunch", "eat lunch", "an trua",
    "breakfast", "an sang",
    "movie", "watch movie", "watch a movie", "xem phim", "di xem phim",
    "hang out", "hangout", "di choi", "gap ban", "cafe", "ca phe",
    "dentist", "kham rang", "nha si", "doctor", "kham benh", "bac si",
    "shopping", "go shopping", "grocery", "di cho", "di sieu thi", "mua sam",
    "da bong", "cau long", "yoga", "meditation", "thien", "haircut", "cat toc",
    # 13/12: errands, family, events and part-time work found while checking slide "Upgrade 2"
    "cinema", "go to the cinema", "rap phim", "birthday party", "an sinh nhat", "di sinh nhat",
    "du sinh nhat", "tiec sinh nhat", "tiec", "dam cuoi", "wedding", "pick up", "don em", "don con", "don ban", "don me",
    "dua don", "call mom", "call dad", "call my", "phone call", "goi dien", "part-time", "part time",
    "lam them", "di lam", "ca lam",
]

# Words stripped from the start / end of a title (folded, whole words, applied repeatedly).
LEADING_FILLERS: list[str] = [
    "vui long", "lam on", "nho", "hay", "minh", "toi", "em", "tuan nay", "hom nay", "can", "muon",
    "phai", "se", "dinh", "moi co", "vua co", "co", "xep lich", "xep", "len lich", "lap lich",
    "dat lich", "them viec", "them task", "them", "tao task", "tao viec", "tao", "nhac toi",
    "nhac minh", "nhac", "danh dau", "giup minh", "giup", "cho minh", "ho minh", "dum minh",
    "gium minh", "danh", "trong", "mat", "khoang", "cay", "va", "viec",
]
TRAILING_FILLERS: list[str] = [
    "nhe ban", "nhe a", "nhe", "nha", "di", "thoi", "giup minh", "giup", "ho minh", "dum minh",
    "gium minh", "cho minh", "voi", "luon", "ngay", "vay", "a", "bai nay", "viec nay", "trong ngay",
    "trong", "mat", "khoang", "va", "can lam", "de lam", "can", "xep lich", "xep", "la", "han chot la",
    "han chot", "han", "truoc", "vao", "luc", "muc do", "tuan nay", "lam",
    "moi ngay", "hang ngay", "daily", "everyday", "every day",
]

# =====================================================================
# FOLDING AND LANGUAGE DETECTION
# =====================================================================

_VI_SPECIFIC_CHARS = set("ăâđêôơưĂÂĐÊÔƠƯ")


def fold(text: str) -> str:
    """Lower-case, strip diacritics, map đ->d. The result has exactly the same length as NFC(text)."""
    out: list[str] = []
    for ch in unicodedata.normalize("NFC", text or ""):
        low = ch.lower()
        if len(low) != 1:
            low = ch
        if low == "đ":
            out.append("d")
            continue
        out.append(unicodedata.normalize("NFD", low)[0])
    return "".join(out)


_VI_MARKER_RES = [
    re.compile(p)
    for p in (
        r"\btieng\b", r"\bphut\b", r"\bthu (?:hai|ba|tu|nam|sau|bay)\b", r"\bchu nhat\b", r"\btruoc\b",
        r"\bhan\b", r"\bminh\b", r"\bxep\b", r"\bnhe\b", r"\bviec\b", r"\bngay mai\b", r"\btoi nay\b",
        r"\buu tien\b", r"\blam\b", r"\bgio\b", r"\bmon\b", r"\bbai tap\b",
    )
]


def looks_vietnamese(text: str) -> bool:
    """True for Vietnamese input, with or without diacritics."""
    nfc = unicodedata.normalize("NFC", text or "")
    if any(ch in _VI_SPECIFIC_CHARS for ch in nfc):
        return True
    if any(unicodedata.combining(c) for c in unicodedata.normalize("NFD", nfc)):
        return True
    folded = fold(nfc)
    return sum(1 for rx in _VI_MARKER_RES if rx.search(folded)) >= 2


# =====================================================================
# INTENT CLASSIFICATION (Vietnamese + English)
# =====================================================================

_QUERY_RE = re.compile(
    r"\b(?:cho (?:minh|toi|em) xem|xem (?:lich|giup|cac|nhung|danh sach)|liet ke|thong ke|con trong"
    r"|khung gio (?:trong|nao)|bao nhieu (?:gio|tieng|viec)|tong so gio|lich (?:cua minh|hom nay|tuan nay)"
    r"|co (?:viec|lich) gi|show me|list my|what(?:'s| is) on my|when am i free|free slots?|how many hours)\b"
)
_RESCHEDULE_RE = re.compile(
    r"\b(?:doi lich|doi sang|doi gio|doi buoi|chuyen lich|chuyen sang|hoan lai|huy lich|huy buoi|xep lai"
    r"|lui lich|ban dot xuat|bi ban|minh ban|toi ban|em ban|ban di|reschedule|i'?m busy|move my)\b"
)
_URGENT_RE = re.compile(r"\b(?:khan cap|cuc khan|chen gap|chen ngay|urgent|asap|right now)\b")
_ADD_VERB_RE = re.compile(r"\b(?:xep|them|len lich|lap lich|dat lich|can lam|phai lam|add|schedule)\b")


def classify_intent(text: str) -> str:
    """
    Deterministic intent rules (first match wins):
      1. a rescheduling phrase ("dời lịch", "bận đột xuất")        -> RESCHEDULE_TASK
      2. a query phrase AND no duration / add verb                 -> QUERY_SCHEDULE
      3. an explicit emergency word ("khẩn cấp")                    -> INSERT_URGENT_TASK
      4. otherwise                                                  -> ADD_TASK
    A plain "(cực gấp)" on one item of a list only raises that item's priority; it is not an
    urgent insertion.
    """
    folded = fold(text)
    if _RESCHEDULE_RE.search(folded):
        return "RESCHEDULE_TASK"
    has_duration = bool(_find_durations(folded))
    if _QUERY_RE.search(folded) and not has_duration:
        return "QUERY_SCHEDULE"
    if folded.rstrip().endswith("?") and not has_duration and not _ADD_VERB_RE.search(folded):
        return "QUERY_SCHEDULE"
    if _URGENT_RE.search(folded):
        return "INSERT_URGENT_TASK"
    return "ADD_TASK"


# =====================================================================
# TIME TOKENS (durations, clock times, days)
# =====================================================================

# "4 tiếng", "2h", "1h30", "1 tiếng 30 phút", "1 tiếng rưỡi", "23h00" (the last is a clock, see below).
_HOUR_TOKEN_RE = re.compile(
    r"(?<![\w.,])(-?\d{1,3}(?:[.,]\d+)?)\s*(tieng|gio|hrs?|hours?|h)"
    r"(?:(\d{2})(?!\d)(?:\s*(?:phut|ph|p)\b)?|\s+(\d{1,2})\s*(?:phut|ph|p)\b|\s*:\s*(\d{2})(?!\d))?"
    r"(\s+ruoi\b)?(?![a-z0-9])"
)
_MINUTE_TOKEN_RE = re.compile(r"(?<![\w.,])(-?\d{1,4})\s*(phut|ph|p|mins?|minutes?)(?![a-z0-9])")
_HALF_HOUR_RE = re.compile(r"\bnua (?:tieng|gio)\b")
_COLON_CLOCK_RE = re.compile(r"(?<![\d:])(\d{1,2}):(\d{2})(?![\d:])")

_DURATION_VERB_BEFORE_RE = re.compile(r"(?:\b(?:mat|trong|trong vong|khoang|tam|chung|danh|het)\s*)$")
_CLOCK_PREP_BEFORE_RE = re.compile(
    r"(?:\b(?:truoc|han|han chot|han chot la|han la|luc|vao luc|vao|den|toi|cho den|tu luc|tre nhat"
    r"|tre nhat la|by|at|before|until)\s*)$"
)
_PERIOD_AFTER_RE = re.compile(r"^\s*(sang|trua|chieu|toi|dem)\b")
# A day or part-of-day word right before "9h" makes it a clock time: "tối mai 9h", "thứ Sáu 14h".
_DAY_WORD_BEFORE_RE = re.compile(
    r"(?:\b(?:sang|trua|chieu|toi|dem|nay|mai|thu\s*(?:hai|ba|tu|nam|sau|bay|[2-7])|chu\s*nhat)[\s,]*)$"
)

_DATE_RE = re.compile(r"(?<![\d/])(\d{1,2})\s*/\s*(\d{1,2})(?:\s*/\s*(\d{2,4}))?(?![\d/])")
_DATE_WORDS_RE = re.compile(r"\bngay\s+(\d{1,2})\s+thang\s+(\d{1,2})(?:\s+nam\s+(\d{4}))?\b")
_WEEKDAY_RE = re.compile(
    r"(?<!theo )\bthu\s*(hai|ba|tu|nam|sau|bay|[2-7](?!\s*(?:(?:tieng|gio|h|phut|lan|cau|bai)\b|\d)))\b"
    r"|\b(chu\s*nhat|cn)\b"
)
_RELATIVE_RE = re.compile(
    r"\b(?:(sang|trua|chieu|toi|dem)\s+(nay|mai|qua)|(?:hom|ngay)\s+(nay|mai|qua|kia)|(cuoi\s+tuan(?:\s+nay)?))\b"
)
# Bare "mai" = tomorrow after a time word, or opening the request / a clause ("mai 3 giờ chiều khám răng"
# was booked TODAY). Elsewhere a bare "mai" may be a name ("gặp Mai"), so it is left alone.
_ON_DAY_VI_RE = re.compile(r"\bvao\s+(?:thu\s*(?:hai|ba|tu|nam|sau|bay|[2-7])|chu\s*nhat|ngay\s+mai|mai)\b")
_BY_CLOCK_VI_RE = re.compile(r"\b(?:truoc|cham nhat|tre nhat)\s+(?:luc\s+)?\d{1,2}\s*(?:h|gio|:)")
_BARE_TOMORROW_RE = re.compile(r"(?:\b(?:truoc|vao|han|den|cho|het)\s+|^\s*|[,;.]\s*)(mai)\b")
_QUALIFIER_RE = re.compile(r"\btuan\s+(nay|sau|toi)\b")
# "chủ nhật này", "thứ 4 này": "này" right after a weekday = this week (masked from the title).
_WEEKDAY_THIS_RE = re.compile(r"(?:\bthu\s*(?:hai|ba|tu|nam|sau|bay|[2-7])|\bchu\s*nhat)\s+(nay)\b")
_PERIOD_RE = re.compile(r"\b(sang|trua|chieu|toi|dem)\b")

_TIME_GLUE_BEFORE_RE = re.compile(
    r"(?:\b(?:truoc|han chot la|han chot|han la|han|vao luc|vao|luc|den|cho den|toi luc|tu luc|tu"
    r"|tre nhat la|tre nhat|ngay|trong ngay|la)\s*)+$"
)


@dataclass
class _Token:
    kind: str           # duration | clock | date | rel | weekday | qual | period
    start: int
    end: int
    value: object = None
    period: Optional[str] = None


def _number(raw: str) -> float:
    return float(raw.replace(",", "."))


def _is_clock(folded: str, m: re.Match) -> bool:
    """Decides whether an 'N h' / 'N giờ' token is a clock time ("trước 23h") or a duration ("3h")."""
    unit = m.group(2)
    if unit not in ("h", "gio"):
        return False
    value = _number(m.group(1))
    if value < 0 or value > 24 or value != int(value):
        return False
    before = folded[max(0, m.start() - 25):m.start()]
    if _DURATION_VERB_BEFORE_RE.search(before):
        return False
    if m.group(3) or m.group(5):
        return True                                    # 23h00, 8h:30
    if _PERIOD_AFTER_RE.match(folded[m.end():m.end() + 10]):
        return True                                    # 8h tối, 12h trưa
    if _DAY_WORD_BEFORE_RE.search(before):
        return True                                    # tối mai 9h, thứ Sáu 14h
    if re.search(r"\btu\s*$", before):
        return True                                    # từ 7h (đến 9h): the start of a window
    return bool(_CLOCK_PREP_BEFORE_RE.search(before))  # trước 23h, hạn 12h


def _find_durations(folded: str, start: int = 0, end: Optional[int] = None) -> list[_Token]:
    """All duration tokens in folded[start:end] (clock times excluded). Values are minutes."""
    end = len(folded) if end is None else end
    window = folded[:end]
    tokens: list[_Token] = []
    for m in _HOUR_TOKEN_RE.finditer(window, start):
        if _is_clock(window, m):
            continue
        hours = _number(m.group(1))
        extra = m.group(3) or m.group(4) or m.group(5)
        minutes = hours * 60 + (int(extra) if extra else 0) * (1 if hours >= 0 else -1)
        if m.group(6):
            minutes += 30
        tokens.append(_Token("duration", m.start(), m.end(), int(round(minutes))))
    for m in _MINUTE_TOKEN_RE.finditer(window, start):
        if not any(t.start <= m.start() < t.end for t in tokens):
            tokens.append(_Token("duration", m.start(), m.end(), int(m.group(1))))
    for m in _HALF_HOUR_RE.finditer(window, start):
        tokens.append(_Token("duration", m.start(), m.end(), 30))
    return sorted(tokens, key=lambda t: t.start)


def _find_clocks(folded: str, start: int, end: int) -> list[_Token]:
    window = folded[:end]
    tokens: list[_Token] = []
    for m in _HOUR_TOKEN_RE.finditer(window, start):
        if _is_clock(window, m):
            hour = int(_number(m.group(1)))
            minute = int(m.group(3) or m.group(5) or m.group(4) or 0)
            if 0 <= hour <= 24 and 0 <= minute <= 59:
                tokens.append(_Token("clock", m.start(), m.end(), (hour % 24, minute)))
    for m in _COLON_CLOCK_RE.finditer(window, start):
        hour, minute = int(m.group(1)), int(m.group(2))
        if hour <= 23 and minute <= 59 and not any(t.start <= m.start() < t.end for t in tokens):
            tokens.append(_Token("clock", m.start(), m.end(), (hour, minute)))
    return tokens


def _find_day_tokens(folded: str, start: int, end: int, now: datetime) -> list[_Token]:
    window = folded[:end]
    tokens: list[_Token] = []
    for rx in (_DATE_RE, _DATE_WORDS_RE):
        for m in rx.finditer(window, start):
            day_num, month = int(m.group(1)), int(m.group(2))
            year = int(m.group(3)) if m.group(3) else now.year
            if year < 100:
                year += 2000
            try:
                target = date(year, month, day_num)
            except ValueError:
                continue
            if not m.group(3) and target < now.date() - timedelta(days=180):
                target = date(year + 1, month, day_num)   # "05/01" said in November -> next January
            tokens.append(_Token("date", m.start(), m.end(), target))
    for m in _RELATIVE_RE.finditer(window, start):
        if m.group(4):  # "cuối tuần" -> Sunday of the current week
            days_to_sunday = (6 - now.weekday()) % 7
            tokens.append(_Token("rel", m.start(), m.end(), days_to_sunday))
        else:
            word = m.group(2) or m.group(3)
            tokens.append(_Token("rel", m.start(), m.end(), RELATIVE_DAY_OFFSET[word], period=m.group(1)))
    for m in _BARE_TOMORROW_RE.finditer(window, start):
        if not any(t.start <= m.start(1) < t.end for t in tokens):
            tokens.append(_Token("rel", m.start(1), m.end(1), 1))
    for m in _WEEKDAY_RE.finditer(window, start):
        idx = 6 if m.group(2) else WEEKDAY_INDEX[m.group(1)]
        tokens.append(_Token("weekday", m.start(), m.end(), idx))
    for m in _QUALIFIER_RE.finditer(window, start):
        tokens.append(_Token("qual", m.start(), m.end(), "this" if m.group(1) == "nay" else "next"))
    for m in _WEEKDAY_THIS_RE.finditer(window, start):
        tokens.append(_Token("qual", m.start(1), m.end(1), "this"))
    return tokens


def _find_time_tokens(folded: str, start: int, end: int, now: datetime) -> list[_Token]:
    """Clock + day tokens, plus period words ("tối", "sáng") that touch one of them."""
    tokens = _find_clocks(folded, start, end) + _find_day_tokens(folded, start, end, now)
    anchors = list(tokens)
    for m in _PERIOD_RE.finditer(folded[:end], start):
        if any(a.start <= m.start() < a.end for a in anchors):
            continue
        touches = any(
            re.fullmatch(r"[\s(]*", folded[m.end():a.start]) is not None and a.start >= m.end()
            or re.fullmatch(r"[\s)]*", folded[a.end:m.start()]) is not None and a.end <= m.start()
            for a in anchors
        )
        if touches:
            tokens.append(_Token("period", m.start(), m.end(), m.group(1)))
    return sorted(tokens, key=lambda t: t.start)


def _apply_period(hour: int, period: Optional[str]) -> int:
    if period in ("chieu", "toi", "dem") and 1 <= hour < 12:
        return hour + 12
    if period == "trua" and 1 <= hour <= 5:
        return hour + 12
    return hour


def _resolve_deadline(tokens: list[_Token], folded: str, now: datetime) -> Optional[datetime]:
    clocks = [t for t in tokens if t.kind == "clock"]
    dates = [t for t in tokens if t.kind == "date"]
    rels = [t for t in tokens if t.kind == "rel"]
    weekdays = [t for t in tokens if t.kind == "weekday"]
    quals = [t for t in tokens if t.kind == "qual"]
    periods = [t for t in tokens if t.kind == "period"]

    if not (clocks or dates or rels or weekdays):
        return None

    # Clock: the end of a window ("từ 8h đến 10h") > a deadline clock ("trước 23h") > the first one.
    clock = None
    for pattern in (r"\b(?:den|toi|cho den)\s*$", r"\b(?:truoc|han|han chot|han chot la|tre nhat)\s*$"):
        clock = next((c for c in clocks if re.search(pattern, folded[max(0, c.start - 15):c.start])), None)
        if clock:
            break
    clock = clock or (clocks[0] if clocks else None)

    period = None
    if clock is not None:
        after = next((p for p in periods if re.fullmatch(r"[\s(]*", folded[clock.end:p.start] or "")), None)
        before = next((p for p in periods if p.end <= clock.start and re.fullmatch(r"\s*", folded[p.end:clock.start])), None)
        chosen = after or before
        period = chosen.value if chosen else None
    if period is None:
        period = next((r.period for r in rels if r.period), None) or (periods[0].value if periods else None)

    if clock is not None:
        hour, minute = clock.value
        hour = _apply_period(hour, period)
    elif period is None and not re.search(r"\b(?:truoc|han|han chot|tre nhat|cho den|den)\b", folded):
        hour, minute = (21, 0)
    else:
        hour, minute = PERIOD_DEFAULT_TIME.get(period, DEFAULT_DEADLINE_TIME)

    def at(day: date) -> datetime:
        return datetime(day.year, day.month, day.day, hour, minute)

    if dates:
        return at(dates[0].value)
    if rels:
        return at(now.date() + timedelta(days=rels[0].value))
    if weekdays:
        idx = weekdays[0].value
        qualifier = quals[0].value if quals else None
        monday = now.date() - timedelta(days=now.weekday())
        if qualifier == "next":
            return at(monday + timedelta(days=7 + idx))
        if qualifier == "this":
            return at(monday + timedelta(days=idx))
        candidate = at(now.date() + timedelta(days=(idx - now.weekday()) % 7))
        return candidate if candidate > now else candidate + timedelta(days=7)
    # Clock only ("trước 21h"): today, or tomorrow if that time has already passed.
    candidate = at(now.date())
    return candidate if candidate > now else candidate + timedelta(days=1)


_WINDOW_END_PREP_RE = re.compile(r"\b(?:den|toi|cho den)\s*$")
# Words that make a time phrase a DEADLINE ("trước thứ 4", "hạn 17h", "chậm nhất tối mai"). Handing
# work in ("nộp bài lúc 9h tối mai") is also a deadline: the time is when it is due, not when to work.
_DEADLINE_WORD_RE = re.compile(
    r"\b(?:truoc|han|han chot|deadline|tre nhat|cham nhat|cho den|den truoc|before|due|by"
    r"|nop|submit|hand in|turn in)\b"
)
_CUOI_TUAN_RE = re.compile(r"\bcuoi\s+tuan\b")


def _ceil_15(dt: datetime) -> datetime:
    dt = dt.replace(second=0, microsecond=0)
    extra = (-dt.minute) % 15
    return dt + timedelta(minutes=extra)


def _do_at_window(
    tokens: list[_Token], folded: str, now: datetime, minutes: Optional[int]
) -> Optional[tuple[datetime, datetime]]:
    """
    "Do it AT this time" (v11, ADR-008): returns (requested_start, deadline) for a time phrase with no
    deadline word. A clock time ("từ 8 giờ", "lúc 19h", "8h sáng") fixes the start: with a known
    duration the window is exactly [start, start + duration] (pinned, like "từ 8h đến 10h"),
    otherwise [start, 23:00]. A part of the day ("tối mai") or a day ("vào thứ 4", "cuối tuần")
    gives a soft window; the solver places the work anywhere inside it. Windows never start in the past.
    """
    clocks = [t for t in tokens if t.kind == "clock"]
    days = [t for t in tokens if t.kind in ("date", "rel", "weekday")]
    if not (clocks or days):
        return None

    periods = [t.value for t in tokens if t.kind == "period"] + [t.period for t in tokens if t.kind == "rel" and t.period]
    period = periods[0] if periods else None

    def at(day: date, hm: tuple[int, int]) -> datetime:
        return datetime(day.year, day.month, day.day, hm[0], hm[1])

    weekend = bool(_CUOI_TUAN_RE.search(folded)) and not clocks and not any(t.kind == "weekday" for t in days)

    # The day: resolved like a deadline but without the clock, so "thứ 4" said on Wednesday evening
    # still means today only while the window is open.
    day_tokens = [t for t in tokens if t.kind != "clock"]
    if days:
        probe = _resolve_deadline(day_tokens, folded, now)
        if probe is None:
            return None
        day = probe.date()
    else:
        day = now.date()

    if clocks:
        hour, minute = clocks[0].value
        hour = _apply_period(hour, period)
        start = at(day, (hour % 24, minute))
        if not days and start <= now:          # "lúc 8h" said at 15:00 -> tomorrow 08:00
            start += timedelta(days=1)
        if minutes and minutes > 0:
            return start, start + timedelta(minutes=minutes)
        end = at(start.date(), DO_AT_DAY_WINDOW[1])
        return (start, end) if end > start else (start, start + timedelta(hours=1))

    if weekend:
        saturday = now.date() + timedelta(days=(5 - now.weekday()) % 7) if now.weekday() != 6 else now.date()
        sunday = saturday + timedelta(days=1) if saturday.weekday() == 5 else saturday
        start, end = at(saturday, DO_AT_DAY_WINDOW[0]), at(sunday, DO_AT_DAY_WINDOW[1])
    elif period in DO_AT_PERIOD_WINDOW:
        lo, hi = DO_AT_PERIOD_WINDOW[period]
        start, end = at(day, lo), at(day, hi)
    else:
        start, end = at(day, DO_AT_DAY_WINDOW[0]), at(day, DO_AT_DAY_WINDOW[1])

    if start < now:
        start = _ceil_15(now)                   # "tối nay" said at 19:10 -> from 19:15
    if start >= end:
        return None                             # the window is already over: keep the deadline reading
    return start, end


def _window_from_tokens(tokens: list[_Token], folded: str, now: datetime) -> Optional[tuple[datetime, datetime]]:
    """An explicit window needs two clock times, the second introduced by "đến"/"tới" ("từ 8h đến 10h")."""
    clocks = [t for t in tokens if t.kind == "clock"]
    ends = [c for c in clocks if _WINDOW_END_PREP_RE.search(folded[max(0, c.start - 15):c.start])]
    if len(clocks) < 2 or not ends:
        return None
    end_clock = ends[0]
    starts = [c for c in clocks if c.start < end_clock.start]
    if not starts:
        return None
    end = _resolve_deadline(tokens, folded, now)
    start = _resolve_deadline([t for t in tokens if t is not end_clock and (t.kind != "clock" or t is starts[-1])], folded, now)
    if start is None or end is None:
        return None
    start = start.replace(year=end.year, month=end.month, day=end.day)   # same day as the window's end
    return (start, end) if start < end else None


def parse_time_window(text: str, reference_now: datetime) -> Optional[tuple[datetime, datetime]]:
    """
    Explicit time window in a request: "Chiều thứ Ba từ 14h00 đến 17h00" -> (Tue 14:00, Tue 17:00).
    Used for "I am busy then" (RESCHEDULE_TASK) and "do it exactly then" (pinned task, TC24).
    Returns None unless both ends are stated.
    """
    folded = fold(unicodedata.normalize("NFC", text or ""))
    tokens = _find_time_tokens(folded, 0, len(folded), reference_now)
    return _window_from_tokens(tokens, folded, reference_now)


_ACCEPT_SUGGESTION_RE = re.compile(r"\b(?:theo goi y|dong y|duoc|ok|oke|okay|chuan|dung roi|yes)\b")


def parse_clarification_answer(text: str, reference_now: datetime) -> dict:
    """
    Reads a short answer to a clarification question (UC06), in Vietnamese or English, e.g.
    "Trước tối thứ Sáu, 3 tiếng", "ok theo gợi ý, hạn thứ Năm", "midnight today", "tonight at 8pm, 90m".
    Returns {"minutes", "deadline", "accepts_suggestion"}.
    """
    folded = fold(unicodedata.normalize("NFC", text or ""))
    durations = _find_durations(folded)
    minutes = durations[0].value if durations else None
    if minutes is None:
        m_min = re.search(r"(\d+(?:\.\d+)?)\s*(?:minutes?|mins?|m\b)", folded)
        m_hr = re.search(r"(\d+(?:\.\d+)?)\s*(?:hours?|hrs?|h\b)", folded)
        if m_min:
            minutes = int(round(float(m_min.group(1))))
        elif m_hr:
            minutes = int(round(float(m_hr.group(1)) * 60))

    tokens = _find_time_tokens(folded, 0, len(folded), reference_now)
    deadline = _resolve_deadline(tokens, folded, reference_now)

    # Support English / midnight clarification replies ("midnight today", "12am", "tonight at 8pm", "tomorrow 5pm")
    if deadline is None:
        if any(k in folded for k in ("midnight", "nua dem", "12am", "12:00 am", "24h", "23:59")):
            day_offset = 1 if ("tomorrow" in folded or "mai" in folded) else 0
            target_d = reference_now.date() + timedelta(days=day_offset)
            deadline = datetime(target_d.year, target_d.month, target_d.day, 23, 59)
        else:
            en_hour, en_min = 21, 0
            if "tonight" in folded:
                en_hour, en_min = 23, 0
            elif "morning" in folded:
                en_hour, en_min = 12, 0
            elif "afternoon" in folded:
                en_hour, en_min = 17, 0
            elif "evening" in folded or "night" in folded:
                en_hour, en_min = 21, 0

            m_clk = re.search(r"\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b", folded)
            if m_clk is None:
                m_clk = re.search(r"\b(\d{1,2}):(\d{2})()\b", folded)
            if m_clk is None:
                m_clk = re.search(r"\b(?:at|by|before)\s+(\d{1,2})()()\b", folded)
            has_en_clock = m_clk is not None
            if m_clk:
                hr = int(m_clk.group(1))
                mn = int(m_clk.group(2)) if m_clk.group(2) else 0
                mer = m_clk.group(3)
                if mer == "pm" and hr < 12:
                    hr += 12
                elif mer == "am" and hr == 12:
                    hr = 23
                    mn = 59
                if 0 <= hr <= 23 and 0 <= mn <= 59:
                    en_hour, en_min = hr, mn

            en_weekdays = [
                ("monday", 0), ("tuesday", 1), ("wednesday", 2), ("thursday", 3),
                ("friday", 4), ("saturday", 5), ("sunday", 6),
                ("mon", 0), ("tue", 1), ("tues", 1), ("wed", 2),
                ("thu", 3), ("thur", 3), ("thurs", 3), ("fri", 4), ("sat", 5), ("sun", 6),
            ]
            if "tomorrow" in folded:
                d = reference_now.date() + timedelta(days=1)
                deadline = datetime(d.year, d.month, d.day, en_hour, en_min)
            elif "today" in folded or "tonight" in folded:
                d = reference_now.date()
                deadline = datetime(d.year, d.month, d.day, en_hour, en_min)
            elif "weekend" in folded:
                days_to_sun = (6 - reference_now.weekday()) % 7 or 7
                d = reference_now.date() + timedelta(days=days_to_sun)
                deadline = datetime(d.year, d.month, d.day, en_hour, en_min)
            else:
                for w_name, w_idx in en_weekdays:
                    if re.search(rf"\b{w_name}\b", folded):
                        if "next week" in folded:
                            days_ahead = (7 - reference_now.weekday()) + w_idx
                        else:
                            days_ahead = (w_idx - reference_now.weekday()) % 7
                            if re.search(rf"\bnext\s+{w_name}\b", folded) and days_ahead == 0:
                                days_ahead = 7
                            elif days_ahead == 0:
                                cand = datetime(reference_now.year, reference_now.month, reference_now.day, en_hour, en_min)
                                if cand <= reference_now:
                                    days_ahead = 7
                        d = reference_now.date() + timedelta(days=days_ahead)
                        deadline = datetime(d.year, d.month, d.day, en_hour, en_min)
                        break
                if deadline is None and has_en_clock:
                    cand = datetime(reference_now.year, reference_now.month, reference_now.day, en_hour, en_min)
                    deadline = cand if cand > reference_now else cand + timedelta(days=1)

    return {
        "minutes": minutes,
        "deadline": deadline,
        "accepts_suggestion": bool(_ACCEPT_SUGGESTION_RE.search(folded)),
    }


# =====================================================================
# PRIORITY, SPLITTABILITY, DEPENDENCIES
# =====================================================================

_PRIORITY_RE = re.compile(
    r"\b(" + "|".join(re.escape(p) for p in sorted(PRIORITY_PHRASES, key=len, reverse=True)) + r")\b"
)
_EXAM_RE = re.compile(r"\b(?:" + "|".join(re.escape(p) for p in EXAM_PHRASES) + r")\b")
_SPLIT_FALSE_RE = re.compile(r"\b(?:" + "|".join(re.escape(p) for p in SPLITTABLE_FALSE_PHRASES) + r")\b")
_CONTINUOUS_VERB_RE = re.compile(r"\b(?:cay|ngoi|lam|hoc)\s+(lien)\b")
# "học vật lý liền 3 tiếng": "liền" right before the duration also means continuous (v11 fix).
_LIEN_BEFORE_DURATION_RE = re.compile(r"\b(lien)(?=\s+\d)")
_CONTINUOUS_EVENT_TITLE_RE = re.compile(
    r"\b(?:" + "|".join(re.escape(p) for p in sorted(CONTINUOUS_EVENT_TITLE_PHRASES, key=len, reverse=True)) + r")\b"
)
_STUDY_PREP_OVERRIDE_RE = re.compile(
    # Study verbs win over event words: "ôn bài kiểm tra", "đọc tài liệu meeting", "học với bác sĩ" stay splittable.
    r"\b(?:on|hoc|doc|xem\s+lai|soan|viet|chuan\s+bi|tim\s+hieu"
    r"|prepare|study|studying|review|read|reading|revise|write|writing)\b"
)


_PERSONAL_COMMITMENT_TITLE_RE = re.compile(
    r"\b(?:" + "|".join(re.escape(p) for p in sorted(PERSONAL_COMMITMENT_PHRASES, key=len, reverse=True)) + r")\b"
)


def is_continuous_single_session_title(title: str) -> bool:
    """
    Returns True if `title` represents a continuous single-session event (mock exam, meeting,
    movie, dentist/doctor appointment, workout/gym, beach/outing) rather than divisible study prep.
    """
    f = fold(title or "")
    if not f:
        return False
    if _STUDY_PREP_OVERRIDE_RE.search(f):
        return False
    return bool(_CONTINUOUS_EVENT_TITLE_RE.search(f) or _PERSONAL_COMMITMENT_TITLE_RE.search(f))


def is_personal_commitment_title(title: str) -> bool:
    """
    Returns True if `title` represents a personal/lifestyle commitment (gym, swim, workout, run,
    dinner, lunch, movie, hang out, dentist, shopping) rather than an academic task.
    """
    f = fold(title or "")
    if not f:
        return False
    if _STUDY_PREP_OVERRIDE_RE.search(f):
        return False
    # Exclude academic lab/exam/homework keywords
    if re.search(r"\b(?:lab|homework|assignment|exam|midterm|final|quiz|essay|report|thesis|slide|lecture|calculus|algebra|physics|oop|dsa|python|java|c\+\+|bai tap|do an|luan van|bao cao|on thi|giua ky|cuoi ky|thuc hanh|ly thuyet)\b", f):
        return False
    return bool(_PERSONAL_COMMITMENT_TITLE_RE.search(f))

_DEP_PREFIX_RE = re.compile(
    r"[\s,;:-]*sau khi\s+(?:da\s+)?(?:co|xong|lam xong|hoan thanh|hoan tat)\s+(?:ca\s+)?(?P<refs>.+?)"
    r"\s+(?:thi|moi)\s+(?:lam\s+|toi\s+|den\s+)?"
)
_DEP_SUFFIX_RE = re.compile(
    r"-?\s*(?:phai|can|chi)?\s*lam\s+sau\s+(?:khi\s+(?:da\s+)?(?:co|xong|lam xong|hoan thanh)\s+)?"
    r"(?P<ref>[^(),;]+?)(?=\s*(?:\)|,|;|$))"
)
_LABEL_RE = re.compile(r"\(\s*(t\d{1,2})\s*\)")
_LABEL_DEF_RE = re.compile(r"\bviec\s+([a-z0-9])\s*\(([^()]*)\)")
_LABEL_RELATION_RE = re.compile(
    r"\b(viec\s+[a-z0-9]|t\d{1,2})\s+(?:phai\s+|can\s+)?lam\s+sau\s+(?:khi\s+(?:co|xong)\s+)?(viec\s+[a-z0-9]|t\d{1,2})\b"
)
_REF_SPLIT_RE = re.compile(r"\s*(?:,|\bva\b)\s*")

_STRONG_SEP_RE = re.compile(r"[;\n]+|(?<![\w(])\(?\d{1,2}\)\s+")
# "và", ",", "rồi", "sau đó" separate tasks only when both sides carry a duration (see _weak_split).
# "rồi" states an order but no dependency is created from it (FM02: never invent constraints).
_WEAK_SEP_RE = re.compile(r",?\s+\b(?:va|roi|sau do|tiep theo)\b\s+|\s*,\s*")


def _normalise_ref(ref: str) -> str:
    ref = ref.strip(" .,;:()-")
    m = re.fullmatch(r"viec\s+([a-z0-9])", ref)
    return m.group(1) if m else ref


# =====================================================================
# SEGMENT PARSING
# =====================================================================

@dataclass
class _Segment:
    start: int
    end: int
    dep_refs: list[str] = field(default_factory=list)
    label: Optional[str] = None
    title_start: Optional[int] = None   # label-definition mode: title comes from a sub-span
    title_end: Optional[int] = None


@dataclass
class _ParsedSegment:
    title: str
    minutes: Optional[int]
    deadline: Optional[datetime]
    requested_start: Optional[datetime]  # "từ 8h đến 10h": the user fixed the time (TC24)
    importance: Optional[int]           # None = no explicit priority phrase
    is_splittable: bool
    label: Optional[str]
    dep_refs: list[str]


@dataclass
class ParsedRequest:
    intent: str
    tasks: list[TaskItem]


# Punctuation that may sit around a filler word. "+" and "#" are NOT included ("C++", "C#").
_FILLER_EDGE = r"[\s,.;:!?\-–()]*"


def _strip_fillers(text: str) -> str:
    """Removes leading / trailing filler words (compared on the folded form, cut on the original)."""
    changed = True
    while changed and text:
        changed = False
        folded = fold(text)
        for word in LEADING_FILLERS:
            m = re.match(_FILLER_EDGE + re.escape(word) + r"\b" + _FILLER_EDGE, folded)
            if m and m.end() > 0:
                text, changed = text[m.end():], True
                break
        if changed:
            continue
        folded = fold(text)
        for word in TRAILING_FILLERS:
            m = re.search(_FILLER_EDGE + r"\b" + re.escape(word) + _FILLER_EDGE + "$", folded)
            if m and m.start() < len(folded):
                text, changed = text[:m.start()], True
                break
    return text.strip(" \t,.;:!?-–()")


def _build_title(src: str, start: int, end: int, masked: list[tuple[int, int]]) -> str:
    chars = list(src[start:end])
    for m_start, m_end in masked:
        for i in range(max(m_start, start), min(m_end, end)):
            chars[i - start] = " "
    text = "".join(chars)
    for _ in range(3):  # empty or punctuation-only brackets left behind by masking
        text = re.sub(r"\(\s*[-–,;:]*\s*\)", " ", text)
    clauses = re.split(r"[,;!?]|\.(?=\s|$)", text)
    kept = [c for c in (_strip_fillers(re.sub(r"\s{2,}", " ", cl).strip()) for cl in clauses) if c]
    title = ", ".join(kept)
    title = re.sub(r"\s{2,}", " ", title).strip(" ,.-–:")
    return title[:1].upper() + title[1:] if title else ""


def _parse_segment(src: str, folded: str, seg: _Segment, now: datetime) -> _ParsedSegment:
    s, e = seg.start, seg.end
    masked: list[tuple[int, int]] = []

    # Dependencies written inside the segment: "(3h - phải làm sau Thiết kế CSDL)".
    dep_refs = list(seg.dep_refs)
    for m in _DEP_SUFFIX_RE.finditer(folded[:e], s):
        dep_refs.append(_normalise_ref(m.group("ref")))
        masked.append((m.start(), m.end()))

    label = seg.label
    for m in _LABEL_RE.finditer(folded[:e], s):
        label = label or m.group(1)
        masked.append((m.start(), m.end()))

    # Duration (first one in the segment) + the verb in front of it ("mất", "trong", "khoảng").
    durations = _find_durations(folded, s, e)
    minutes = durations[0].value if durations else None
    for d in durations[:1]:
        glue = _DURATION_VERB_BEFORE_RE.search(folded[s:d.start])
        masked.append((s + glue.start() if glue else d.start, d.end))

    # Deadline phrase ("trước 23h00 tối thứ Năm tuần này").
    time_tokens = _find_time_tokens(folded, s, e, now)
    deadline = _resolve_deadline(time_tokens, folded, now)
    window = _window_from_tokens(time_tokens, folded, now)
    requested_start = window[0] if window else None
    if window and minutes is None:
        minutes = int((window[1] - window[0]).total_seconds() // 60)   # "từ 8h đến 10h" = 120 min
    if window:
        deadline = window[1]
    elif time_tokens and not _DEADLINE_WORD_RE.search(folded[s:e]):
        do_at = _do_at_window(time_tokens, folded[:e], now, minutes)    # "vào thứ 4 từ 8 giờ", "tối mai"
        if do_at:
            requested_start, deadline = do_at
    # "làm bài VÀO thứ 4 TRƯỚC 23h": the day is when to work, "trước" only bounds the clock -> window
    # Wednesday 08:00-23:00. "TRƯỚC 23h thứ 4" (deadline word before the day) stays a deadline.
    if requested_start is None and deadline is not None:
        seg_f = folded[s:e]
        on_day = _ON_DAY_VI_RE.search(seg_f)
        by_clock = _BY_CLOCK_VI_RE.search(seg_f)
        if on_day and by_clock and by_clock.start() > on_day.end() - 1:
            day_start = max(deadline.replace(hour=8, minute=0, second=0, microsecond=0), _ceil_15(now))
            if deadline > day_start + timedelta(minutes=minutes or 0):
                requested_start = day_start
    for t in time_tokens:
        glue = _TIME_GLUE_BEFORE_RE.search(folded[s:t.start])
        masked.append((s + glue.start() if glue else t.start, t.end))

    # Priority phrase and "do it in one go" phrases.
    importance = None
    pm = _PRIORITY_RE.search(folded[:e], s)
    if pm:
        importance = PRIORITY_PHRASES[pm.group(1)]
        masked.append((pm.start(), pm.end()))
    split_m = _SPLIT_FALSE_RE.search(folded[:e], s)
    cont_m = _CONTINUOUS_VERB_RE.search(folded[:e], s) or _LIEN_BEFORE_DURATION_RE.search(folded[:e], s)
    is_splittable = not (split_m or cont_m)
    if split_m:
        masked.append((split_m.start(), split_m.end()))
    if cont_m:
        masked.append((cont_m.start(1), cont_m.end(1)))
    if minutes is not None and 0 < minutes <= UNSPLITTABLE_MAX_MINUTES:
        is_splittable = False

    title_s = seg.title_start if seg.title_start is not None else s
    title_e = seg.title_end if seg.title_end is not None else e
    title = _build_title(src, title_s, title_e, masked)

    if is_splittable and is_continuous_single_session_title(title):
        is_splittable = False

    # A personal appointment at a clock time ("khám răng lúc 3 giờ chiều mai") is pinned to that hour
    # (1 h by default) instead of the study window [start, 23:00]; same rule as the English parser.
    if (
        requested_start is not None
        and minutes is None
        and any(t.kind == "clock" for t in time_tokens)
        and not _DEADLINE_WORD_RE.search(folded[s:e])
        and is_personal_commitment_title(title)
    ):
        deadline = requested_start + timedelta(minutes=60)

    if importance is None and _EXAM_RE.search(folded[s:e]):
        importance_inferred: Optional[int] = 4
    else:
        importance_inferred = None

    return _ParsedSegment(
        title=title,
        minutes=minutes,
        deadline=deadline,
        requested_start=requested_start,
        importance=importance if importance is not None else importance_inferred,
        is_splittable=is_splittable,
        label=label,
        dep_refs=[r for r in dep_refs if r],
    )


def _split(folded: str, start: int, end: int, sep: re.Pattern) -> list[tuple[int, int]]:
    parts: list[tuple[int, int]] = []
    cursor = start
    for m in sep.finditer(folded[:end], start):
        if m.start() > cursor:
            parts.append((cursor, m.start()))
        cursor = m.end()
    if cursor < end:
        parts.append((cursor, end))
    return [(a, b) for a, b in parts if folded[a:b].strip(" ,.;:")]


def _weak_split(folded: str, start: int, end: int) -> list[tuple[int, int]]:
    """
    Splits on "và" / "," only between parts that each carry their own duration; a part without a
    duration is glued to its neighbour ("dọn dẹp tài liệu và ghi chú ..." stays one task).
    """
    atoms = _split(folded, start, end, _WEAK_SEP_RE)
    if len(atoms) < 2:
        return [(start, end)]
    groups: list[list[int]] = []
    for a, b in atoms:
        if _find_durations(folded, a, b):
            groups.append([a, b])
        elif groups:
            groups[-1][1] = b          # no duration: belongs to the previous task
    if not groups:
        return [(start, end)]
    groups[0][0] = start               # leading atoms without a duration belong to the first task
    groups[-1][1] = end
    return [(a, b) for a, b in groups]


def _segments(folded: str, start: int, end: int) -> list[_Segment]:
    segments: list[_Segment] = []
    for a, b in _split(folded, start, end, _STRONG_SEP_RE):
        refs: list[str] = []
        m = _DEP_PREFIX_RE.match(folded[:b], a)
        if m:
            refs = [_normalise_ref(r) for r in _REF_SPLIT_RE.split(m.group("refs")) if r.strip()]
            a = m.end()
        for x, y in _weak_split(folded, a, b):
            segments.append(_Segment(x, y, dep_refs=list(refs)))
    return segments


def _label_definition_segments(folded: str, start: int, end: int) -> list[_Segment]:
    """'Việc A (Viết báo cáo 2h)' style: each label introduces a task described in brackets."""
    segs: list[_Segment] = []
    for m in _LABEL_DEF_RE.finditer(folded[:end], start):
        if _find_durations(folded, m.start(2), m.end(2)):
            segs.append(_Segment(m.start(2), m.end(2), label=m.group(1)))
    return segs if len(segs) >= 2 else []


def _resolve_refs(parsed: list[_ParsedSegment], folded_full: str) -> list[list[int]]:
    """Maps every dependency reference (label or title words) to the index of a task."""
    labels = {p.label: i for i, p in enumerate(parsed) if p.label}
    title_tokens = [set(re.findall(r"\w+", fold(p.title))) for p in parsed]

    def resolve(ref: str, self_idx: int) -> Optional[int]:
        if ref in labels and labels[ref] != self_idx:
            return labels[ref]
        ref_tokens = set(re.findall(r"\w+", ref))
        if not ref_tokens:
            return None
        best, best_score = None, 0.0
        for i, toks in enumerate(title_tokens):
            if i == self_idx:
                continue
            score = len(ref_tokens & toks) / len(ref_tokens)
            if score > best_score:
                best, best_score = i, score
        return best if best_score >= 0.6 else None

    deps: list[list[int]] = [[] for _ in parsed]
    for i, p in enumerate(parsed):
        for ref in p.dep_refs:
            j = resolve(ref, i)
            if j is not None and j not in deps[i]:
                deps[i].append(j)

    # Sentences that relate two labels: "Việc B phải làm sau Việc A".
    without_brackets = re.sub(r"\([^()]*\)", " ", folded_full)
    for m in _LABEL_RELATION_RE.finditer(without_brackets):
        after, before = _normalise_ref(m.group(1)), _normalise_ref(m.group(2))
        i, j = labels.get(after), labels.get(before)
        if i is not None and j is not None and i != j and j not in deps[i]:
            deps[i].append(j)
    return deps


# =====================================================================
# PUBLIC ENTRY POINT
# =====================================================================

def parse_vietnamese_request(user_input: str, reference_now: datetime) -> ParsedRequest:
    """Parses a Vietnamese request (diacritics optional) into an intent and a list of TaskItem."""
    src = unicodedata.normalize("NFC", (user_input or "").strip().strip("\"'“”‘’").strip())
    folded = fold(src)
    intent = classify_intent(src)
    if not src.strip():
        return ParsedRequest(intent=intent, tasks=[])

    # "Header: item list" -> the header carries shared deadline / priority ("2 việc ưu tiên cao: ...").
    body_start, preamble = 0, None
    # A clock time ("19:00") is not a header colon (v11 fix: "làm bài vào 19:00 thứ 5" lost its title).
    header = next((m for m in re.finditer(r":", folded)
                   if not re.match(r"\d:\d{2}", folded[max(0, m.start() - 1):m.start() + 3])), None)
    colon = header.start() if header else -1
    if colon != -1 and _find_durations(folded, colon + 1):
        preamble = _Segment(0, colon)
        body_start = colon + 1

    segments = _label_definition_segments(folded, body_start, len(folded)) or _segments(
        folded, body_start, len(folded)
    )
    parsed = [_parse_segment(src, folded, seg, reference_now) for seg in segments]
    parsed = [p for p in parsed if p.title or p.minutes is not None]

    shared_deadline, shared_importance = None, None
    if preamble is not None:
        head = _parse_segment(src, folded, preamble, reference_now)
        shared_deadline, shared_importance = head.deadline, head.importance
    if shared_deadline is None:
        distinct = {p.deadline for p in parsed if p.deadline is not None}
        if len(distinct) == 1 and len(parsed) > 1:
            shared_deadline = distinct.pop()

    deps = _resolve_refs(parsed, folded)
    task_ids = [f"TSK_{i:02d}" for i in range(1, len(parsed) + 1)]
    tasks: list[TaskItem] = []
    for i, p in enumerate(parsed):
        importance = p.importance if p.importance is not None else shared_importance
        task_title = p.title or f"Công việc {i + 1}"
        entry_type = "personal_commitment" if is_personal_commitment_title(task_title) else "academic_task"
        tasks.append(
            TaskItem(
                task_id=task_ids[i],
                title=task_title,
                deadline=p.deadline or shared_deadline,
                estimated_minutes=p.minutes,
                importance=importance if importance is not None else DEFAULT_IMPORTANCE,
                entry_type=entry_type,
                # Only an exact slot ("từ 13:00 … 5 tiếng" = 13:00-18:00) is kept in one piece. A soft window
                # ("5 tiếng vào chủ nhật") is still split into study sessions inside it (v11 fix).
                is_splittable=(entry_type != "personal_commitment") and p.is_splittable and not (
                    p.requested_start is not None and p.deadline is not None and p.minutes
                    and p.deadline == p.requested_start + timedelta(minutes=p.minutes)
                ),
                requested_start=p.requested_start,
                dependencies=[task_ids[j] for j in deps[i]],
                duration_provenance="user_explicit" if p.minutes is not None else None,
            )
        )
    return ParsedRequest(intent=intent, tasks=tasks)

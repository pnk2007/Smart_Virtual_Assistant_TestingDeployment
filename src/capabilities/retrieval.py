"""
Module: src/capabilities/retrieval.py  (R3 - Data / Retrieval capability)

Two retrieval functions used by src/orchestration/router.py:

1. load_fixed_calendar()      Loads the student's fixed commitments (F) from data/sample_calendar.json.
                              Weekly recurring slots are expanded into concrete dated FixedSlots for the
                              requested window, so the calendar works for ANY week, not one hard-coded date.

2. retrieve_task_duration()   Estimates a missing task duration from data/task_templates.json using
                              transparent keyword-PHRASE matching (UC03). Works for Vietnamese and English,
                              with or without diacritics ("ôn thi giữa kỳ" == "on thi giua ky").

Matching rule (documented in docs/architecture/schemas.md, Section 3):
    matched_count(M) = number of keyword phrases of template M whose words appear consecutively in the title
    match_score(M)   = matched_count(M) / len(keywords(M))
    best template    = highest matched_count, ties broken by highest match_score, then file order
    HIT              if matched_count >= 2, or (matched_count >= 1 and match_score >= 0.5)
    MISS (FM06)      otherwise -> None, so the router asks the user instead of guessing.
"""

from __future__ import annotations

import json
import re
import unicodedata
from datetime import date, datetime, time, timedelta
from pathlib import Path
from typing import Optional

from src.schemas import FixedSlot, TemplateMatch

# Matching thresholds (FM06). A single generic keyword such as "bài tập" is never enough on its own
# for templates with many keywords; it needs a second phrase or a high ratio.
MIN_MATCHED_PHRASES: int = 2
MIN_MATCH_SCORE: float = 0.5

# Tokens: letters/digits, optionally joined by "/" or "." (tcp/ip, v1.2), optionally ending in "+" or "#" (c++, c#).
_TOKEN_RE = re.compile(r"[a-z0-9]+(?:[/.][a-z0-9]+)*[+#]*")


# =====================================================================
# Text normalisation
# =====================================================================

def normalize_text(text: str) -> str:
    """
    Lower-cases and removes Vietnamese diacritics so that input typed without accents still matches.
    Examples: "Ôn thi Giữa Kỳ" -> "on thi giua ky";  "Đọc slide" -> "doc slide".
    """
    decomposed = unicodedata.normalize("NFD", (text or "").lower())
    without_marks = "".join(ch for ch in decomposed if unicodedata.category(ch) != "Mn")
    return without_marks.replace("đ", "d")


def tokenize(text: str) -> list[str]:
    """Normalised word tokens, in order (order matters for phrase matching)."""
    return _TOKEN_RE.findall(normalize_text(text))


def _contains_phrase(title_tokens: list[str], phrase_tokens: list[str]) -> bool:
    """True if phrase_tokens appear as a consecutive run inside title_tokens (whole words only)."""
    n = len(phrase_tokens)
    if n == 0 or n > len(title_tokens):
        return False
    return any(title_tokens[i:i + n] == phrase_tokens for i in range(len(title_tokens) - n + 1))


# =====================================================================
# Calendar helpers
# =====================================================================

def _day_of_week(d: date) -> int:
    """Project convention: 2 = Monday ... 8 = Sunday (Python's isoweekday is 1 = Monday ... 7 = Sunday)."""
    return d.isoweekday() + 1


def _parse_clock(value: str) -> time:
    """Accepts "HH:MM" or "HH:MM:SS"."""
    return time.fromisoformat(value)


class RetrievalEngine:
    """Handles R3 structured calendar loading and task-duration template lookup."""

    def __init__(
        self,
        calendar_path: str = "data/sample_calendar.json",
        templates_path: str = "data/task_templates.json",
        min_matched_phrases: int = MIN_MATCHED_PHRASES,
        min_match_score: float = MIN_MATCH_SCORE,
    ) -> None:
        self.calendar_path = Path(calendar_path)
        self.templates_path = Path(templates_path)
        self.min_matched_phrases = min_matched_phrases
        self.min_match_score = min_match_score

    # -----------------------------------------------------------------
    # 1. Fixed calendar
    # -----------------------------------------------------------------

    def load_fixed_calendar(
        self,
        window_start: Optional[datetime] = None,
        window_end: Optional[datetime] = None,
    ) -> list[FixedSlot]:
        """
        Returns the fixed commitments that overlap [window_start, window_end), sorted by start time.

        * `recurring_slots` are expanded for every day of the window (one extra day before the window
          is included so that an overnight slot such as sleep 23:00-07:00 still blocks the early morning).
        * `fixed_slots` (one-off dated events) are kept as before.
        * If no window is given, the reference week from the file's metadata is used (deterministic).
        """
        if not self.calendar_path.exists():
            raise FileNotFoundError(f"Calendar file not found at: {self.calendar_path}")

        with self.calendar_path.open("r", encoding="utf-8") as file:
            raw_data = json.load(file)

        if window_start is None or window_end is None:
            week_start = datetime.fromisoformat(raw_data.get("metadata", {}).get("reference_week_start", "2026-10-26"))
            window_start = window_start or week_start
            window_end = window_end or window_start + timedelta(days=7)

        slots: list[FixedSlot] = [FixedSlot.model_validate(item) for item in raw_data.get("fixed_slots", [])]
        slots.extend(self._expand_recurring(raw_data.get("recurring_slots", []), window_start, window_end))

        slots = [s for s in slots if s.end_time > window_start and s.start_time < window_end]
        slots.sort(key=lambda s: (s.start_time, s.end_time))
        return slots

    @staticmethod
    def _expand_recurring(recurring: list[dict], window_start: datetime, window_end: datetime) -> list[FixedSlot]:
        expanded: list[FixedSlot] = []
        current = window_start.date() - timedelta(days=1)
        while current <= window_end.date():
            dow = _day_of_week(current)
            for item in recurring:
                if dow not in item.get("days_of_week", []):
                    continue
                start = datetime.combine(current, _parse_clock(item["start_time"]))
                end = datetime.combine(current, _parse_clock(item["end_time"]))
                if end <= start:  # crosses midnight, e.g. sleep 23:00 -> 07:00
                    end += timedelta(days=1)
                expanded.append(
                    FixedSlot(
                        event_id=item["event_id"],
                        title=item["title"],
                        category=item["category"],
                        start_time=start,
                        end_time=end,
                        is_locked=True,
                        source_provenance=item.get("source_provenance", "recurring_timetable"),
                        location=item.get("location"),
                        day_of_week=dow,
                    )
                )
            current += timedelta(days=1)
        return expanded

    # -----------------------------------------------------------------
    # 2. Template retrieval (UC03 / FM06)
    # -----------------------------------------------------------------

    def load_templates(self) -> list[dict]:
        if not self.templates_path.exists():
            raise FileNotFoundError(f"Templates file not found at: {self.templates_path}")
        with self.templates_path.open("r", encoding="utf-8") as file:
            return json.load(file).get("templates", [])

    def retrieve_task_duration(self, task_title: str) -> Optional[TemplateMatch]:
        """
        Returns the best-matching template (with provenance) for a task title, or None on a miss.
        A miss is a correct outcome: the router then asks the user for the duration (FM06).
        """
        if not task_title or not task_title.strip():
            return None

        templates = self.load_templates()
        title_tokens = tokenize(task_title)
        if not title_tokens:
            return None

        best: Optional[tuple[int, float, int, dict, list[str]]] = None
        for order, tpl in enumerate(templates):
            keywords = tpl.get("keywords", [])
            if not keywords:
                continue
            matched = [kw for kw in keywords if _contains_phrase(title_tokens, tokenize(kw))]
            count = len(matched)
            score = count / len(keywords)
            candidate = (count, score, -order, tpl, matched)
            if best is None or candidate[:3] > best[:3]:
                best = candidate

        if best is None:
            return None
        count, score, _, tpl, matched = best
        is_hit = count >= self.min_matched_phrases or (count >= 1 and score >= self.min_match_score)
        if not is_hit:
            return None

        return TemplateMatch(
            template_id=tpl["template_id"],
            matched_title=tpl["matched_title"],
            category=tpl["category"],
            estimated_minutes=tpl["estimated_minutes"],
            default_importance=tpl.get("default_importance", 3),
            confidence_score=round(score, 3),
            source_provenance=tpl["source_provenance"],
            sample_size=tpl.get("sample_size"),
            last_updated=tpl["last_updated"],
            session_split=tpl.get("session_split"),
            matched_keywords=matched,
        )

    @staticmethod
    def estimate_heuristic_duration(task_title: str) -> Optional[int]:
        """
        Smart Heuristic Fallback (V3 Issue 2):
        Estimates a sensible default duration (in minutes) from lightweight bilingual keyword
        heuristics when a concrete everyday/academic task with a deadline misses exact R3 templates:
          - 45 mins: errands / grocery / shopping / đi chợ / siêu thị
          - 90 mins: coding / lab / report / presentation / thuyết trình / báo cáo / đồ án
          - 60 mins: standard study / review / reading / meeting / workout / gym
        Returns None for unknown/custom tasks (e.g., club videos, buying birthday gifts) so FM06
        clarification behavior remains intact where required.
        """
        norm = normalize_text(task_title)
        if not norm:
            return None
        tokens = set(tokenize(task_title))

        # Media recording / custom gift purchases have unbounded durations -> keep FM06 clarification
        if "quay video" in norm or "record" in tokens or "tiktok" in tokens or "birthday" in tokens:
            return None

        errand_phrases = ("di cho", "sieu thi", "mua do", "mua sam", "grocery", "shopping", "errand", "errands", "laundry", "giat do")
        if any(p in norm for p in errand_phrases) or tokens & {"grocery", "shopping", "errand", "errands", "laundry"}:
            return 45

        heavy_phrases = ("thuyet trinh", "bao cao", "do an", "thuc hanh", "lap trinh", "bai tap")
        heavy_tokens = {
            "presentation", "slide", "slides", "deck", "coding", "lab", "report",
            "assignment", "homework", "dsa", "ctdl", "oop", "c++", "python", "debug", "debugging",
        }
        if any(p in norm for p in heavy_phrases) or (tokens & heavy_tokens):
            return 90

        study_phrases = ("on tap", "on thi", "doc sach", "doc tai lieu", "tap gym", "tap the duc", "hop nhom")
        study_tokens = {
            "study", "review", "read", "reading", "book", "books", "notes", "chapter",
            "lecture", "workout", "gym", "exercise", "meeting", "prepare",
        }
        if any(p in norm for p in study_phrases) or (tokens & study_tokens):
            return 60

        return None


if __name__ == "__main__":
    engine = RetrievalEngine()
    week = datetime(2026, 10, 26)
    print("=== 1. Fixed calendar for the reference week (Mon 2026-10-26) ===")
    for slot in engine.load_fixed_calendar(week, week + timedelta(days=7)):
        if slot.category in ("lecture", "lab", "meeting"):
            print(f"[{slot.event_id}] {slot.start_time:%a %d/%m %H:%M}-{slot.end_time:%H:%M} {slot.title}")

    print("\n=== 2. Template retrieval ===")
    for q in [
        "Ôn thi giữa kỳ môn Cấu trúc dữ liệu và Giải thuật",
        "on thi giua ky mon cau truc du lieu",
        "Đọc slide mạng máy tính bài TCP/IP",
        "Làm bài tập nhóm môn Kinh tế vi mô",
        "Quay video TikTok giới thiệu câu lạc bộ",
        "Schedule my Weekly Physics Lab Report",
        "Buy birthday cake for friend",
    ]:
        m = engine.retrieve_task_duration(q)
        if m:
            print(f"'{q}'\n  -> HIT {m.template_id} ({m.estimated_minutes} min) keywords={m.matched_keywords} "
                  f"score={m.confidence_score} | {m.source_provenance}")
        else:
            print(f"'{q}'\n  -> MISS (route to clarification)")

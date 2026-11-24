import json
import re
from datetime import datetime
from difflib import SequenceMatcher
from pathlib import Path
from typing import Optional

from src.schemas import FixedSlot, TemplateMatch


class RetrievalEngine:
    """Handles R3 structured calendar loading and historical task template lookup."""

    def __init__(
        self,
        calendar_path: str = "data/sample_calendar.json",
        templates_path: str = "data/task_templates.json",
        confidence_threshold: float = 0.60,
    ) -> None:
        self.calendar_path = Path(calendar_path)
        self.templates_path = Path(templates_path)
        self.confidence_threshold = confidence_threshold

    # English + Vietnamese filler words that carry no task-type signal (E_RET_MATCH).
    STOP_WORDS: frozenset[str] = frozenset({
        "the", "my", "for", "and", "to", "in", "of", "a", "an", "finish", "do", "schedule",
        "complete", "prepare", "write", "make", "work", "on", "by", "from",
        "mình", "cho", "xếp", "lịch", "giúp", "nhé", "nha", "cần", "phải", "trước", "tối",
        "sáng", "chiều", "này", "tuần", "hôm", "nay", "mai", "làm", "bài", "môn",
    })

    @classmethod
    def _tokenize(cls, text: str) -> set[str]:
        """Normalizes text into lowercase tokens (Unicode-aware so Vietnamese words survive)."""
        cleaned = re.sub(r"[^\w\+\s]", " ", text.lower()).replace("_", " ")
        return {tok for tok in cleaned.split() if len(tok) > 1 and tok not in cls.STOP_WORDS}

    def load_fixed_calendar(
        self,
        window_start: Optional[datetime] = None,
        window_end: Optional[datetime] = None,
    ) -> list[FixedSlot]:
        """Loads and chronologically sorts fixed calendar constraints from JSON."""
        if not self.calendar_path.exists():
            raise FileNotFoundError(f"Calendar file not found at: {self.calendar_path}")

        with self.calendar_path.open("r", encoding="utf-8") as file:
            raw_data = json.load(file)

        slots = [FixedSlot.model_validate(item) for item in raw_data.get("fixed_slots", [])]

        if window_start is not None:
            slots = [s for s in slots if s.end_time > window_start]
        if window_end is not None:
            slots = [s for s in slots if s.start_time < window_end]

        slots.sort(key=lambda s: s.start_time)
        return slots

    def retrieve_task_duration(self, task_title: str) -> Optional[TemplateMatch]:
        """
        Searches historical task templates to estimate duration when user omits it.
        Returns TemplateMatch with provenance metadata if score >= confidence_threshold.
        """
        if not task_title or not task_title.strip():
            return None

        if not self.templates_path.exists():
            raise FileNotFoundError(f"Templates file not found at: {self.templates_path}")

        with self.templates_path.open("r", encoding="utf-8") as file:
            raw_data = json.load(file)

        query_tokens = self._tokenize(task_title)
        if not query_tokens:
            return None

        best_match: Optional[TemplateMatch] = None
        highest_score: float = 0.0

        for tpl in raw_data.get("templates", []):
            # Multi-word keywords ("báo cáo", "software engineering") are matched token by token.
            tpl_keywords: set[str] = set()
            for kw in tpl.get("keywords", []):
                tpl_keywords |= self._tokenize(kw)
            tpl_title_tokens = self._tokenize(tpl["matched_title"])
            all_target_tokens = tpl_keywords.union(tpl_title_tokens)

            # 1. Token overlap ratio (how many query tokens hit template keywords)
            matched_tokens = query_tokens.intersection(all_target_tokens)
            token_score = len(matched_tokens) / max(len(query_tokens), 1)

            # 2. Sequence similarity ratio against the template title (or best keyword hit
            #    when matching multilingual / synonym phrases like 'ctdl', 'báo cáo', 'thuyết trình')
            seq_score = SequenceMatcher(
                None, task_title.lower(), tpl["matched_title"].lower()
            ).ratio()
            if matched_tokens:
                seq_score = max(seq_score, min(1.0, token_score * 0.85))

            # Hybrid score (weighted toward domain keyword hits)
            combined_score = round((0.65 * token_score) + (0.35 * seq_score), 3)

            if combined_score > highest_score:
                highest_score = combined_score
                best_match = TemplateMatch(
                    template_id=tpl["template_id"],
                    matched_title=tpl["matched_title"],
                    category=tpl["category"],
                    estimated_minutes=tpl["estimated_minutes"],
                    default_importance=tpl.get("default_importance", 3),
                    confidence_score=combined_score,
                    source_provenance=tpl["source_provenance"],
                    sample_size=tpl.get("sample_size", 1),
                    last_updated=tpl["last_updated"],
                )

        if best_match and best_match.confidence_score >= self.confidence_threshold:
            return best_match

        return None


if __name__ == "__main__":
    engine = RetrievalEngine()
    print("=== 1. Loaded Fixed Calendar Slots ===")
    for slot in engine.load_fixed_calendar():
        print(f"[{slot.event_id}] {slot.title}: {slot.start_time} -> {slot.end_time} ({slot.source_provenance})")

    print("\n=== 2. Template Retrieval Verification ===")
    test_queries = [
        "Schedule my Weekly Physics Lab Report",
        "Finish C++ pointer lab implementation",
        "Buy birthday cake for friend",
    ]
    for q in test_queries:
        match = engine.retrieve_task_duration(q)
        if match:
            print(
                f"Query: '{q}'\n"
                f"  -> MATCH: {match.matched_title} ({match.estimated_minutes} mins) "
                f"| Confidence: {match.confidence_score} | Provenance: {match.source_provenance}"
            )
        else:
            print(f"Query: '{q}'\n  -> NO MATCH (Confidence below threshold -> Route to Clarification)")
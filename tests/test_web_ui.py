"""
Tests for the Step 6 web UI (ADR-007 D10) that need no browser: the page and its assets are
served with the right types, every local reference resolves, the JavaScript follows the XSS rule,
the UI covers every route / error code / overload action the core can return, the colour tokens
meet WCAG AA, and the example sentences reach the routes they are labelled with.

Run:  python -m pytest tests/test_web_ui.py -v
"""

from __future__ import annotations

import re
import sys
import typing
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

REPO_ROOT = Path(__file__).resolve().parents[1]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

import src.capabilities.llm_decomposer as llm  # noqa: E402
from src.api.main import STATIC_DIR, create_app  # noqa: E402
from src.api.settings import Settings  # noqa: E402
from src.schemas import OrchestratorResponse  # noqa: E402

NOW_ISO = "2026-10-26T08:00:00"
CALENDAR = REPO_ROOT / "data" / "sample_calendar.json"
TEMPLATES = REPO_ROOT / "data" / "task_templates.json"
JS_DIR = STATIC_DIR / "js"
CORE_DIRS = [REPO_ROOT / "src" / d for d in ("capabilities", "safety", "orchestration")]


@pytest.fixture(autouse=True)
def offline(monkeypatch):
    monkeypatch.setattr(llm, "GENAI_AVAILABLE", False)
    monkeypatch.setenv("GEMINI_API_KEY", "")


@pytest.fixture
def client(tmp_path) -> TestClient:
    return TestClient(create_app(Settings(db_path=tmp_path / "s.db", calendar_path=CALENDAR, templates_path=TEMPLATES)))


def read(path: Path) -> str:
    return path.read_text(encoding="utf-8")


def all_js() -> str:
    return "\n".join(read(p) for p in sorted(JS_DIR.glob("*.js")))


def core_source() -> str:
    return "\n".join(read(p) for d in CORE_DIRS for p in d.glob("*.py"))


# ------------------------------------------------------------------------------- page + assets
def test_index_is_vietnamese_utf8_html(client):
    response = client.get("/")
    assert response.status_code == 200
    assert response.headers["content-type"] == "text/html; charset=utf-8"
    assert response.headers["cache-control"] == "no-cache"
    html = response.text
    assert '<html lang="vi">' in html and 'name="viewport"' in html
    assert 'role="log"' in html and 'aria-live="polite"' in html          # chat updates are announced
    assert "Trợ lý Lập lịch Học tập" in html


EXPECTED_TYPES = {".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".svg": "image/svg+xml"}


def test_every_local_asset_of_the_page_is_served_with_its_type(client):
    html = client.get("/").text
    refs = set(re.findall(r'(?:href|src)="(/static/[^"]+)"', html))
    assert len(refs) >= 6
    for ref in refs:
        response = client.get(ref)
        assert response.status_code == 200, ref
        assert response.headers["content-type"].startswith(EXPECTED_TYPES[Path(ref).suffix]), ref


def test_fonts_referenced_by_the_css_exist_with_their_licence(client):
    css = read(STATIC_DIR / "css" / "tokens.css")
    urls = re.findall(r'url\("\.\./fonts/([^"]+)"\)', css)
    assert sorted(urls) == ["plus-jakarta-sans-latin.woff2", "plus-jakarta-sans-vietnamese.woff2"]
    for name in urls:
        response = client.get(f"/static/fonts/{name}")
        assert response.status_code == 200 and response.content[:4] == b"wOF2"
    assert "SIL Open Font License" in read(STATIC_DIR / "fonts" / "OFL.txt")


def test_no_external_runtime_dependencies():
    """Works offline and needs no build step: no CDN, no bundler imports."""
    sources = read(STATIC_DIR / "index.html") + read(STATIC_DIR / "css" / "tokens.css") + read(STATIC_DIR / "css" / "app.css") + all_js()
    assert not re.search(r"https?://(?!www\.w3\.org/2000/svg)", sources)


def test_every_js_import_resolves_to_a_module_file():
    for path in JS_DIR.glob("*.js"):
        for target in re.findall(r'from "(\./[^"]+)"', read(path)):
            assert (JS_DIR / target).is_file(), f"{path.name} imports missing {target}"


def test_javascript_never_injects_html():
    """XSS rule: titles and messages contain user input, so text goes through textContent only."""
    js = all_js()
    for forbidden in (r"\.innerHTML\b", r"\.outerHTML\b", r"insertAdjacentHTML\s*\(", r"document\.write\s*\(",
                      r"\beval\s*\(", r"new Function\s*\("):
        assert not re.search(forbidden, js), forbidden


# ------------------------------------------------------------------- coverage of the contract
def js_object_keys(name: str) -> set[str]:
    source = read(JS_DIR / "strings.js")
    body = re.search(rf"export const {name} = \{{(.*?)\n\}};", source, re.S).group(1)
    return set(re.findall(r"^\s+([A-Za-z_]+):", body, re.M))


def test_every_route_of_the_contract_has_a_card_title():
    routes = set(typing.get_args(OrchestratorResponse.model_fields["route"].annotation))
    assert routes and routes <= js_object_keys("ROUTE_TITLES")


def test_every_status_is_handled_by_the_renderer():
    cards = read(JS_DIR / "cards.js")
    for status in ("PENDING_APPROVAL",):          # the only status that selects a card on its own
        assert f'"{status}"' in cards
    statuses = set(typing.get_args(OrchestratorResponse.model_fields["status"].annotation))
    assert statuses == {"OK", "CLARIFICATION_NEEDED", "OVERLOAD", "REJECTED", "FALLBACK", "QUERY_RESULT", "PENDING_APPROVAL"}


def test_every_parser_value_has_a_label():
    assert {"llm", "rules_offline", "rules_after_llm_failure", "llm_schema_failure", "none"} <= js_object_keys("PARSER_LABELS")


def test_every_core_error_code_has_a_vietnamese_explanation():
    codes = set(re.findall(r'"((?:ERR|WARN|SECURITY)_[A-Z_]+)"', core_source()))
    codes.discard("WARN_LLM_FALLBACK_TRIGGERED")     # a constant name, its value is the TIMEOUT code
    assert codes and codes <= js_object_keys("ERROR_LABELS"), codes - js_object_keys("ERROR_LABELS")


def test_every_overload_action_is_handled_and_a_c_are_disabled():
    actions = set(re.findall(r'"action": "([A-Z_]+)"', core_source()))
    assert actions and actions <= js_object_keys("OVERLOAD_ACTIONS")
    source = read(JS_DIR / "strings.js")
    unsupported = set(re.findall(r"^\s+([A-Z_]+): \{[^}]*unsupported: true", source, re.M))
    assert unsupported == {"MOVE_LOWER_PRIORITY", "RAISE_DAILY_CAP"}          # decision E1
    assert "Chưa hỗ trợ trong bản này" in source


def test_option_b_has_no_fallback_note_any_more():
    """The core now offers B only with a saved partial plan, so the UI needs no 'nothing fits' note."""
    assert "noPartialPlan" not in all_js()


def test_every_query_type_has_a_label():
    assert {"TASK_LIST", "FREE_SLOTS", "WORKLOAD_SUMMARY"} <= js_object_keys("QUERY_TYPE")


# ------------------------------------------------------------------------------ accessibility
def resolve_tokens() -> dict[str, str]:
    css = read(STATIC_DIR / "css" / "tokens.css")
    raw = dict(re.findall(r"(--[a-z0-9-]+):\s*([^;]+);", css))

    def value(name: str) -> str:
        v = raw[name].strip()
        ref = re.fullmatch(r"var\((--[a-z0-9-]+)\)", v)
        return value(ref.group(1)) if ref else v

    return {k: value(k) for k in raw}


def contrast(a: str, b: str) -> float:
    def lum(hex_colour: str) -> float:
        h = hex_colour.lstrip("#")
        rgb = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
        rgb = [c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4 for c in rgb]
        return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]

    hi, lo = sorted((lum(a), lum(b)), reverse=True)
    return (hi + 0.05) / (lo + 0.05)


TEXT_PAIRS = [
    ("--color-on-primary", "--color-primary"),
    ("--color-fg", "--color-bg"),
    ("--color-muted-fg", "--color-bg"),
    ("--color-muted-fg", "--color-muted"),
    ("--color-muted-fg", "--color-warning-bg"),
    ("--color-muted-fg", "--color-danger-bg"),
    ("--color-warning-fg", "--color-warning-bg"),
    ("--slot-busy-fg", "--slot-busy-stripe"),
    ("--color-danger-fg", "--color-danger-bg"),
    ("--color-success-hover", "--color-success-bg"),
    ("--slot-block-fg", "--slot-block-bg"),
    ("--slot-fixed-fg", "--slot-fixed-bg"),
    ("--color-primary", "--color-card"),
]


@pytest.mark.parametrize(("fg", "bg"), TEXT_PAIRS)
def test_text_colours_meet_wcag_aa(fg, bg):
    tokens = resolve_tokens()
    assert contrast(tokens[fg], tokens[bg]) >= 4.5, (fg, bg)


def test_white_button_text_and_control_borders_meet_wcag():
    tokens = resolve_tokens()
    for bg in ("--color-success", "--color-danger", "--color-primary"):
        assert contrast("#ffffff", tokens[bg]) >= 4.5, bg
    assert contrast(tokens["--color-border-strong"], tokens["--color-card"]) >= 3.0     # WCAG 1.4.11
    assert contrast(tokens["--color-ring"], tokens["--color-card"]) >= 3.0


def test_reduced_motion_and_touch_target_rules_exist():
    tokens, app = read(STATIC_DIR / "css" / "tokens.css"), read(STATIC_DIR / "css" / "app.css")
    assert "prefers-reduced-motion: reduce" in tokens
    assert "--touch: 44px" in tokens and ":focus-visible" in app


def test_hidden_attribute_wins_over_component_display():
    """Regression: .btn { display: inline-flex } made hidden buttons (reset, remove row) visible."""
    assert re.search(r"\[hidden\]\s*\{\s*display:\s*none\s*!important;", read(STATIC_DIR / "css" / "app.css"))


def test_icon_only_buttons_have_accessible_names():
    html = read(STATIC_DIR / "index.html")
    for button in re.findall(r"<button[^>]*btn-icon[^>]*>", html):
        assert "aria-label=" in button, button


# ---------------------------------------------------------------------------- example sentences
def example_sentences() -> list[tuple[str, str]]:
    return re.findall(r'\{ route: "([A-Z_]+)", text: "([^"]+)" \}', read(JS_DIR / "strings.js"))


def test_examples_cover_every_main_route():
    routes = {route for route, _ in example_sentences()}
    contract = set(typing.get_args(OrchestratorResponse.model_fields["route"].annotation))
    # FALLBACK_MANUAL_MODE cannot be triggered by a sentence offline (README: missing CALENDAR_PATH).
    assert routes == contract - {"FALLBACK_MANUAL_MODE"}


@pytest.mark.parametrize(("route", "text"), example_sentences())
def test_each_example_reaches_its_route_at_demo_time(tmp_path, route, text):
    client = TestClient(create_app(Settings(db_path=tmp_path / "e.db", calendar_path=CALENDAR, templates_path=TEMPLATES)))
    res = client.post("/api/chat", json={"message": text, "reference_now": NOW_ISO}).json()
    assert res["route"] == route, res["message"]


def test_missing_timetable_opens_the_manual_form(tmp_path):
    """README browser scenario for FALLBACK_MANUAL_MODE: start the server with a missing CALENDAR_PATH."""
    client = TestClient(create_app(Settings(db_path=tmp_path / "f.db", calendar_path=tmp_path / "missing.json",
                                            templates_path=TEMPLATES)))
    res = client.post("/api/chat", json={"message": "Làm lab OOP 2 tiếng trước 23h thứ Tư", "reference_now": NOW_ISO}).json()
    assert (res["route"], res["open_manual_form"], res["error_code"]) == ("FALLBACK_MANUAL_MODE", True, "ERR_DATA_SOURCE_UNAVAILABLE")
    assert res["extracted_tasks"][0]["title"]                 # the form is pre-filled

"""Offline tests for ask.py input validation (no network / no API key needed)."""

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import ask  # noqa: E402


def test_rejects_non_dict():
    out = ask.ask("nope")
    assert out["ok"] is False and out["error"] == "bad_request"


def test_qa_requires_character_and_question():
    assert ask.ask({"mode": "qa", "character": "Naruto"})["error"] == "bad_request"
    assert ask.ask({"mode": "qa", "question": "Who?"})["error"] == "bad_request"


def test_compare_requires_two_characters():
    out = ask.ask({"mode": "compare", "character": "Naruto"})
    assert out["ok"] is False and out["error"] == "bad_request"


def test_clean_truncates():
    assert ask._clean("x" * 1000, 10) == "x" * 10
    assert ask._clean(None, 10) == ""

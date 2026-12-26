"""Offline tests for identify.py helpers (no network / no API key needed)."""

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import identify  # noqa: E402


def test_extract_json_plain():
    assert identify._extract_json('{"character": "Naruto"}') == {"character": "Naruto"}


def test_extract_json_fenced():
    text = 'Sure!\n```json\n{"character": "Luffy", "confidence": 90}\n```'
    assert identify._extract_json(text) == {"character": "Luffy", "confidence": 90}


def test_extract_json_embedded():
    text = 'Here it is: {"anime": "Bleach"} hope that helps'
    assert identify._extract_json(text) == {"anime": "Bleach"}


def test_extract_json_invalid_returns_none():
    assert identify._extract_json("no json here") is None
    assert identify._extract_json("") is None


def test_bad_media_type_is_rejected():
    out = identify.identify(b"xxxx", "image/tiff")
    assert out["ok"] is False
    assert out["error"] == "bad_type"

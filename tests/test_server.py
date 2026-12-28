"""Offline tests for the AniDex server.

These never call the network or Claude: they check request routing, input
validation, and static file serving. Run with:  pytest
"""

import sys
import threading
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from functools import partial
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import server  # noqa: E402


@pytest.fixture(scope="module")
def base_url():
    httpd = ThreadingHTTPServer(("127.0.0.1", 0), partial(server.Handler, directory=str(ROOT)))
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    host, port = httpd.server_address
    try:
        yield f"http://{host}:{port}"
    finally:
        httpd.shutdown()


def _get(url):
    with urllib.request.urlopen(url, timeout=10) as resp:
        return resp.status, resp.read()


def _expect_error(fn):
    try:
        fn()
    except urllib.error.HTTPError as exc:
        return exc
    raise AssertionError("expected an HTTP error status")


def test_index_is_served(base_url):
    status, body = _get(base_url + "/")
    assert status == 200
    assert b"AniDex" in body


def test_script_is_served(base_url):
    status, body = _get(base_url + "/script.js")
    assert status == 200
    assert b"AniDex" in body


def test_identify_rejects_empty_body(base_url):
    req = urllib.request.Request(base_url + "/api/identify", data=b"",
                                 headers={"Content-Type": "image/png"}, method="POST")
    exc = _expect_error(lambda: urllib.request.urlopen(req, timeout=10))
    assert exc.code == 400


def test_abilities_requires_name_and_titles(base_url):
    exc = _expect_error(lambda: _get(base_url + "/api/abilities"))
    assert exc.code == 400


def test_anilist_proxy_rejects_empty_body(base_url):
    req = urllib.request.Request(base_url + "/api/anilist", data=b"",
                                 headers={"Content-Type": "application/json"}, method="POST")
    exc = _expect_error(lambda: urllib.request.urlopen(req, timeout=10))
    assert exc.code == 400


def test_chat_rejects_empty_body(base_url):
    req = urllib.request.Request(base_url + "/api/chat", data=b"",
                                 headers={"Content-Type": "application/json"}, method="POST")
    exc = _expect_error(lambda: urllib.request.urlopen(req, timeout=10))
    assert exc.code == 400


def test_unknown_post_route_is_404(base_url):
    req = urllib.request.Request(base_url + "/api/nope", data=b"x", method="POST")
    exc = _expect_error(lambda: urllib.request.urlopen(req, timeout=10))
    assert exc.code == 404


def test_clean_text_strips_tags_and_truncates():
    assert server.clean_text("<b>Hello</b> &amp; world") == "Hello & world"
    assert server.clean_text("") == ""
    long = server.clean_text("word " * 200)
    assert long.endswith("…") and len(long) <= 402

"""
AniDex local server.

Serves the website files and provides /api/news, which combines the daily
anime news RSS feeds from Anime News Network and MyAnimeList. Browsers can't
read those feeds directly (no CORS headers), so this server fetches them,
caches them for 20 minutes, and returns clean JSON.

Run:  python server.py        then open http://127.0.0.1:8080
Only uses the Python standard library; nothing to install.
"""

import html
import json
import os
import re
import sys
import threading
import time
import urllib.error
import urllib.request
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from email.utils import parsedate_to_datetime
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

def _parse_port(argv, default=8080):
    """First integer command-line argument, or the default (ignores pytest flags)."""
    for arg in argv[1:]:
        if arg.isdigit():
            return int(arg)
    return default


# PORT: first CLI integer, else $PORT (set by hosts like Render), else 8080.
# HOST: $HOST, else 127.0.0.1 (set HOST=0.0.0.0 in Docker / for public hosting).
PORT = _parse_port(sys.argv, int(os.environ.get("PORT", 8080)))
HOST = os.environ.get("HOST", "127.0.0.1")
ROOT = Path(__file__).resolve().parent
CACHE_SECONDS = 20 * 60

# Fixed list of feeds: the server never fetches arbitrary URLs
FEEDS = [
    ("Anime News Network", "https://www.animenewsnetwork.com/news/rss.xml?ann-edition=w"),
    ("MyAnimeList", "https://myanimelist.net/rss/news.xml"),
]
MEDIA_NS = "{http://search.yahoo.com/mrss/}"

_cache = {"time": 0.0, "data": None}
_lock = threading.Lock()


def clean_text(raw):
    """Strip tags/entities from an RSS description and shorten it."""
    if not raw:
        return ""
    text = html.unescape(raw)
    text = re.sub(r"<[^>]+>", " ", text)
    text = html.unescape(text)  # some feeds double-encode
    text = re.sub(r"\s+", " ", text).strip()
    return text[:400] + ("…" if len(text) > 400 else "")


def fetch_feed(source, url):
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (AniDex news reader)"})
    with urllib.request.urlopen(req, timeout=15) as resp:
        root = ET.fromstring(resp.read())

    items = []
    for item in root.iter("item"):
        title = html.unescape(item.findtext("title", "")).strip()
        link = item.findtext("link", "").strip()
        if not title or not link.startswith("http"):
            continue
        try:
            ts = parsedate_to_datetime(item.findtext("pubDate", "")).timestamp()
        except (TypeError, ValueError):
            ts = 0
        thumb = item.find(f"{MEDIA_NS}thumbnail")
        image = None
        if thumb is not None:  # MAL puts the URL in the text, others in a url attribute
            image = (thumb.get("url") or thumb.text or "").strip()
        items.append({
            "source": source,
            "title": title,
            "link": link.replace("?_location=rss", ""),
            "summary": clean_text(item.findtext("description", "")),
            "category": html.unescape(item.findtext("category", "") or ""),
            "image": image if image and image.startswith("https://") else None,
            "time": ts,
        })
    return items


def get_news(force=False):
    with _lock:
        if not force and _cache["data"] and time.time() - _cache["time"] < CACHE_SECONDS:
            return _cache["data"]

    items, errors = [], []
    with ThreadPoolExecutor(len(FEEDS)) as pool:
        futures = {pool.submit(fetch_feed, s, u): s for s, u in FEEDS}
        for fut, source in futures.items():
            try:
                items.extend(fut.result())
            except Exception as exc:  # one feed failing shouldn't break the page
                errors.append(f"{source}: {exc}")

    items.sort(key=lambda i: i["time"], reverse=True)
    data = {"updated": time.time(), "items": items, "errors": errors}
    with _lock:
        if items or not _cache["data"]:
            _cache.update(time=time.time(), data=data)
        return _cache["data"]


# ---------------------------------------------------------------------------
# Character abilities / attacks from the anime's Fandom wiki
# (text is CC BY-SA; the page credits and links each wiki)
# ---------------------------------------------------------------------------
import unicodedata
import urllib.parse

UA = {"User-Agent": "Mozilla/5.0 (AniDex wiki reader)"}

# Known wikis for anime whose wiki name isn't obvious from the title (AniList id -> Fandom subdomain)
KNOWN_WIKIS = {
    20: "naruto", 21: "onepiece", 16498: "attackontitan", 101922: "kimetsu-no-yaiba",
    113415: "jujutsu-kaisen", 21459: "myheroacademia", 1535: "deathnote", 813: "dragonball",
    5114: "fma", 11061: "hunterxhunter", 140960: "spy-x-family", 127230: "chainsaw-man",
    154587: "frieren", 1735: "naruto", 269: "bleach", 21087: "onepunchman",
    20605: "tokyoghoul", 20464: "haikyuu", 97940: "blackclover",
    30: "evangelion", 1: "cowboybebop", 9253: "steins-gate", 21827: "violet-evergarden",
    14719: "jojo", 151807: "solo-leveling",
}

ABILITY_SECTION = re.compile(
    r"abilit|powers?\b|techniq|skills?\b|fighting style|combat|arsenal|equipment|weapon|quirk|jutsu|"
    r"magic|devil fruit|haki|\bnen\b|alchemy|breathing|cursed technique|\bstands?\b|transformation|moveset|spells",
    re.I,
)
SKIP_LINK = re.compile(r"^(Chapter|Episode|Volume|Vol\.|Ep\.|File|Category|Template|Special|Help)\b", re.I)

_wiki_cache = {}      # anime key -> slug or None
_ability_cache = {}   # (slug, name) -> result


def _fandom(slug, **params):
    params["format"] = "json"
    url = f"https://{slug}.fandom.com/api.php?" + urllib.parse.urlencode(params)
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=15) as resp:
        if urllib.parse.urlparse(resp.geturl()).netloc != f"{slug}.fandom.com":
            raise ValueError("redirected away from wiki")
        return json.loads(resp.read())


def _fold(text):
    """lower-case and strip accents: 'Jinchūriki' -> 'jinchuriki'"""
    return "".join(c for c in unicodedata.normalize("NFKD", text.lower()) if not unicodedata.combining(c))


def _slug_candidates(titles):
    seen = []
    for title in titles:
        t = _fold(title)
        bases = {t, re.split(r"[:(]| season| part| the movie| 2nd| 3rd|\d+(st|nd|rd|th)", t)[0]}
        for b in bases:
            words = re.findall(r"[a-z0-9]+", b)
            if not words:
                continue
            for s in ("".join(words), "-".join(words)):
                if 2 < len(s) <= 40 and s not in seen:
                    seen.append(s)
    return seen[:8]


def find_wiki(anime_id, titles):
    key = anime_id or "|".join(titles)
    if key in _wiki_cache:
        return _wiki_cache[key]
    slug = KNOWN_WIKIS.get(anime_id)
    if not slug:
        for cand in _slug_candidates(titles):
            try:
                info = _fandom(cand, action="query", meta="siteinfo")
                if info.get("query", {}).get("general"):
                    slug = cand
                    break
            except Exception:
                continue
    _wiki_cache[key] = slug
    return slug


def _find_page(slug, name):
    res = _fandom(slug, action="query", list="search", srsearch=name, srlimit=10, srnamespace=0)
    titles = [r["title"] for r in res.get("query", {}).get("search", [])]
    tokens = [t for t in re.findall(r"[a-z0-9]+", _fold(name)) if len(t) >= 2] or [_fold(name)]

    def matches(title):
        f = _fold(title)
        return any(re.search(rf"\b{re.escape(t)}\b", f) for t in tokens)

    for t in titles:
        if "/" not in t and matches(t):
            return t
    for t in titles:
        if matches(t):
            return t.split("/")[0]
    return None


def get_abilities(anime_id, titles, name):
    slug = find_wiki(anime_id, titles)
    if not slug:
        return {"found": False, "reason": "No fan wiki found for this anime."}
    cache_key = (slug, name)
    if cache_key in _ability_cache:
        return _ability_cache[cache_key]

    page = _find_page(slug, name)
    if not page:
        result = {"found": False, "reason": "This character has no page on the wiki.", "wiki": slug}
        _ability_cache[cache_key] = result
        return result

    sections = []
    # Some wikis (e.g. One Piece) keep abilities on a separate sub-page
    subpages = [f"{page}/Abilities and Powers", f"{page}/Abilities", f"{page}/Powers and Abilities"]
    q = _fandom(slug, action="query", titles="|".join(subpages), redirects=1)
    existing = [p["title"] for p in q["query"]["pages"].values() if "missing" not in p]
    source_page = page
    if existing:
        source_page = existing[0]
        text = _fandom(slug, action="parse", page=source_page, prop="text", redirects=1,
                       disablelimitreport=1)["parse"]["text"]["*"]
        sections.append({"title": "Abilities and Powers", "html": text})
    else:
        parsed = _fandom(slug, action="parse", page=page, prop="sections", redirects=1)
        page = parsed["parse"]["title"]
        source_page = page
        wanted = []
        for s in parsed["parse"]["sections"]:
            heading = html.unescape(re.sub(r"<[^>]+>", "", s["line"])).strip()
            if s["toclevel"] == 1 and s["index"].isdigit() and ABILITY_SECTION.search(heading):
                wanted.append((heading, s["index"]))
        wanted = wanted[:3]

        def fetch_section(item):
            return {"title": item[0], "html": _fandom(slug, action="parse", page=page, prop="text", section=item[1],
                                                      redirects=1, disablelimitreport=1)["parse"]["text"]["*"]}
        if wanted:
            with ThreadPoolExecutor(len(wanted)) as pool:
                sections = list(pool.map(fetch_section, wanted))

    # Pictures of linked technique pages (e.g. "Rasengan" -> image of the Rasengan)
    links = []
    for sec in sections:
        for href in re.findall(r'href="/wiki/([^"#?]+)"', sec["html"]):
            title = urllib.parse.unquote(href).replace("_", " ")
            if ":" not in title and not SKIP_LINK.match(title) and title not in links:
                links.append(title)
    images = {}

    def fetch_images(batch):
        return _fandom(slug, action="query", titles="|".join(batch), prop="pageimages",
                       piprop="thumbnail", pithumbsize=320, redirects=1)

    batches = [links[i:i + 50] for i in range(0, min(len(links), 150), 50)]
    if batches:
        with ThreadPoolExecutor(len(batches)) as pool:
            responses = list(pool.map(fetch_images, batches))
        for res in responses:
            redirects = {r["to"]: r["from"] for r in res["query"].get("redirects", [])}
            normalized = {n["to"]: n["from"] for n in res["query"].get("normalized", [])}
            for p in res["query"]["pages"].values():
                if "thumbnail" in p:
                    t = p["title"]
                    images[t] = p["thumbnail"]["source"]
                    if t in redirects:  # link text pointed at a redirect, e.g. "Breathing Styles"
                        images[redirects[t]] = p["thumbnail"]["source"]
                        images[normalized.get(redirects[t], redirects[t])] = p["thumbnail"]["source"]

    site = _fandom(slug, action="query", meta="siteinfo")["query"]["general"]["sitename"]
    result = {
        "found": bool(sections),
        "reason": None if sections else "The wiki page has no abilities section for this character.",
        "wiki": slug,
        "wikiName": site,
        "page": source_page,
        "url": f"https://{slug}.fandom.com/wiki/" + urllib.parse.quote(source_page.replace(" ", "_")),
        "sections": sections,
        "images": images,
    }
    _ability_cache[cache_key] = result
    return result


# Claude-vision character identification (optional; needs the user's own key)
try:
    import identify as _identify
except Exception:  # pragma: no cover - keep the server running if the module is missing
    _identify = None

# Claude text Q&A / comparison (optional; needs the user's own key)
try:
    import ask as _ask
except Exception:  # pragma: no cover
    _ask = None

MAX_UPLOAD = 25 * 1024 * 1024  # 25 MB

# ---------------------------------------------------------------------------
# AniList GraphQL proxy with a shared short-lived cache. The browser can call
# AniList directly, but routing through here means repeat queries (popular
# anime, genre lists, the same character) are served from one shared cache,
# which is faster and spares the free API's rate limit for everyone.
# ---------------------------------------------------------------------------
ANILIST_URL = "https://graphql.anilist.co"
ANILIST_CACHE_SECONDS = 5 * 60
MAX_QUERY_BODY = 64 * 1024
_anilist_cache = {}   # key -> (time, status, bytes)
_anilist_lock = threading.Lock()


def anilist_proxy(body_bytes):
    """Forward a {query, variables} body to AniList, with caching. Returns (status, bytes)."""
    key = body_bytes
    now = time.time()
    with _anilist_lock:
        hit = _anilist_cache.get(key)
        if hit and now - hit[0] < ANILIST_CACHE_SECONDS:
            return hit[1], hit[2]

    req = urllib.request.Request(
        ANILIST_URL, data=body_bytes,
        headers={"Content-Type": "application/json", "Accept": "application/json",
                 "User-Agent": "Mozilla/5.0 (AniDex)"},
        method="POST",
    )
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=20) as resp:
                payload = resp.read()
                status = resp.status
            break
        except urllib.error.HTTPError as exc:
            payload = exc.read()
            status = exc.code
            if status == 429 and attempt < 2:
                time.sleep(min(60, int(exc.headers.get("Retry-After") or 5)))
                continue
            break
    else:
        status, payload = 502, b'{"errors":[{"message":"AniList unreachable"}]}'

    if status == 200:
        with _anilist_lock:
            if len(_anilist_cache) > 400:          # keep the cache from growing forever
                _anilist_cache.clear()
            _anilist_cache[key] = (now, status, payload)
    return status, payload


class Handler(SimpleHTTPRequestHandler):
    def _json(self, data, status=200):
        body = json.dumps(data).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        route = self.path.partition("?")[0]
        if route == "/api/anilist":
            try:
                length = int(self.headers.get("Content-Length") or 0)
            except ValueError:
                length = 0
            if length <= 0 or length > MAX_QUERY_BODY:
                return self._json({"errors": [{"message": "Bad query size."}]}, 400)
            body = self.rfile.read(length)
            try:
                status, payload = anilist_proxy(body)
            except Exception as exc:
                return self._json({"errors": [{"message": str(exc)}]}, 502)
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
            return
        if route == "/api/chat":
            if _ask is None:
                return self._json({"ok": False, "error": "no_module",
                                   "reason": "Chat module failed to load."}, 500)
            try:
                length = int(self.headers.get("Content-Length") or 0)
            except ValueError:
                length = 0
            if length <= 0 or length > MAX_QUERY_BODY:
                return self._json({"ok": False, "error": "bad_request", "reason": "Bad request size."}, 400)
            try:
                payload = json.loads(self.rfile.read(length).decode("utf-8"))
            except Exception:
                return self._json({"ok": False, "error": "bad_request", "reason": "Invalid JSON."}, 400)
            gen = _ask.chat_stream(payload)
            try:
                first = next(gen)
            except StopIteration:
                first = None
            except Exception as exc:
                return self._json({"ok": False, "error": "server", "reason": str(exc)}, 500)
            if isinstance(first, dict):   # couldn't start: send an error as JSON
                err = first.get("error")
                status = 503 if err == "no_credentials" else 400 if err == "bad_request" else 200
                reason = first.get("reason") or ("Claude isn't activated on this server. Set your own "
                         "ANTHROPIC_API_KEY (see the README), then restart the server."
                         if err == "no_credentials" else "Chat unavailable.")
                return self._json({"ok": False, "error": err, "reason": reason}, status)
            # Stream the answer as Server-Sent Events
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream; charset=utf-8")
            self.send_header("Cache-Control", "no-cache")
            self.end_headers()

            def send(obj):
                self.wfile.write(("data: " + json.dumps(obj) + "\n\n").encode("utf-8"))
                self.wfile.flush()

            try:
                if first:
                    send({"text": first})
                for chunk in gen:
                    if isinstance(chunk, dict):
                        send({"error": chunk.get("error"), "reason": chunk.get("reason")})
                        break
                    send({"text": chunk})
                send({"done": True})
            except (BrokenPipeError, ConnectionError, OSError):
                pass
            return
        if route == "/api/ask":
            if _ask is None:
                return self._json({"ok": False, "error": "no_module",
                                   "reason": "Q&A module failed to load."}, 500)
            try:
                length = int(self.headers.get("Content-Length") or 0)
            except ValueError:
                length = 0
            if length <= 0 or length > MAX_QUERY_BODY:
                return self._json({"ok": False, "error": "bad_request", "reason": "Bad request size."}, 400)
            try:
                payload = json.loads(self.rfile.read(length).decode("utf-8"))
            except Exception:
                return self._json({"ok": False, "error": "bad_request", "reason": "Invalid JSON."}, 400)
            try:
                result = _ask.ask(payload)
            except Exception as exc:
                return self._json({"ok": False, "error": "server", "reason": str(exc)}, 500)
            status = 200 if result.get("ok") else (503 if result.get("error") == "no_credentials"
                                                    else 400 if result.get("error") == "bad_request" else 200)
            return self._json(result, status)
        if route == "/api/identify":
            if _identify is None:
                return self._json({"ok": False, "error": "no_module",
                                   "reason": "Identification module failed to load."}, 500)
            media_type = (self.headers.get("Content-Type") or "").split(";")[0].strip().lower()
            try:
                length = int(self.headers.get("Content-Length") or 0)
            except ValueError:
                length = 0
            if length <= 0:
                return self._json({"ok": False, "error": "empty", "reason": "No image received."}, 400)
            if length > MAX_UPLOAD:
                return self._json({"ok": False, "error": "too_large",
                                   "reason": "Image is too large (max 25 MB)."}, 413)
            image_bytes = self.rfile.read(length)
            try:
                result = _identify.identify(image_bytes, media_type)
            except Exception as exc:
                return self._json({"ok": False, "error": "server", "reason": str(exc)}, 500)
            status = 200 if result.get("ok") else (503 if result.get("error") == "no_credentials" else 200)
            return self._json(result, status)
        # Drain any request body before replying, so the client connection isn't reset.
        try:
            pending = int(self.headers.get("Content-Length") or 0)
            if pending > 0:
                self.rfile.read(pending)
        except (ValueError, OSError):
            pass
        self.send_error(404, "Not found")

    def do_GET(self):
        route, _, query = self.path.partition("?")
        if route == "/api/abilities":
            qs = urllib.parse.parse_qs(query)
            name = (qs.get("name", [""])[0]).strip()[:100]
            titles = [t.strip()[:150] for t in qs.get("titles", [""])[0].split("|") if t.strip()][:4]
            try:
                anime_id = int(qs.get("anime", ["0"])[0])
            except ValueError:
                anime_id = 0
            if not name or not titles:
                return self._json({"found": False, "reason": "Missing name or anime."}, 400)
            try:
                return self._json(get_abilities(anime_id, titles, name))
            except Exception as exc:
                return self._json({"found": False, "reason": f"Wiki lookup failed: {exc}"}, 502)
        if route == "/api/news":
            force = "refresh=1" in self.path
            body = json.dumps(get_news(force)).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        super().do_GET()

    def end_headers(self):
        # Always serve the latest site files while developing
        if not self.path.startswith("/api/"):
            self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def log_message(self, fmt, *args):
        pass  # keep the console quiet


if __name__ == "__main__":
    server = ThreadingHTTPServer((HOST, PORT), partial(Handler, directory=str(ROOT)))
    shown = "127.0.0.1" if HOST in ("127.0.0.1", "0.0.0.0") else HOST
    print(f"AniDex running at http://{shown}:{PORT}  (Ctrl+C to stop)", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass

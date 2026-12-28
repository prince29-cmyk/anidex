"""Claude-powered anime Q&A and character comparison for AniDex.

Two modes, both answered by Claude (claude-opus-5-5) as plain text:
  * "qa"      — answer a question about one character.
  * "compare" — compare two characters (abilities, personality, a matchup).

Credentials are the USER'S OWN (ANTHROPIC_API_KEY or an `ant auth login`
profile) and are never stored here. Nothing is persisted; each request is
one-shot. Requires:  pip install anthropic
"""

MODEL = "claude-opus-5-5"
MAX_QUESTION = 500

_client = None
_client_error = None

QA_SYSTEM = (
    "You are a knowledgeable, friendly anime and manga expert. The user is reading about a "
    "specific character and asks a question about them. Answer accurately and concisely "
    "(2-5 sentences). Avoid major plot spoilers unless the user explicitly asks; if a spoiler "
    "is unavoidable, start that sentence with 'Spoiler:'. If the character is ambiguous or you "
    "are unsure, say so briefly instead of guessing."
)

CHAT_SYSTEM = (
    "You are AniDex's friendly, knowledgeable anime and manga assistant. Help with "
    "recommendations, explanations of power systems and lore, comparisons, and general questions. "
    "Be accurate and reasonably concise, and use short paragraphs."
)

COMPARE_SYSTEM = (
    "You are an anime and manga expert. Compare the two characters the user names across three "
    "angles: (1) abilities and power, (2) personality and role, (3) popularity/impact. Then give "
    "a short verdict: if they are from the same series and have canonically fought, summarise what "
    "happened; otherwise give a clearly-hypothetical matchup with brief reasoning. Use a few short "
    "paragraphs with simple headings. Avoid major spoilers; prefix any with 'Spoiler:'."
)


def _get_client():
    global _client, _client_error
    if _client is None and _client_error is None:
        try:
            import anthropic
            _client = anthropic.Anthropic()
        except Exception as exc:
            _client_error = str(exc)
    return _client


def _no_creds():
    return {"ok": False, "error": "no_credentials",
            "reason": "Claude isn't activated on this server. Set your own ANTHROPIC_API_KEY "
                      "(see the README), then restart the server."}


def _run(system, user_text):
    client = _get_client()
    if client is None:
        return _no_creds()
    try:
        resp = client.messages.create(
            model=MODEL,
            max_tokens=1500,
            output_config={"effort": "medium"},
            system=system,
            messages=[{"role": "user", "content": user_text}],
        )
    except Exception as exc:
        msg = str(exc)
        if any(k in msg.lower() for k in ("authentication", "api_key", "credentials")):
            return _no_creds()
        return {"ok": False, "error": "api_error", "reason": msg}

    if getattr(resp, "stop_reason", None) == "refusal":
        return {"ok": False, "error": "refusal", "reason": "Claude declined to answer that."}
    answer = "".join(b.text for b in resp.content if getattr(b, "type", None) == "text").strip()
    if not answer:
        return {"ok": False, "error": "empty", "reason": "Claude returned an empty answer."}
    return {"ok": True, "answer": answer}


def _clean(value, limit):
    return str(value or "").strip()[:limit]


def ask(payload):
    """payload: {mode, question, character, anime, characterB, animeB}."""
    if not isinstance(payload, dict):
        return {"ok": False, "error": "bad_request", "reason": "Invalid request."}
    mode = payload.get("mode") or "qa"
    character = _clean(payload.get("character"), 120)
    anime = _clean(payload.get("anime"), 120)
    spoiler_note = (" The user has opted IN to spoilers, so you may discuss plot details freely."
                    if payload.get("spoilers") else "")

    if mode == "compare":
        character_b = _clean(payload.get("characterB"), 120)
        anime_b = _clean(payload.get("animeB"), 120)
        if not character or not character_b:
            return {"ok": False, "error": "bad_request", "reason": "Two characters are required."}
        question = _clean(payload.get("question"), MAX_QUESTION) or "Compare them."
        user_text = (f"Character A: {character}" + (f" (from {anime})" if anime else "") + ".\n"
                     f"Character B: {character_b}" + (f" (from {anime_b})" if anime_b else "") + ".\n"
                     f"{question}")
        out = _run(COMPARE_SYSTEM + spoiler_note, user_text)
    else:
        question = _clean(payload.get("question"), MAX_QUESTION)
        if not character or not question:
            return {"ok": False, "error": "bad_request", "reason": "A character and a question are required."}
        user_text = f"Character: {character}" + (f" (from {anime})" if anime else "") + f".\nQuestion: {question}"
        out = _run(QA_SYSTEM + spoiler_note, user_text)

    if out.get("ok"):
        out["mode"] = mode
    return out


def chat_stream(payload):
    """Generator for a multi-turn anime chat. Yields text chunks; the FIRST item may
    be a dict {"error": ...} when the request can't proceed (no creds / bad input)."""
    if not isinstance(payload, dict):
        yield {"error": "bad_request"}
        return
    client = _get_client()
    if client is None:
        yield {"error": "no_credentials"}
        return

    clean = []
    for m in (payload.get("messages") or [])[-20:]:
        if isinstance(m, dict) and m.get("role") in ("user", "assistant") and m.get("content"):
            clean.append({"role": m["role"], "content": _clean(m["content"], 2000)})
    if not clean or clean[-1]["role"] != "user":
        yield {"error": "bad_request"}
        return

    system = CHAT_SYSTEM + ("" if payload.get("spoilers")
                            else " Avoid major plot spoilers unless asked; prefix any with 'Spoiler:'.")
    try:
        with client.messages.stream(
            model=MODEL, max_tokens=1500, output_config={"effort": "low"},
            system=system, messages=clean,
        ) as stream:
            for text in stream.text_stream:
                yield text
    except Exception as exc:
        msg = str(exc)
        if any(k in msg.lower() for k in ("authentication", "api_key", "credentials")):
            yield {"error": "no_credentials"}
        else:
            yield {"error": "api_error", "reason": msg}

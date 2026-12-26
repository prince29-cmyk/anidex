"""Claude-powered anime Q&A and character comparison for AnimeVerse.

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

    if mode == "compare":
        character_b = _clean(payload.get("characterB"), 120)
        anime_b = _clean(payload.get("animeB"), 120)
        if not character or not character_b:
            return {"ok": False, "error": "bad_request", "reason": "Two characters are required."}
        question = _clean(payload.get("question"), MAX_QUESTION) or "Compare them."
        user_text = (f"Character A: {character}" + (f" (from {anime})" if anime else "") + ".\n"
                     f"Character B: {character_b}" + (f" (from {anime_b})" if anime_b else "") + ".\n"
                     f"{question}")
        out = _run(COMPARE_SYSTEM, user_text)
    else:
        question = _clean(payload.get("question"), MAX_QUESTION)
        if not character or not question:
            return {"ok": False, "error": "bad_request", "reason": "A character and a question are required."}
        user_text = f"Character: {character}" + (f" (from {anime})" if anime else "") + f".\nQuestion: {question}"
        out = _run(QA_SYSTEM, user_text)

    if out.get("ok"):
        out["mode"] = mode
    return out

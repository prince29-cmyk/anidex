"""Claude-vision character identification for AnimeVerse.

Sends an uploaded image to Claude (claude-opus-5-5), which names the anime /
manga character and the series it is from. Unlike frame-matching, this works on
official art, fan-art, cosplay photos and cropped faces, not just real episode
screenshots.

Credentials are the USER'S OWN and are never stored here or sent anywhere but
Anthropic. The Anthropic SDK picks them up automatically from, in order:
  * the ANTHROPIC_API_KEY environment variable, or
  * an `ant auth login` profile on this machine.
The uploaded image is held in memory only for the one request.

Requires:  pip install anthropic   (already installed on this machine)
"""

import base64
import json
import re

MODEL = "claude-opus-5-5"
ALLOWED_TYPES = {"image/jpeg", "image/png", "image/gif", "image/webp"}

_client = None
_client_error = None

SYSTEM = (
    "You are an expert anime and manga character identifier. You are shown one image, "
    "which may be an episode screenshot, official art, fan-art, a cosplay photo, a "
    "manga panel, or a cropped face. Identify the single most prominent character.\n\n"
    "Respond with ONLY a JSON object (no markdown, no prose) with exactly these keys:\n"
    '  "character": the character\'s most common English name, or null if you truly cannot tell\n'
    '  "anime": the series (anime or manga) they are most associated with, or null\n'
    '  "confidence": integer 0-100, how sure you are this identification is correct\n'
    '  "alsoKnownAs": array of other names / aliases (may be empty)\n'
    '  "description": one or two spoiler-free sentences on who they are\n'
    '  "isAnimeCharacter": boolean, false if the image is not an anime/manga character at all\n'
    '  "alternatives": array (may be empty) of up to 3 OTHER plausible guesses, each an object with\n'
    '      "character", "anime" and "confidence" (integer 0-100). Fill this especially when you are unsure.\n'
    '  "note": a short caveat or empty string (e.g. "several characters are shown" or "guessing from the hairstyle")\n\n'
    "Be honest with confidence: if you are guessing, use a low number. If the image is not an "
    "anime or manga character (a real person, a photo, a logo, etc.), set isAnimeCharacter to false "
    "and character and anime to null."
)


def _get_client():
    """Lazily build the Anthropic client so the server still starts without credentials."""
    global _client, _client_error
    if _client is None and _client_error is None:
        try:
            import anthropic
            _client = anthropic.Anthropic()  # reads ANTHROPIC_API_KEY or an ant profile
        except Exception as exc:  # missing package or no credentials
            _client_error = str(exc)
    return _client


def _extract_json(text):
    """Pull the first {...} object out of the model's reply and parse it."""
    if not text:
        return None
    text = text.strip()
    # tolerate ```json fences
    fenced = re.search(r"```(?:json)?\s*(\{.*?\})\s*```", text, re.S)
    candidate = fenced.group(1) if fenced else None
    if candidate is None:
        m = re.search(r"\{.*\}", text, re.S)
        candidate = m.group(0) if m else None
    if candidate is None:
        return None
    try:
        return json.loads(candidate)
    except Exception:
        return None


def identify(image_bytes, media_type):
    """Return a dict describing the character in the image (adds an "ok" flag)."""
    if media_type not in ALLOWED_TYPES:
        return {"ok": False, "error": "bad_type",
                "reason": "Please upload a JPEG, PNG, GIF or WebP image."}

    client = _get_client()
    if client is None:
        return {"ok": False, "error": "no_credentials",
                "reason": "Claude vision isn't configured on this server. "
                          "Set your own ANTHROPIC_API_KEY (see the README), then restart the server."}

    data = base64.standard_b64encode(image_bytes).decode("utf-8")
    try:
        resp = client.messages.create(
            model=MODEL,
            max_tokens=3000,
            # Thinking is always on for this model; a little reasoning helps it
            # narrow a character down without much cost.
            output_config={"effort": "medium"},
            system=SYSTEM,
            messages=[{
                "role": "user",
                "content": [
                    {"type": "image",
                     "source": {"type": "base64", "media_type": media_type, "data": data}},
                    {"type": "text",
                     "text": "Identify the anime/manga character in this image. Reply with the JSON object only."},
                ],
            }],
        )
    except Exception as exc:
        msg = str(exc)
        if "authentication" in msg.lower() or "api_key" in msg.lower() or "credentials" in msg.lower():
            return {"ok": False, "error": "no_credentials",
                    "reason": "Claude vision isn't activated yet. Set your own ANTHROPIC_API_KEY "
                              "(see the README), then restart the server."}
        return {"ok": False, "error": "api_error", "reason": msg}

    if resp.stop_reason == "refusal":
        return {"ok": False, "error": "refusal",
                "reason": "Claude declined to analyse this image."}

    text = "".join(b.text for b in resp.content if getattr(b, "type", None) == "text")
    parsed = _extract_json(text)
    if parsed is None:
        return {"ok": False, "error": "parse",
                "reason": "Couldn't read Claude's answer.", "raw": text[:500]}

    # Normalise / clamp the fields so the client can trust them.
    try:
        conf = int(round(float(parsed.get("confidence", 0))))
    except (TypeError, ValueError):
        conf = 0
    aka = parsed.get("alsoKnownAs")
    if not isinstance(aka, list):
        aka = []

    def _clean_alt(alt):
        if not isinstance(alt, dict):
            return None
        name = alt.get("character") or alt.get("name")
        if not name:
            return None
        try:
            c = max(0, min(100, int(round(float(alt.get("confidence", 0))))))
        except (TypeError, ValueError):
            c = 0
        return {"character": str(name), "anime": str(alt.get("anime") or "") or None, "confidence": c}

    raw_alts = parsed.get("alternatives")
    alternatives = []
    if isinstance(raw_alts, list):
        main = (parsed.get("character") or "").strip().lower()
        for a in raw_alts:
            cleaned = _clean_alt(a)
            if cleaned and cleaned["character"].strip().lower() != main:
                alternatives.append(cleaned)
    return {
        "ok": True,
        "character": parsed.get("character") or None,
        "anime": parsed.get("anime") or None,
        "confidence": max(0, min(100, conf)),
        "alsoKnownAs": [str(a) for a in aka][:6],
        "alternatives": alternatives[:3],
        "description": str(parsed.get("description") or ""),
        "isAnimeCharacter": bool(parsed.get("isAnimeCharacter", True)),
        "note": str(parsed.get("note") or ""),
    }

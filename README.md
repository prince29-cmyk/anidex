# AniDex

An anime character encyclopedia: browse every anime, read about characters and
their attacks, follow daily anime news, and **identify a character from any
picture** using Claude's vision model.

![AniDex demo](assets/demo.gif)

- **Repo:** https://github.com/prince29-cmyk/anidex
- **Website:** runs locally at **http://127.0.0.1:8080** (no public deployment)

## Run

```
python server.py        # then open http://127.0.0.1:8080
```

Only Python's standard library is needed (plus `anthropic` for the Identify tab).

## Features

- **Home** — top news, recently airing anime (day/week/month/year), latest episodes.
- **Characters** — every character per anime, with abilities and attack images.
- **All Anime** — full catalogue with genre / year / season / format filters.
- **Identify** — upload any picture; Claude vision names the character and series (with alternative guesses when unsure).
- **Ask Claude** — ask any question about a character from their page; get a concise, spoiler-aware answer.
- **Compare** — pick two characters for a side-by-side stat comparison plus a Claude-written breakdown.
- **Chat** — a streaming, multi-turn Claude chat about anything anime.
- **Calendar** — what airs over the next 7 days with live countdowns.
- **Quiz** — "guess the character" game with score, streak and best.
- **My List** — ★ favourites + a watch-status tracker (plan / watching / completed) with progress; filter, export/import, saved in your browser.
- **Settings** — title language (English/Romaji/native), voice-actor language, spoiler toggle.
- **Search** — live suggestions for anime *and* characters as you type.
- **Related & recommendations** — prequels/sequels and "if you liked this…" on every anime.
- **Voice actors** — click a VA to see their notable roles.
- **Shareable links** — `#character/<id>` and `#characters/<id>` deep links, plus 🎲 Surprise me and a "Jump back in" recent strip.
- **Installable (PWA)** — add to home screen; the app shell works offline.
- **Faster** — a server-side AniList proxy with a shared cache eases rate limits.
- Light/dark theme, image lightbox, infinite scroll, modal focus-trap, mobile menu, loading skeletons, retry buttons, keyboard navigation, and a social share preview.

## Screenshots

| Characters | Abilities &amp; attacks |
|---|---|
| ![Characters](assets/characters.png) | ![Abilities](assets/abilities.png) |
| **All Anime** | **Airing calendar** |
| ![All Anime](assets/browse.png) | ![Calendar](assets/calendar.png) |
| **Quiz** | **Identify** |
| ![Quiz](assets/quiz.png) | ![Identify](assets/identify.png) |

## Claude setup (optional — powers Identify, Ask, Compare & Chat)

Needs your own Anthropic key (never stored in the project):

```powershell
setx ANTHROPIC_API_KEY "sk-ant-..."   # then restart the server
```

Or sign in with `ant auth login`. Model: `claude-opus-5-5`.

## Deploy

Run anywhere with Docker:

```
docker build -t anidex .
docker run -p 8080:8080 -e ANTHROPIC_API_KEY=sk-ant-... anidex
```

Or one-click on [Render](https://render.com) via `render.yaml` (set `ANTHROPIC_API_KEY`
in the dashboard). The server reads `$PORT`/`$HOST`, so it fits most hosts.

## Tests

```
pip install pytest && pytest          # offline: routing, validation, static serving
python scripts/check_secrets.py       # fails if an API key was committed
npm install && npx playwright test    # end-to-end UI smoke tests
```

CI runs the Python tests, secret scan and Playwright E2E on every push (`.github/workflows/ci.yml`).

## Credits

Data from [AniList](https://anilist.co) · News from Anime News Network &amp;
MyAnimeList · Character identification by Claude. Fan-made educational project.

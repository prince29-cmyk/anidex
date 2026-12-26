# AnimeVerse

An anime character encyclopedia: browse every anime, read about characters and
their attacks, see daily anime news, and **identify a character from any picture**
using Claude's vision model.

- **Repo:** https://github.com/prince29-cmyk/animeverse
- **Website:** runs locally at **http://127.0.0.1:8080** (no public deployment)

## Run

```
python server.py        # then open http://127.0.0.1:8080
```

Only Python's standard library is needed (plus `anthropic` for the Identify tab).

## Features

- **Home** — top anime news, recently airing anime (day/week/month/year), latest episodes.
- **Characters** — every character per anime, with abilities and attack images (from Fandom wikis).
- **All Anime** — full catalogue with filters (genre, year, season, format).
- **Identify** — upload any picture; Claude vision names the character and series.

## Identify setup (optional)

Needs your own Anthropic key (never stored in the project):

```powershell
setx ANTHROPIC_API_KEY "sk-ant-..."   # then restart the server
```

Or sign in with `ant auth login`. Model: `claude-opus-5-5`.

## Credits

Data from [AniList](https://anilist.co) · News from Anime News Network &
MyAnimeList · Character identification by Claude. Fan-made educational project.

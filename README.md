# AnimeVerse

A local anime character encyclopedia. Browse anime, read about every character
and their attacks, see daily anime news, and **identify a character from any
picture** using Claude's vision model.

## Run

```
python server.py        # then open http://127.0.0.1:8080
```

Only the Python standard library is needed for everything except the Identify
feature, which uses the `anthropic` package (already installed).

## Identify a character from a picture (Claude vision)

The Identify tab sends your uploaded image to Claude, which names the character
and the series — this works on screenshots, official art, fan art, cosplay
photos and cropped faces, not just real episode frames.

This uses **your own** Anthropic API key. Nothing is stored; the image is sent
only to Anthropic for that one request. The site code never contains your key.

### One-time setup

1. Get an API key from **your own** Anthropic Console account:
   <https://console.anthropic.com/settings/keys> (create a key — don't reuse
   anyone else's).
2. Set it as an environment variable (Windows PowerShell), then **open a new
   terminal** so the change takes effect:

   ```powershell
   setx ANTHROPIC_API_KEY "sk-ant-..."
   ```

   > Don't paste the key into chat, into this project, or into any file.
   > `setx` stores it in your Windows user environment for future terminals.

3. Restart the server from a terminal that has the key:

   ```
   python server.py
   ```

Until a key is set, the Identify tab works but reports that Claude vision isn't
activated yet.

Model used: `claude-opus-5-5`. Each identification costs a small number of
tokens on your account.

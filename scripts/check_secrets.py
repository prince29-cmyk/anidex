#!/usr/bin/env python3
"""Fail if an Anthropic API key (or other obvious secret) was committed.

Scans the files tracked by git. Use it in CI and, if you like, as a git
pre-commit hook:

    ln -s ../../scripts/check_secrets.py .git/hooks/pre-commit   # mac/linux
    # or on Windows, call it from .git/hooks/pre-commit

Run directly:  python scripts/check_secrets.py
"""

import re
import subprocess
import sys

# Real Anthropic keys start with "sk-ant-"; also catch an assigned env var.
PATTERNS = [
    re.compile(r"sk-ant-[A-Za-z0-9_\-]{10,}"),
    re.compile(r"ANTHROPIC_API_KEY\s*=\s*['\"]?sk-[A-Za-z0-9_\-]{10,}"),
]
# This file itself contains the patterns above, so never scan it.
SELF = "scripts/check_secrets.py"


def tracked_files():
    out = subprocess.run(["git", "ls-files"], capture_output=True, text=True, check=True)
    return [f for f in out.stdout.splitlines() if f and f != SELF]


def main():
    hits = []
    for path in tracked_files():
        try:
            with open(path, "r", encoding="utf-8", errors="ignore") as fh:
                for n, line in enumerate(fh, 1):
                    for pat in PATTERNS:
                        if pat.search(line):
                            hits.append(f"{path}:{n}: possible secret")
        except (OSError, UnicodeError):
            continue
    if hits:
        print("Secret scan FAILED — do not commit credentials:")
        print("\n".join(hits))
        return 1
    print("Secret scan passed: no API keys found in tracked files.")
    return 0


if __name__ == "__main__":
    sys.exit(main())

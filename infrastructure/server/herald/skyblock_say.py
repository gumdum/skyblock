#!/usr/bin/env python3
"""Skyblock say helper: shows one Discord chat line to everyone on the Skyblock server.

The Skyblock Herald runs unprivileged and cannot reach the server console, so it hands each
Discord line to this helper over a Unix socket. The helper runs as root, one process per
connection (systemd socket activation, Accept=yes, the connection as stdin and stdout). It reads
one JSON line {"name": ..., "text": ...}, cleans both again itself, and builds the only command
it ever sends: tellraw @a with "[Name discord] text", the tag in colour. It answers "ok" or
"error". A caller can never choose the command.

Example units:

    # skyblock-say.socket
    [Socket]
    ListenStream=/run/skyblock-say.sock
    Accept=yes
    SocketUser=root
    SocketGroup=skyblock-herald
    SocketMode=0660
    MaxConnections=4
    [Install]
    WantedBy=sockets.target

    # skyblock-say@.service
    [Service]
    EnvironmentFile=/path/to/skyblock-say.env
    ExecStart=/usr/bin/python3 -B /path/to/skyblock_say.py
    StandardInput=socket
    StandardOutput=socket
    StandardError=journal
    RuntimeMaxSec=30

Environment:
    SKYBLOCK_SAY_CONTAINER   the server's Podman container (required)
    SKYBLOCK_SAY_USER        the user that owns the server process inside the container, as
                             uid:gid (optional; podman's default user otherwise)
"""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys

NAME_MAX = 32
TEXT_MAX = 200
INPUT_MAX = 4096
TAG_COLOUR = "§9"   # blue, like Discord
RESET = "§r"

_CONTROL = re.compile(r"[\x00-\x1f\x7f-\x9f\u2028\u2029]")
_COLOUR_CODE = re.compile(r"§.?", re.DOTALL)


def plain(text, limit):
    text = _COLOUR_CODE.sub("", _CONTROL.sub(" ", text if isinstance(text, str) else ""))
    text = " ".join(text.split())
    return text if len(text) <= limit else text[:limit - 1].rstrip() + "…"


def tellraw(raw):
    """One input line to the console command, or None when it is not a valid chat line."""
    try:
        payload = json.loads(raw)
    except (ValueError, UnicodeDecodeError):
        return None
    if not isinstance(payload, dict):
        return None
    name, text = plain(payload.get("name"), NAME_MAX), plain(payload.get("text"), TEXT_MAX)
    if not name or not text:
        return None
    line = f"{TAG_COLOUR}[{name} discord]{RESET} {text}"
    return "tellraw @a " + json.dumps({"rawtext": [{"text": line}]}, ensure_ascii=True, separators=(",", ":"))


def main(stdin=sys.stdin.buffer, stdout=sys.stdout.buffer, run=subprocess.run):
    raw = stdin.readline(INPUT_MAX + 1)
    command = tellraw(raw) if len(raw) <= INPUT_MAX else None
    if command is None:
        stdout.write(b"error\n")
        return 1
    container = os.environ.get("SKYBLOCK_SAY_CONTAINER", "").strip()
    user = os.environ.get("SKYBLOCK_SAY_USER", "").strip()
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,127}", container) or (user and not re.fullmatch(r"[0-9]{1,10}(?::[0-9]{1,10})?", user)):
        stdout.write(b"error\n")
        return 1
    try:
        result = run(["podman", "exec", *(["--user", user] if user else []), container, "send-command", command],
                     stdin=subprocess.DEVNULL, capture_output=True, timeout=15)
        ok = result.returncode == 0
    except (OSError, subprocess.SubprocessError):
        ok = False
    stdout.write(b"ok\n" if ok else b"error\n")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())

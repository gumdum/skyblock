#!/usr/bin/env python3
"""Skyblock Herald: posts Skyblock joins, leaves, deaths, milestones, Gold achievements, and
Hardcore moments to Discord as the Herald bot, keeps a small "who is online" file for a website,
and, when the chat bridge is set up, carries chat both ways between a Discord channel and the game.

It only reads the Skyblock server's journal. The game pack writes one structured line per
event (GUMDUM_SKYBLOCK_REPORT v=1 {json}); joins and leaves come from the server's own log
lines. A player who drops and returns within the grace window is not announced at all.

Environment:
    SKYBLOCK_HERALD_WEBHOOK_URL    a Discord channel webhook to post through, under the name
                                   SKYBLOCK_HERALD_NAME (default "Herald"); private, never logged.
                                   When it is set the bot token and channel are not used.
    DISCORD_BOT_TOKEN              the Herald bot token (posting as the bot, without a webhook)
    SKYBLOCK_HERALD_CHANNEL_ID     Discord channel for announcements (without a webhook)
    SKYBLOCK_HERALD_UNIT           systemd unit to follow (default skyblock.service)
    SKYBLOCK_HERALD_GRACE_SECONDS  quiet-reconnect window (default 120)
    SKYBLOCK_HERALD_DRY_RUN        1 logs announcements instead of posting them
    SKYBLOCK_HERALD_LIVE_FILE      where to write the live-status file (default
                                   $STATE_DIRECTORY/live.json when systemd sets STATE_DIRECTORY,
                                   otherwise no file is written)
    SKYBLOCK_HERALD_PLAYERS_FILE   where to write the players file for the website's Skyblock
                                   pages (contract skyblock-players-v1; default
                                   $STATE_DIRECTORY/players.json, otherwise no file). What it has
                                   heard is kept beside it in players-state.json (owner only).

Chat bridge (each half is off unless its settings are present):
    SKYBLOCK_HERALD_CHAT_WEBHOOK_URL  webhook of the chat channel; players' chat lines (the pack's
                                      "chat" reports) are posted there under each player's name
    SKYBLOCK_HERALD_CHAT_CHANNEL_ID   the chat channel; its new messages are shown in the game as
                                      "[Name discord] text". Needs DISCORD_BOT_TOKEN and the bot's
                                      Message Content intent.
    SKYBLOCK_HERALD_SAY_SOCKET        the say helper's socket (default /run/skyblock-say.sock)
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import select
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request
from collections import deque
from dataclasses import dataclass, field

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from skyblock_players import WRITE_GAP, PlayersExporter, load_state  # noqa: E402

SERVER_NAME = "Gumdum Skyblock"
REPORT_MARKER = "GUMDUM_SKYBLOCK_REPORT v=1 "
TEST_PLAYER_NAMES = {"Build Test"}

# ---------------------------------------------------------------------------------------
# Parsing the journal
# ---------------------------------------------------------------------------------------

_LINE = re.compile(r"^(?:NO LOG FILE! - )?\[[0-9]{4}-[0-9]{2}-[0-9]{2} [^\]]*\] (?P<body>.*?)\s*$")
_CONNECTED = re.compile(r"Player connected: (?P<name>.{1,64}?), xuid: [0-9]*\Z")
_DISCONNECTED = re.compile(r"Player disconnected: (?P<name>.{1,64}?), xuid: [0-9]*(?:, pfid: .*)?\Z")
_STARTED = re.compile(r"Level Name: .{1,64}\Z")
_UNIT_DOWN = re.compile(r"(?:Stopping [\w.@-]+\.service\b|[\w.@-]+\.service: Main process exited\b)")


@dataclass(frozen=True)
class Event:
    kind: str              # connected | disconnected | down | started | report | sheet
    at: float
    player: str | None = None
    report: dict = field(default_factory=dict)


def _clean_name(value):
    value = str(value or "")
    return value if 0 < len(value) <= 64 and value.isprintable() and value == value.strip() else None


def parse_entry(entry, unit):
    """One journalctl JSON entry to an Event, or None."""
    if not isinstance(entry, dict):
        return None
    if unit not in (str(entry.get("_SYSTEMD_UNIT", "")), str(entry.get("UNIT", ""))):
        return None
    message = entry.get("MESSAGE")
    if not isinstance(message, str):
        return None
    raw_time = str(entry.get("__REALTIME_TIMESTAMP", ""))
    at = int(raw_time) / 1_000_000 if raw_time.isdigit() else time.time()
    message = message.strip()
    if _UNIT_DOWN.match(message):
        return Event("down", at)
    line = _LINE.match(message)
    if not line:
        return None
    body = line["body"]
    if body == "Stopping server...":
        return Event("down", at)
    if _STARTED.match(body):
        return Event("started", at)
    marker = body.find(REPORT_MARKER)
    if marker >= 0:
        try:
            report = json.loads(body[marker + len(REPORT_MARKER):])
        except json.JSONDecodeError:
            return None
        if isinstance(report, dict) and report.get("event") == "sheet":
            # A part of a player's score sheet, keyed by player id (skyblock_players.py).
            return Event("sheet", at, None, report) if _clean_name(report.get("id")) else None
        name = _clean_name(report.get("name"))
        if not isinstance(report, dict) or not name or name in TEST_PLAYER_NAMES:
            return None
        return Event("report", at, name, report)
    for pattern, kind in ((_CONNECTED, "connected"), (_DISCONNECTED, "disconnected")):
        found = pattern.match(body)
        if found and _clean_name(found["name"]):
            return Event(kind, at, found["name"])
    return None


class Deduper:
    """Each server line reaches the journal twice (container and podman stdout). The server
    stamps lines to the millisecond, so an identical message is the same line."""

    def __init__(self, size=256):
        self.seen, self.order, self.size = set(), deque(), size

    def first_time(self, message):
        key = str(message).strip()
        if key in self.seen:
            return False
        self.seen.add(key)
        self.order.append(key)
        if len(self.order) > self.size:
            self.seen.discard(self.order.popleft())
        return True


# ---------------------------------------------------------------------------------------
# Who is online, and which joins and leaves deserve an announcement
# ---------------------------------------------------------------------------------------

@dataclass(frozen=True)
class Announcement:
    key: str
    text: str
    at: float


class PresenceLedger:
    """A join is announced at once. A leave waits `grace` seconds; if the player returns first,
    neither the leave nor the return is announced and the original session continues."""

    def __init__(self, grace):
        self.grace = grace
        self.online = {}    # player -> session start
        self.leaving = {}   # player -> (session start, left at, deadline)

    def connected(self, player, at):
        if player in self.leaving:
            start, _, _ = self.leaving.pop(player)
            self.online[player] = start if start is not None else at
            return []
        if player in self.online:
            return []
        self.online[player] = at
        return [Announcement(f"join:{player}:{at}", f"🟢 {bold(player)} joined **{SERVER_NAME}**", at)]

    def disconnected(self, player, at):
        if player in self.leaving:
            return []
        start = self.online.pop(player, None)
        self.leaving[player] = (start, at, at + self.grace)
        return []

    def server_down(self, at):
        for player in list(self.online):
            self.disconnected(player, at)
        return []

    def server_started(self, at):
        for player in list(self.online):
            start = self.online.pop(player)
            self.leaving[player] = (start, at, at)
        return []

    def due(self, now):
        ready = sorted((left_at, player) for player, (_, left_at, deadline) in self.leaving.items() if deadline <= now)
        out = []
        for left_at, player in ready:
            start, _, _ = self.leaving.pop(player)
            text = f"🔴 {bold(player)} left **{SERVER_NAME}**"
            if start is not None:
                text += f" (played {duration(max(0.0, left_at - start))})"
            out.append(Announcement(f"leave:{player}:{left_at}", text, left_at))
        return out


# ---------------------------------------------------------------------------------------
# Live status for a website
# ---------------------------------------------------------------------------------------

LIVE_SCHEMA = "skyblock-live-v1"
LIVE_EVERY = 30
LIVE_MAX_PLAYERS = 200


def stamp(epoch):
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(epoch))


class LiveRoster:
    """Who is on the server right now. Unlike the ledger it has no grace window: a website shows
    the server as it is. The roster is only claimed complete once the herald has read the whole
    current server session (caught_up) and knows the server is running."""

    def __init__(self, server_up):
        self.server_up = bool(server_up)
        self.caught_up = False
        self.present = {}   # player -> online since

    def apply(self, event):
        if event.kind == "connected" and event.player not in TEST_PLAYER_NAMES:
            self.server_up = True
            self.present.setdefault(event.player, event.at)
        elif event.kind == "disconnected":
            self.present.pop(event.player, None)
        elif event.kind in ("started", "down"):
            self.server_up = event.kind == "started"
            self.present.clear()
        else:
            return False
        return True

    def document(self, now):
        complete = self.caught_up and self.server_up
        players = sorted(self.present.items(), key=lambda item: (item[1], item[0]))[:LIVE_MAX_PLAYERS] if complete else []
        return {"schema_version": LIVE_SCHEMA, "generated_at": stamp(now), "server_online": self.server_up,
                "observer_complete": complete,
                "players": [{"name": name, "online_since": stamp(min(since, now))} for name, since in players]}


class LiveFile:
    """Writes the live document atomically, readable by other local users (mode 0644)."""

    def __init__(self, path):
        self.path = path

    def write(self, document):
        directory = os.path.dirname(self.path) or "."
        temporary = os.path.join(directory, f".{os.path.basename(self.path)}.{os.getpid()}.tmp")
        try:
            with open(temporary, "w", encoding="utf-8") as stream:
                json.dump(document, stream, ensure_ascii=False, separators=(",", ":"))
                stream.write("\n")
                stream.flush()
                os.fsync(stream.fileno())
            os.chmod(temporary, 0o644)
            os.replace(temporary, self.path)
        except OSError as error:
            log(f"could not write the live-status file ({error.__class__.__name__})")
        finally:
            if os.path.exists(temporary):
                os.unlink(temporary)


# ---------------------------------------------------------------------------------------
# Rendering gameplay reports
# ---------------------------------------------------------------------------------------

_MARKDOWN = re.compile(r"([\\*_~`|])")

DEATH_PHRASES = {
    "void": "fell into the void",
    "fall": "hit the ground too hard",
    "lava": "tried to swim in lava",
    "fire": "went up in flames",
    "fireTick": "burned to a crisp",
    "drowning": "drowned",
    "suffocation": "suffocated",
    "starve": "starved",
    "entityAttack": "was slain",
    "projectile": "was shot",
    "entityExplosion": "blew up",
    "blockExplosion": "blew up",
    "freezing": "froze",
    "lightning": "was struck by lightning",
    "magic": "was killed by magic",
    "wither": "withered away",
    "contact": "was pricked to death",
    "anvil": "was squashed by a falling anvil",
    "fallingBlock": "was squashed by a falling block",
    "campfire": "stepped on a campfire",
    "soulCampfire": "stepped on a soul campfire",
    "magma": "discovered the floor was lava",
    "stalactite": "was skewered by a falling stalactite",
    "stalagmite": "was impaled on a stalagmite",
    "flyIntoWall": "flew into a wall",
    "piston": "was crushed by a piston",
    "sonicBoom": "was obliterated by a sonic boom",
    "ramAttack": "was rammed",
    "maceSmash": "was smashed",
    "fireworks": "went off with a bang",
    "thorns": "was killed by thorns",
    "selfDestruct": "blew up",
    "temperature": "overheated",
}

# With a killer (Gumdum, 2026-12-06: "have the Herald say why they died"). {k} is the killer:
# a player's bolded name or a mob ("a Zombie"). Causes not listed here add "while fighting {k}".
KILLER_PHRASES = {
    "entityAttack": "was slain by {k}",
    "projectile": "was shot by {k}",
    "entityExplosion": "was blown up by {k}",
    "magic": "was killed by {k} using magic",
    "thorns": "was killed trying to hurt {k}",
    "sonicBoom": "was obliterated by a sonic boom from {k}",
    "ramAttack": "was rammed by {k}",
    "maceSmash": "was smashed by {k}",
    "fireworks": "was blown up by {k}'s fireworks",
    "charging": "was charged down by {k}",
}


def death_phrase(report):
    cause = str(report.get("cause"))
    killer = report.get("killer")
    if not isinstance(killer, str) or not killer.strip():
        return DEATH_PHRASES.get(cause, "died")
    who = bold(killer) if report.get("killerIsPlayer") is True else _MARKDOWN.sub(r"\\\1", killer.strip()[:48])
    if cause in KILLER_PHRASES:
        return KILLER_PHRASES[cause].format(k=who)
    return f"{DEATH_PHRASES.get(cause, 'died')} while fighting {who}"


def bold(name):
    escaped = _MARKDOWN.sub(r"\\\1", str(name))
    return "**" + escaped + "**"


def duration(seconds):
    minutes = int(seconds // 60)
    if minutes < 1:
        return "under a minute"
    hours, minutes = divmod(minutes, 60)
    if hours == 0:
        return f"{minutes} min"
    return f"{hours} h {minutes} min" if minutes else f"{hours} h"


def _days(value):
    return f"{value} day{'' if value == 1 else 's'}"


def render_report(report, at):
    """A gameplay report to an Announcement, or None when it should stay quiet."""
    event = report.get("event")
    name = bold(report.get("name"))
    hardcore = report.get("mode") == "hardcore"
    key = f"{event}:{report.get('name')}:{at}"
    if event == "death":
        phrase = death_phrase(report)
        if report.get("outcome") == "retire_and_restart":
            days = report.get("hardcoreDays")
            streak = f" after {_days(days)}" if isinstance(days, int) else ""
            text = f"☠️ {name} {phrase}. Their Hardcore run is over{streak}; fresh islands await."
        else:
            day = report.get("islandDay")
            when = f" on Island Day {day}" if isinstance(day, int) else ""
            text = f"💀 {name} {phrase}{when}."
        return Announcement(key, text, at)
    if event == "milestone":
        title = str(report.get("title") or report.get("id") or "reached a milestone")
        mark = "☠️ " if hardcore else ""
        return Announcement(key, f"🏆 {mark}{name} {title[:1].lower()}{title[1:]}", at)
    if event == "mode" and hardcore:
        day = report.get("islandDay")
        when = f" on Island Day {day}" if isinstance(day, int) else ""
        return Announcement(key, f"☠️ {name} went **Hardcore**{when}. One life, no way back.", at)
    if event == "generator_tier":
        if report.get("tier") == 5:
            tier_name = str(report.get("tierName") or "top")
            return Announcement(key, f"⛏️ {name} upgraded their ore generator to the top tier, **{tier_name}**. Diamonds incoming.", at)
        return None
    if event == "achievement":
        # Bronze and Silver stay in the game; Gold goes to Discord (Gumdum, 2026-12-06). Several
        # can arrive at once, so each keeps its own key.
        if report.get("medal") != "gold":
            return None
        title = str(report.get("title") or report.get("id") or "an achievement")
        return Announcement(f"{key}:{report.get('id')}", f"🥇 {name} earned the Gold achievement **{title}**.", at)
    if event == "run_start":
        if hardcore:
            return Announcement(key, f"🏝️ {name} started a **Hardcore** run. Good luck up there.", at)
        if isinstance(report.get("run"), int) and report["run"] > 1:
            return Announcement(key, f"🏝️ {name} is starting over on fresh islands.", at)
        return None
    return None


# ---------------------------------------------------------------------------------------
# Discord
# ---------------------------------------------------------------------------------------

USER_AGENT = "DiscordBot (https://www.gumdum.com, 1.0)"


def log(text):
    print(f"skyblock_herald: {text}", flush=True)


def send(opener, request):
    """Sends one post. Returns None on success, else seconds to wait before retrying."""
    try:
        with opener(request, timeout=10) as response:
            return None if response.status < 300 else 30.0
    except urllib.error.HTTPError as error:
        if error.code == 429:
            try:
                return float(json.loads(error.read() or b"{}").get("retry_after", 5)) + 0.5
            except (ValueError, TypeError):
                return 5.0
        log(f"Discord refused an announcement (HTTP {error.code})")
        return 60.0
    except OSError:
        return 30.0


WEBHOOK_URL = re.compile(r"https://(?:discord|discordapp)\.com/api/webhooks/[0-9]{16,24}/[A-Za-z0-9_-]{30,100}")


class WebhookChannel:
    """Posts one message through a channel webhook under its own name (Gumdum, 2026-12-06: the
    posts read "Herald"; the bot account is shared with the SMP and Hardcore herald). The URL is a
    secret: it is never logged."""

    def __init__(self, url, name="Herald", opener=urllib.request.urlopen):
        if not WEBHOOK_URL.fullmatch(url or ""):
            raise ValueError("SKYBLOCK_HERALD_WEBHOOK_URL is not a Discord webhook URL")
        self.url = f"{url}?wait=true"
        self.name = (name or "Herald").strip()[:80] or "Herald"
        self.opener = opener

    def post(self, text, nonce, username=None):
        body = json.dumps({"content": text[:2000], "username": username or self.name, "allowed_mentions": {"parse": []}}).encode()
        request = urllib.request.Request(self.url, data=body, method="POST", headers={
            "Content-Type": "application/json", "User-Agent": USER_AGENT})
        return send(self.opener, request)

    def post_as(self, player, text, nonce):
        """A player's chat line under the player's own name. Discord refuses webhook names that
        contain "discord" or "clyde"; such a player is posted under this webhook's own name."""
        username = player if not _RESERVED_WEBHOOK_NAME.search(player) else None
        return self.post(text if username else f"{bold(player)}: {text}", nonce, username=username)


class DiscordChannel:
    """Posts one message as the bot. Returns None on success, else seconds to wait before retrying."""

    def __init__(self, token, channel_id, opener=urllib.request.urlopen):
        if not token or not re.fullmatch(r"[0-9]{16,24}", channel_id or ""):
            raise ValueError("DISCORD_BOT_TOKEN or SKYBLOCK_HERALD_CHANNEL_ID is missing or invalid")
        self.url = f"https://discord.com/api/v10/channels/{channel_id}/messages"
        self.token, self.opener = token, opener

    def post(self, text, nonce):
        body = json.dumps({"content": text[:2000], "nonce": nonce, "enforce_nonce": True,
                           "allowed_mentions": {"parse": []}}).encode()
        request = urllib.request.Request(self.url, data=body, method="POST", headers={
            "Authorization": f"Bot {self.token}", "Content-Type": "application/json", "User-Agent": USER_AGENT})
        return send(self.opener, request)

    def post_as(self, player, text, nonce):
        return self.post(f"{bold(player)}: {text}", nonce)


class LogChannel:
    def post(self, text, nonce):
        log(f"dry run: {text}")
        return None

    def post_as(self, player, text, nonce):
        return self.post(f"{player}: {text}", nonce)


# ---------------------------------------------------------------------------------------
# Chat bridge: Discord #skyblock <-> in-game chat (Gumdum, 2026-12-08)
# ---------------------------------------------------------------------------------------

DISCORD_API = "https://discord.com/api/v10"
DISCORD_EPOCH_MS = 1420070400000
CHAT_POLL_EVERY = 2.0
CHAT_STALE_AFTER = 60       # a Discord line older than this is never shown in the game
CHAT_TO_GAME_MAX = 200      # characters of a Discord line shown in the game
CHAT_NAME_MAX = 32
CHAT_TO_DISCORD_MAX = 1900
CHAT_MESSAGE_TYPES = {0, 19}  # ordinary messages and replies; joins, pins and the like stay out
_RESERVED_WEBHOOK_NAME = re.compile(r"discord|clyde", re.IGNORECASE)
_CONTROL = re.compile(r"[\x00-\x1f\x7f-\x9f\u2028\u2029]")
_COLOUR_CODE = re.compile(r"§.?", re.DOTALL)
_USER_MENTION = re.compile(r"<@!?([0-9]{1,24})>")
_ROLE_MENTION = re.compile(r"<@&[0-9]{1,24}>")
_CHANNEL_MENTION = re.compile(r"<#[0-9]{1,24}>")
_CUSTOM_EMOJI = re.compile(r"<a?:(\w{1,32}):[0-9]{1,24}>")
_TIMESTAMP = re.compile(r"<t:(-?[0-9]{1,13})(?::[tTdDfFR])?>")


def plain(text, limit):
    """One line of plain text: no control characters, no Minecraft colour codes, single spaces,
    at most `limit` characters."""
    text = _COLOUR_CODE.sub("", _CONTROL.sub(" ", str(text or "")))
    text = " ".join(text.split())
    return text if len(text) <= limit else text[:limit - 1].rstrip() + "…"


def snowflake_time(snowflake):
    return ((int(snowflake) >> 22) + DISCORD_EPOCH_MS) / 1000


def discord_name(user):
    if not isinstance(user, dict):
        return ""
    return plain(user.get("global_name") or user.get("username"), CHAT_NAME_MAX)


def discord_line_for_game(message):
    """A Discord message to (author, text) for the game, or None when it stays on Discord.
    Bots and webhooks (the herald's own posts among them) are never echoed back."""
    if not isinstance(message, dict) or message.get("webhook_id") or message.get("type", 0) not in CHAT_MESSAGE_TYPES:
        return None
    author = message.get("author")
    if not isinstance(author, dict) or author.get("bot") or author.get("system"):
        return None
    name = discord_name(author)
    if not name:
        return None
    names = {str(user.get("id")): discord_name(user) for user in message.get("mentions") or [] if isinstance(user, dict)}
    text = str(message.get("content") or "")
    text = _USER_MENTION.sub(lambda found: "@" + (names.get(found[1]) or "someone"), text)
    text = _ROLE_MENTION.sub("@role", text)
    text = _CHANNEL_MENTION.sub("#channel", text)
    text = _CUSTOM_EMOJI.sub(lambda found: f":{found[1]}:", text)
    text = _TIMESTAMP.sub(lambda found: time.strftime("%Y-%m-%d %H:%M UTC", time.gmtime(int(found[1]))), text)
    extras = []
    for attachment in message.get("attachments") or []:
        kind = str(attachment.get("content_type", "")) if isinstance(attachment, dict) else ""
        extras.append("[image]" if kind.startswith("image/") else "[file]")
    if message.get("sticker_items"):
        extras.append("[sticker]")
    text = plain(" ".join([text, *extras]), CHAT_TO_GAME_MAX)
    return (name, text) if text else None


def discord_text_from_game(message):
    """A player's chat line as Discord text: one line, markdown shown as typed."""
    return _MARKDOWN.sub(r"\\\1", plain(message, CHAT_TO_DISCORD_MAX))


class DiscordInbox:
    """Reads new messages in one channel through the bot (REST, every CHAT_POLL_EVERY seconds).
    The first read only finds where the channel is now; earlier messages are never relayed.
    Reading message text needs the bot's Message Content intent."""

    def __init__(self, token, channel_id, opener=urllib.request.urlopen):
        if not token or not re.fullmatch(r"[0-9]{16,24}", channel_id or ""):
            raise ValueError("DISCORD_BOT_TOKEN or SKYBLOCK_HERALD_CHAT_CHANNEL_ID is missing or invalid")
        self.url = f"{DISCORD_API}/channels/{channel_id}/messages"
        self.token, self.opener = token, opener
        self.after, self.primed, self.refused = None, False, None

    def poll(self):
        """(messages oldest first, seconds until the next poll)."""
        query = "?limit=1" if not self.primed else (f"?after={self.after}&limit=50" if self.after else "?limit=50")
        request = urllib.request.Request(self.url + query, method="GET", headers={
            "Authorization": f"Bot {self.token}", "User-Agent": USER_AGENT})
        try:
            with self.opener(request, timeout=10) as response:
                data = json.loads(response.read() or b"[]")
        except urllib.error.HTTPError as error:
            if error.code == 429:
                try:
                    return [], float(json.loads(error.read() or b"{}").get("retry_after", 5)) + 0.5
                except (ValueError, TypeError):
                    return [], 5.0
            if self.refused != error.code:
                self.refused = error.code
                log(f"Discord refused reading the chat channel (HTTP {error.code})")
            return [], 60.0
        except (OSError, ValueError):
            return [], 10.0
        self.refused = None
        messages = sorted((m for m in data if isinstance(m, dict) and str(m.get("id", "")).isdigit()) if isinstance(data, list) else [],
                          key=lambda m: int(m["id"]))
        if messages:
            self.after = messages[-1]["id"]
        if not self.primed:
            self.primed = True
            return [], CHAT_POLL_EVERY
        return messages, CHAT_POLL_EVERY


class SayHelper:
    """Hands one Discord line to the root say helper (skyblock_say.py) over its Unix socket. The
    helper cleans the line again and builds the only console command it sends; the herald never
    chooses a command."""

    def __init__(self, path):
        self.path = path

    def say(self, name, text):
        payload = (json.dumps({"name": name, "text": text}, ensure_ascii=True) + "\n").encode()
        try:
            with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as connection:
                connection.settimeout(10)
                connection.connect(self.path)
                connection.sendall(payload)
                connection.shutdown(socket.SHUT_WR)
                return connection.recv(64).startswith(b"ok")
        except OSError as error:
            log(f"could not reach the say helper ({error.__class__.__name__})")
            return False


class LogSay:
    def say(self, name, text):
        log(f"dry run, in game: [{name} discord] {text}")
        return True


@dataclass(frozen=True)
class ChatLine:
    key: str
    player: str
    text: str
    at: float


class ChatBridge:
    """Players' chat goes to `channel` under each player's name; new Discord messages from
    `inbox` are shown in the game through `say`, only while someone is online to read them (an
    empty server answers every line with a console error)."""

    def __init__(self, inbox, say, channel):
        self.inbox, self.say, self.channel = inbox, say, channel
        self.outbox = deque()
        self.retry_at, self.next_poll = 0.0, 0.0

    def from_game(self, player, message, at):
        text = discord_text_from_game(message)
        if not text:
            return
        self.outbox.append(ChatLine(f"chat:{player}:{at}:{text}", player, text, at))
        while len(self.outbox) > OUTBOX_LIMIT:
            self.outbox.popleft()
            log("chat outbox full, dropped a line")

    def tick(self, now, anyone_online):
        if self.inbox is not None and now >= self.next_poll:
            messages, wait = self.inbox.poll()
            self.next_poll = now + wait
            for message in messages:
                line = discord_line_for_game(message)
                if line and anyone_online and now - snowflake_time(message["id"]) <= CHAT_STALE_AFTER:
                    self.say.say(*line)
        while self.channel is not None and self.outbox and now >= self.retry_at:
            line = self.outbox[0]
            if now - line.at > STALE_AFTER:
                self.outbox.popleft()
                continue
            wait = self.channel.post_as(line.player, line.text, hashlib.sha256(line.key.encode()).hexdigest()[:25])
            if wait is not None:
                self.retry_at = now + wait
                break
            self.outbox.popleft()


# ---------------------------------------------------------------------------------------
# The herald loop
# ---------------------------------------------------------------------------------------

STALE_AFTER = 15 * 60
OUTBOX_LIMIT = 100


class Herald:
    """`quiet_before`: events older than this (replayed from before the herald started) update who
    is online but are never announced. `live` and `live_file` are optional."""

    def __init__(self, ledger, channel, unit, clock=time.time, live=None, live_file=None, quiet_before=0.0, chat=None, players=None):
        self.ledger, self.channel, self.unit, self.clock = ledger, channel, unit, clock
        self.live, self.live_file, self.quiet_before, self.chat = live, live_file, quiet_before, chat
        self.players = players
        self.deduper = Deduper()
        self.outbox = deque()
        self.retry_at = 0.0
        self.live_dirty, self.live_written = True, 0.0

    def caught_up(self):
        if self.live is not None and not self.live.caught_up:
            self.live.caught_up = True
            self.live_dirty = True

    def observe(self, entry):
        if not isinstance(entry, dict) or not self.deduper.first_time(entry.get("MESSAGE", "")):
            return
        event = parse_entry(entry, self.unit)
        if event is None:
            return
        if self.players is not None:
            self.note_players(event)
        if event.kind == "sheet":
            return
        if self.live is not None and self.live.apply(event):
            self.live_dirty = True
        if event.kind == "connected":
            self.queue(self.ledger.connected(event.player, event.at))
        elif event.kind == "disconnected":
            self.queue(self.ledger.disconnected(event.player, event.at))
        elif event.kind == "down":
            self.queue(self.ledger.server_down(event.at))
        elif event.kind == "started":
            self.queue(self.ledger.server_started(event.at))
        elif event.kind == "report" and event.report.get("event") == "chat":
            if self.chat is not None and event.at >= self.quiet_before:
                self.chat.from_game(event.player, event.report.get("message"), event.at)
        elif event.kind == "report":
            announcement = render_report(event.report, event.at)
            if announcement:
                self.queue([announcement])

    def note_players(self, event):
        sheets = self.players.sheets
        if event.kind == "sheet":
            if sheets.apply_sheet(event.report, event.at):
                self.players.touch()
        elif event.kind in ("connected", "disconnected") and event.player not in TEST_PLAYER_NAMES:
            sheets.connected(event.player, event.at)
            self.players.touch()
        elif event.kind in ("down", "started") and self.live is not None:
            # Whoever was on until the server stopped was last seen then.
            for player in self.live.present:
                sheets.connected(player, event.at)
            self.players.touch()

    def queue(self, announcements):
        for announcement in announcements:
            if announcement.at < self.quiet_before:
                continue
            self.outbox.append(announcement)
            while len(self.outbox) > OUTBOX_LIMIT:
                dropped = self.outbox.popleft()
                log(f"outbox full, dropped: {dropped.text}")

    def tick(self):
        now = self.clock()
        self.publish_live(now)
        self.publish_players(now)
        if self.chat is not None:
            self.chat.tick(now, self.live.server_up and bool(self.live.present) if self.live is not None else True)
        self.queue(self.ledger.due(now))
        while self.outbox and now >= self.retry_at:
            announcement = self.outbox[0]
            if now - announcement.at > STALE_AFTER:
                self.outbox.popleft()
                log(f"stale, not posted: {announcement.text}")
                continue
            nonce = hashlib.sha256(announcement.key.encode()).hexdigest()[:25]
            wait = self.channel.post(announcement.text, nonce)
            if wait is not None:
                self.retry_at = now + wait
                break
            self.outbox.popleft()

    def publish_live(self, now):
        if self.live is None or self.live_file is None:
            return
        if self.live_dirty or now - self.live_written >= LIVE_EVERY:
            self.live_file.write(self.live.document(now))
            self.live_dirty, self.live_written = False, now


    def publish_players(self, now):
        # Only once the whole current server run has been read, so "online" is the truth.
        if self.players is None or self.live is None or not self.live.caught_up:
            return
        if self.players.due(now):
            online = set(self.live.present) if self.live.server_up else set()
            self.players.publish(now, online)


class JournalStream:
    """`journalctl --follow` for the unit, read without blocking past `timeout`. With `since`
    (epoch seconds) it first replays the journal from that moment, else it starts at the end."""

    def __init__(self, unit, since=None, popen=subprocess.Popen):
        start = f"--since=@{int(since)}" if since is not None else "--lines=0"
        self.process = popen(["journalctl", "--follow", start, "--output=json", f"--unit={unit}"],
                             stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        self.buffer = b""

    def read(self, timeout):
        ready, _, _ = select.select([self.process.stdout], [], [], timeout)
        if not ready:
            return []
        chunk = os.read(self.process.stdout.fileno(), 65536)
        if not chunk:
            raise RuntimeError("journal stream ended")
        self.buffer += chunk
        *lines, self.buffer = self.buffer.split(b"\n")
        entries = []
        for line in lines:
            try:
                entries.append(json.loads(line))
            except (json.JSONDecodeError, UnicodeDecodeError):
                continue
        return entries


def setting(name, default=None):
    value = os.environ.get(name, "").strip()
    return value if value else default


def active_since(unit, run=subprocess.run):
    """When the unit's current run began (epoch seconds), or None if it is not running."""
    try:
        result = run(["systemctl", "show", "--timestamp=unix", "-p", "ActiveState", "-p", "ActiveEnterTimestamp", unit],
                     capture_output=True, text=True, timeout=10)
    except (OSError, subprocess.SubprocessError):
        return None
    values = dict(line.split("=", 1) for line in result.stdout.splitlines() if "=" in line)
    started = values.get("ActiveEnterTimestamp", "")
    if values.get("ActiveState") != "active" or not re.fullmatch(r"@[0-9]+", started):
        return None
    return int(started[1:])


def live_path():
    explicit = setting("SKYBLOCK_HERALD_LIVE_FILE")
    if explicit:
        return explicit
    state = setting("STATE_DIRECTORY")
    return os.path.join(state.split(":")[0], "live.json") if state else None


def players_paths():
    explicit = setting("SKYBLOCK_HERALD_PLAYERS_FILE")
    state = setting("STATE_DIRECTORY")
    path = explicit or (os.path.join(state.split(":")[0], "players.json") if state else None)
    return (path, os.path.join(os.path.dirname(path) or ".", "players-state.json")) if path else (None, None)


def chat_bridge(dry_run):
    """The chat bridge from the settings, or None when neither half is set up."""
    webhook, channel_id = setting("SKYBLOCK_HERALD_CHAT_WEBHOOK_URL"), setting("SKYBLOCK_HERALD_CHAT_CHANNEL_ID")
    if not webhook and not channel_id:
        return None
    outgoing = (LogChannel() if dry_run else WebhookChannel(webhook, "Skyblock")) if webhook else None
    inbox = DiscordInbox(setting("DISCORD_BOT_TOKEN"), channel_id) if channel_id else None
    say = LogSay() if dry_run else SayHelper(setting("SKYBLOCK_HERALD_SAY_SOCKET", "/run/skyblock-say.sock"))
    return ChatBridge(inbox, say, outgoing)


def main():
    unit = setting("SKYBLOCK_HERALD_UNIT", "skyblock.service")
    grace = float(setting("SKYBLOCK_HERALD_GRACE_SECONDS", "120"))
    if setting("SKYBLOCK_HERALD_DRY_RUN", "0") == "1":
        channel = LogChannel()
    elif setting("SKYBLOCK_HERALD_WEBHOOK_URL"):
        channel = WebhookChannel(setting("SKYBLOCK_HERALD_WEBHOOK_URL"), setting("SKYBLOCK_HERALD_NAME", "Herald"))
    else:
        channel = DiscordChannel(setting("DISCORD_BOT_TOKEN"), setting("SKYBLOCK_HERALD_CHANNEL_ID"))
    chat = chat_bridge(dry_run=isinstance(channel, LogChannel))
    started_at = time.time()
    since = active_since(unit)
    path = live_path()
    players_path, state_path = players_paths()
    players, had_state = None, True
    if players_path:
        sheets, had_state = load_state(state_path)
        players = PlayersExporter(players_path, state_path, sheets, log=log)
    herald = Herald(PresenceLedger(grace), channel, unit, live=LiveRoster(server_up=since is not None),
                    live_file=LiveFile(path) if path else None, quiet_before=started_at, chat=chat, players=players)
    # Replay the current server run (a few seconds early, to include its start) so the herald
    # knows who is already online. Replayed events are never announced. The first time the players
    # file is kept, the whole journal is read instead, for when each player was last on.
    replay_from = None if since is None else since - 5
    if players is not None and not had_state:
        replay_from = 0
    stream = JournalStream(unit, since=replay_from)
    mode = 'dry run' if isinstance(channel, LogChannel) else (
        f"posting to Discord as {channel.name} by webhook" if isinstance(channel, WebhookChannel) else 'posting to Discord as the bot')
    log(f"following {unit} ({mode}"
        f"{', live file ' + path if path else ''}"
        f"{', players file ' + players_path if players_path else ''}"
        f"{', chat to Discord' if chat and chat.channel else ''}{', chat from Discord' if chat and chat.inbox else ''})")
    while True:
        entries = stream.read(1.0)
        for entry in entries:
            herald.observe(entry)
        if not entries:
            herald.caught_up()
        herald.tick()


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        sys.exit(0)

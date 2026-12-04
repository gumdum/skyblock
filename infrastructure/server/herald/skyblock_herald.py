#!/usr/bin/env python3
"""Skyblock Herald: posts Skyblock joins, leaves, deaths, milestones, and Hardcore moments to
Discord as the Herald bot.

It only reads the Skyblock server's journal. The game pack writes one structured line per
event (GUMDUM_SKYBLOCK_REPORT v=1 {json}); joins and leaves come from the server's own log
lines. A player who drops and returns within the grace window is not announced at all.

Environment:
    DISCORD_BOT_TOKEN              the Herald bot token
    SKYBLOCK_HERALD_CHANNEL_ID     Discord channel for announcements
    SKYBLOCK_HERALD_UNIT           systemd unit to follow (default skyblock.service)
    SKYBLOCK_HERALD_GRACE_SECONDS  quiet-reconnect window (default 120)
    SKYBLOCK_HERALD_DRY_RUN        1 logs announcements instead of posting them
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import select
import subprocess
import sys
import time
import urllib.error
import urllib.request
from collections import deque
from dataclasses import dataclass, field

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
    kind: str              # connected | disconnected | down | started | report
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
}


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
        phrase = DEATH_PHRASES.get(str(report.get("cause")), "died")
        if report.get("outcome") == "retire_and_restart":
            days = report.get("hardcoreDays")
            streak = f" after {_days(days)}" if isinstance(days, int) else ""
            text = f"☠️ {name} {phrase}. Their Hardcore run is over{streak}; a fresh archipelago awaits."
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
    if event == "run_start":
        if hardcore:
            return Announcement(key, f"🏝️ {name} started a **Hardcore** run. Good luck up there.", at)
        if isinstance(report.get("run"), int) and report["run"] > 1:
            return Announcement(key, f"🏝️ {name} is starting over on a fresh archipelago.", at)
        return None
    return None


# ---------------------------------------------------------------------------------------
# Discord
# ---------------------------------------------------------------------------------------

USER_AGENT = "DiscordBot (https://www.gumdum.com, 1.0)"


def log(text):
    print(f"skyblock_herald: {text}", flush=True)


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
        try:
            with self.opener(request, timeout=10) as response:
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


class LogChannel:
    def post(self, text, nonce):
        log(f"dry run: {text}")
        return None


# ---------------------------------------------------------------------------------------
# The herald loop
# ---------------------------------------------------------------------------------------

STALE_AFTER = 15 * 60
OUTBOX_LIMIT = 100


class Herald:
    def __init__(self, ledger, channel, unit, clock=time.time):
        self.ledger, self.channel, self.unit, self.clock = ledger, channel, unit, clock
        self.deduper = Deduper()
        self.outbox = deque()
        self.retry_at = 0.0

    def observe(self, entry):
        if not isinstance(entry, dict) or not self.deduper.first_time(entry.get("MESSAGE", "")):
            return
        event = parse_entry(entry, self.unit)
        if event is None:
            return
        if event.kind == "connected":
            self.queue(self.ledger.connected(event.player, event.at))
        elif event.kind == "disconnected":
            self.queue(self.ledger.disconnected(event.player, event.at))
        elif event.kind == "down":
            self.queue(self.ledger.server_down(event.at))
        elif event.kind == "started":
            self.queue(self.ledger.server_started(event.at))
        elif event.kind == "report":
            announcement = render_report(event.report, event.at)
            if announcement:
                self.queue([announcement])

    def queue(self, announcements):
        for announcement in announcements:
            self.outbox.append(announcement)
            while len(self.outbox) > OUTBOX_LIMIT:
                dropped = self.outbox.popleft()
                log(f"outbox full, dropped: {dropped.text}")

    def tick(self):
        now = self.clock()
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


class JournalStream:
    """`journalctl --follow` for the unit, read without blocking past `timeout`."""

    def __init__(self, unit, popen=subprocess.Popen):
        self.process = popen(["journalctl", "--follow", "--lines=0", "--output=json", f"--unit={unit}"],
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


def main():
    unit = setting("SKYBLOCK_HERALD_UNIT", "skyblock.service")
    grace = float(setting("SKYBLOCK_HERALD_GRACE_SECONDS", "120"))
    if setting("SKYBLOCK_HERALD_DRY_RUN", "0") == "1":
        channel = LogChannel()
    else:
        channel = DiscordChannel(setting("DISCORD_BOT_TOKEN"), setting("SKYBLOCK_HERALD_CHANNEL_ID"))
    herald = Herald(PresenceLedger(grace), channel, unit)
    stream = JournalStream(unit)
    log(f"following {unit} ({'dry run' if isinstance(channel, LogChannel) else 'posting to Discord'})")
    while True:
        for entry in stream.read(1.0):
            herald.observe(entry)
        herald.tick()


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        sys.exit(0)

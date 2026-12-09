"""Skyblock players file for the gumdum.com Skyblock pages (contract skyblock-players-v1).

The add-ons cannot write files, and Bedrock keeps each add-on's saved data private, so every add-on
writes its own part of each player's score sheet to the server log as a report line:

    GUMDUM_SKYBLOCK_REPORT v=1 {"event":"sheet","part":"main","id":"-4294967295","name":"Pat",...}

The Skyblock Herald already follows that log, so it joins the parts here by player id, adds who is
online and when each player was last seen (from the server's own join and leave lines), and writes
players.json atomically. The player id never leaves the Herald: the file names players only by
gamertag. What the Herald has heard is kept in a private state file, so offline players' sheets
survive a restart of the Herald or the server.

The website's importer rejects the whole file if any field is off-contract, so every player is
checked against the contract before it is written; a player that fails is left out and logged by
field position only.
"""

from __future__ import annotations

import calendar
import json
import os
import re
import time

PLAYERS_SCHEMA = "skyblock-players-v1"
PARTS = ("main", "challenges", "achievements", "generator", "team")
WRITE_EVERY = 5 * 60        # at least this often (the contract: every 5 minutes while anyone is online)
WRITE_GAP = 5               # at most this often, so a startup sweep is one write, not hundreds
STATE_EVERY = 60
MAX_PLAYERS = 5000
MAX_BYTES = 4 * 1024 * 1024
MAX_COUNT = 1_000_000
LATEST = 5
SLOTS = ("head", "chest", "legs", "feet", "mainhand", "offhand")
HIDDEN_TEAM_NAME = "Island Team"
_MIN_YEAR_EPOCH = 946684800       # 2000-01-01T00:00:00Z
_MAX_YEAR_EPOCH = 4133980799      # 2100-12-31T23:59:59Z


def stamp(epoch):
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(epoch))


def _phrase(value, limit=64):
    """A name or phrase as the contract allows it, or None."""
    if not isinstance(value, str):
        return None
    return value if 0 < len(value) <= limit and value.isprintable() and value == value.strip() else None


def _count(value, low=0, high=MAX_COUNT):
    return value if isinstance(value, int) and not isinstance(value, bool) and low <= value <= high else None


def _epoch(value, scale=1.0):
    """A time from a report (seconds, or milliseconds with scale 1000) in the contract's years."""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    seconds = value / scale
    return seconds if _MIN_YEAR_EPOCH <= seconds <= _MAX_YEAR_EPOCH else None


class ContractError(ValueError):
    """A value off the contract, named by its field position only (never its contents)."""


def _require(condition, where):
    if not condition:
        raise ContractError(where)


# ---------------------------------------------------------------------------------------
# What the Herald has heard
# ---------------------------------------------------------------------------------------

class PlayerSheets:
    """Each player's parts by player id, and when each gamertag was last seen on the server."""

    def __init__(self):
        self.parts = {}       # player id -> part -> {"at": epoch, "fields": {...}}
        self.seen = {}        # gamertag (lowercase) -> epoch last seen on the server
        self.templates = {}   # part -> the totals any player's part last carried
        self.changed = False

    # -- what comes in ------------------------------------------------------------------

    def apply_sheet(self, report, at):
        part, player_id = report.get("part"), report.get("id")
        if part not in PARTS or not _phrase(player_id):
            return False
        fields = {key: value for key, value in report.items() if key not in ("event", "part", "id")}
        parts = self.parts.setdefault(player_id, {})
        if part == "main":
            fields = self._merge_main(parts.get("main"), fields, at)
        parts[part] = {"at": at, "fields": fields}
        self._learn(part, fields)
        self.changed = True
        return True

    @staticmethod
    def _merge_main(previous, fields, at):
        if fields.get("hidden") is True:
            # Nothing about a hidden player is kept beyond their name, not even their last gear.
            return {"name": fields.get("name"), "hidden": True}
        old = previous["fields"] if previous else {}
        merged = dict(fields)
        if fields.get("seen_now") is True:
            merged["seen_at"] = at
        elif "seen_at" in old:
            merged["seen_at"] = old["seen_at"]
        if "gear" in fields:
            merged["gear_at"] = at
        else:
            # Offline reports carry no level or gear: keep what was saved while they were online.
            for key in ("gear", "gear_at", "xp_level"):
                if key in old:
                    merged[key] = old[key]
        return merged

    def _learn(self, part, fields):
        if part == "challenges" and isinstance(fields.get("challenges"), dict):
            self.templates[part] = {"total": fields["challenges"].get("total")}
        elif part == "achievements" and isinstance(fields.get("achievements"), dict):
            achievements, expeditions = fields["achievements"], fields.get("expeditions") or {}
            self.templates[part] = {
                "skyblock": (achievements.get("skyblock") or {}).get("total"),
                "minecraft": (achievements.get("minecraft") or {}).get("total"),
                "expeditions": expeditions.get("total"),
            }
        elif part == "generator" and isinstance(fields.get("base"), dict):
            self.templates[part] = {"base": fields["base"]}

    def connected(self, name, at):
        self._saw(name, at)

    def disconnected(self, name, at):
        self._saw(name, at)

    def _saw(self, name, at):
        if _phrase(name) and at >= self.seen.get(name.lower(), 0):
            self.seen[name.lower()] = at
            self.changed = True

    # -- the state file -----------------------------------------------------------------

    def to_state(self):
        return {"version": 1, "parts": self.parts, "seen": self.seen, "templates": self.templates}

    @classmethod
    def from_state(cls, state):
        sheets = cls()
        if isinstance(state, dict) and state.get("version") == 1:
            sheets.parts = state.get("parts") if isinstance(state.get("parts"), dict) else {}
            sheets.seen = state.get("seen") if isinstance(state.get("seen"), dict) else {}
            sheets.templates = state.get("templates") if isinstance(state.get("templates"), dict) else {}
        return sheets

    # -- the document -------------------------------------------------------------------

    def document(self, now, online):
        """The players document at `now`. `online` is the set of gamertags on the server (any case)."""
        online = {name.lower() for name in online}
        owners = {}
        for player_id, parts in self.parts.items():
            main = (parts.get("main") or {}).get("fields") or {}
            name = _phrase(main.get("name"))
            if name:
                owners[player_id] = (name, main.get("hidden") is True, parts["main"]["at"])
        # One entry per gamertag, ignoring case: the newest main part wins (a renamed account).
        newest = {}
        for player_id, (name, _, at) in owners.items():
            key = name.lower()
            if key not in newest or at > owners[newest[key]][2]:
                newest[key] = player_id
        hidden = {owners[player_id][0].lower() for player_id in newest.values() if owners[player_id][1]}
        players, skipped = [], []
        for key in sorted(newest):
            player_id = newest[key]
            name, is_hidden, _ = owners[player_id]
            if is_hidden:
                players.append({"gamertag": name, "hidden": True})
                continue
            player = self._player(player_id, name, now, key in online, owners, hidden)
            if player is None:
                continue
            try:
                check_player(player, now, int(now))
            except ContractError as error:
                skipped.append(f"{name} (off-contract at {error or 'the player'})")
                continue
            players.append(player)
        if len(players) > MAX_PLAYERS:
            players.sort(key=lambda entry: entry.get("last_seen_at", ""), reverse=True)
            players = sorted(players[:MAX_PLAYERS], key=lambda entry: entry["gamertag"].lower())
        document = {"schema_version": PLAYERS_SCHEMA, "generated_at": stamp(now), "players": players}
        check_document(document, now)
        return document, skipped

    def _player(self, player_id, name, now, is_online, owners, hidden):
        parts = self.parts.get(player_id, {})
        main = parts["main"]["fields"]
        mode = main.get("mode")
        runs = _count(main.get("runs"), 1)
        if mode not in ("survival", "hardcore") or runs is None:
            return None     # never picked a mode: not on the website yet
        last_seen = self._last_seen(name, main, parts, now, is_online)
        if last_seen is None:
            return None     # never seen by anyone: no honest "last seen" to show
        challenges = self._part(parts, "challenges", now)
        achievements = self._part(parts, "achievements", now)
        generator = self._part(parts, "generator", now)
        if challenges is None or achievements is None or generator is None:
            return None     # an add-on has not reported yet, and no other player taught its totals
        played_days = main.get("played_days")
        best = main.get("best_hardcore_days")
        if mode == "hardcore" and isinstance(best, int) and isinstance(played_days, int):
            best = max(best, played_days)
        gear_at = _epoch(main.get("gear_at"))
        gear = main.get("gear") if gear_at is not None and isinstance(main.get("gear"), dict) else None
        return {
            "gamertag": name,
            "hidden": False,
            "mode": mode,
            "online": is_online,
            "last_seen_at": stamp(last_seen),
            "rank": challenges["rank"],
            "xp_level": main.get("xp_level", 0),
            "team": self._team(player_id, parts, owners, hidden),
            "played_days": played_days,
            "runs": runs,
            "hardcore_deaths": main.get("hardcore_deaths"),
            "start_overs": main.get("start_overs"),
            "achievements": achievements["achievements"],
            "generator": generator["generator"],
            "expeditions": achievements["expeditions"],
            "challenges": challenges["challenges"],
            "milestones": main.get("milestones"),
            "islands": main.get("islands"),
            "best_hardcore_days": best,
            "daily_streak": challenges["daily_streak"],
            "gear_seen_at": stamp(min(gear_at, now)) if gear is not None else None,
            "gear": {slot: gear.get(slot) for slot in SLOTS} if gear is not None else {slot: None for slot in SLOTS},
        }

    def _last_seen(self, name, main, parts, now, is_online):
        if is_online:
            return now
        candidates = [
            self.seen.get(name.lower()),
            _epoch(main.get("seen_at")),
            _epoch(main.get("last_seen_at"), 1000),
        ]
        latest = (((parts.get("achievements") or {}).get("fields") or {}).get("achievements") or {}).get("latest") or []
        candidates += [_epoch(entry.get("earned_at"), 1000) for entry in latest if isinstance(entry, dict)]
        known = [value for value in candidates if isinstance(value, (int, float)) and value >= _MIN_YEAR_EPOCH]
        return min(max(known), now) if known else None

    def _part(self, parts, part, now):
        """A companion's part as the contract shapes it, or its empty form from learned totals."""
        fields = (parts.get(part) or {}).get("fields")
        template = self.templates.get(part) or {}
        if part == "challenges":
            if fields:
                return {"rank": fields.get("rank"), "challenges": fields.get("challenges"), "daily_streak": fields.get("daily_streak")}
            if template.get("total") is None:
                return None
            return {"rank": {"tier": 0, "title": None}, "challenges": {"completed": 0, "total": template["total"]}, "daily_streak": 0}
        if part == "achievements":
            if fields:
                achievements = dict(fields.get("achievements") or {})
                achievements["latest"] = [
                    {"name": entry.get("name"), "category": entry.get("category"), "medal": entry.get("medal"),
                     "earned_at": stamp(min(_epoch(entry.get("earned_at"), 1000), now))}
                    for entry in (achievements.get("latest") or [])[:LATEST]
                    if isinstance(entry, dict) and _epoch(entry.get("earned_at"), 1000) is not None
                ][:max(0, achievements.get("earned") or 0)]
                return {"achievements": achievements, "expeditions": fields.get("expeditions")}
            if None in (template.get("skyblock"), template.get("minecraft"), template.get("expeditions")):
                return None
            return {
                "achievements": {
                    "earned": 0, "total": template["skyblock"] + template["minecraft"],
                    "skyblock": {"earned": 0, "total": template["skyblock"]},
                    "minecraft": {"earned": 0, "total": template["minecraft"]},
                    "latest": [],
                },
                "expeditions": {"cleared": 0, "total": template["expeditions"]},
            }
        if part == "generator":
            if fields:
                return {"generator": fields.get("generator")}
            return {"generator": template["base"]} if template.get("base") else None
        return None

    def _team(self, player_id, parts, owners, hidden):
        team = ((parts.get("team") or {}).get("fields") or {}).get("team")
        if not isinstance(team, dict):
            return None
        owner_id = team.get("owner_id")
        owner = owners.get(owner_id)
        owner_name = owner[0] if owner else _phrase(team.get("owner_name"))
        name = f"{owner_name}'s Team" if owner_name and not (owner and owner[1]) else HIDDEN_TEAM_NAME
        # A team's name never carries a hidden player's gamertag (the contract's rule).
        if len(name) > 64 or any(gamertag in name.lower() for gamertag in hidden):
            name = HIDDEN_TEAM_NAME
        return {"name": name, "role": team.get("role"), "size": team.get("size")}


# ---------------------------------------------------------------------------------------
# The contract, field by field
# ---------------------------------------------------------------------------------------

_ITEM_ID = re.compile(r"[a-z0-9_.-]+:[a-z0-9_./-]+")

_VISIBLE_KEYS = {
    "gamertag", "hidden", "mode", "online", "last_seen_at", "rank", "xp_level", "team", "played_days", "runs",
    "hardcore_deaths", "start_overs", "achievements", "generator", "expeditions", "challenges", "milestones",
    "islands", "best_hardcore_days", "daily_streak", "gear_seen_at", "gear",
}


def _timestamp(value, where, now, slack=30):
    _require(isinstance(value, str) and value.endswith("Z") and len(value) == 20, where)
    try:
        epoch = calendar.timegm(time.strptime(value, "%Y-%m-%dT%H:%M:%SZ"))
    except ValueError:
        raise ContractError(where) from None
    _require(_MIN_YEAR_EPOCH <= epoch <= _MAX_YEAR_EPOCH and epoch <= now + slack, where)
    return epoch


def _keys(value, keys, where):
    _require(isinstance(value, dict) and set(value) == set(keys), where)


def _whole(value, where, low=0, high=MAX_COUNT):
    _require(_count(value, low, high) is not None, where)


def _progress(value, where, done, total_low=1):
    _keys(value, (done, "total"), where)
    _whole(value["total"], f"{where}.total", total_low, 1000)
    _whole(value[done], f"{where}.{done}", 0, value["total"])


def _item(value, where):
    if value is None:
        return
    _keys(value, ("id", "name", "count", "enchantments", "durability"), where)
    item_id = value["id"]
    _require(isinstance(item_id, str) and len(item_id) <= 128 and _ITEM_ID.fullmatch(item_id) is not None, f"{where}.id")
    _require(_phrase(value["name"]) is not None, f"{where}.name")
    _whole(value["count"], f"{where}.count", 1, 255)
    _require(isinstance(value["enchantments"], list) and len(value["enchantments"]) <= 16, f"{where}.enchantments")
    for index, entry in enumerate(value["enchantments"]):
        _keys(entry, ("name", "level"), f"{where}.enchantments[{index}]")
        _require(_phrase(entry["name"]) is not None, f"{where}.enchantments[{index}].name")
        _whole(entry["level"], f"{where}.enchantments[{index}].level", 1, 255)
    durability = value["durability"]
    if durability is not None:
        _keys(durability, ("remaining", "max"), f"{where}.durability")
        _whole(durability["max"], f"{where}.durability.max", 1, 100_000)
        _whole(durability["remaining"], f"{where}.durability.remaining", 0, durability["max"])


def check_player(player, now, generated):
    """Raises ContractError naming the first field off the contract."""
    _require(isinstance(player, dict), "")
    _require(_phrase(player.get("gamertag")) is not None, "gamertag")
    if player.get("hidden") is True:
        _keys(player, ("gamertag", "hidden"), "hidden")
        return
    _keys(player, _VISIBLE_KEYS, "")
    _require(player["hidden"] is False, "hidden")
    _require(player["mode"] in ("survival", "hardcore"), "mode")
    _require(isinstance(player["online"], bool), "online")
    seen = _timestamp(player["last_seen_at"], "last_seen_at", generated, 0)
    _require(not player["online"] or seen == generated, "last_seen_at")
    rank = player["rank"]
    _keys(rank, ("tier", "title"), "rank")
    _whole(rank["tier"], "rank.tier", 0, 16)
    _require(rank["title"] is None if rank["tier"] == 0 else _phrase(rank["title"]) is not None, "rank.title")
    _whole(player["xp_level"], "xp_level")
    team = player["team"]
    if team is not None:
        _keys(team, ("name", "role", "size"), "team")
        _require(_phrase(team["name"]) is not None, "team.name")
        _require(team["role"] in ("owner", "co_owner", "member"), "team.role")
        _whole(team["size"], "team.size", 1, 16)
    for key in ("played_days", "hardcore_deaths", "start_overs", "best_hardcore_days", "daily_streak"):
        _whole(player[key], key)
    _whole(player["runs"], "runs", 1)
    if player["mode"] == "hardcore":
        _require(player["best_hardcore_days"] >= player["played_days"], "best_hardcore_days")
    achievements = player["achievements"]
    _keys(achievements, ("earned", "total", "skyblock", "minecraft", "latest"), "achievements")
    _whole(achievements["total"], "achievements.total", 1, 1000)
    _whole(achievements["earned"], "achievements.earned", 0, achievements["total"])
    for group in ("skyblock", "minecraft"):
        _progress(achievements[group], f"achievements.{group}", "earned", 0)
    _require(achievements["skyblock"]["earned"] + achievements["minecraft"]["earned"] == achievements["earned"], "achievements.earned")
    _require(achievements["skyblock"]["total"] + achievements["minecraft"]["total"] == achievements["total"], "achievements.total")
    latest = achievements["latest"]
    _require(isinstance(latest, list) and len(latest) <= min(LATEST, achievements["earned"]), "achievements.latest")
    for index, entry in enumerate(latest):
        where = f"achievements.latest[{index}]"
        _keys(entry, ("name", "category", "medal", "earned_at"), where)
        _require(_phrase(entry["name"]) is not None, f"{where}.name")
        _require(entry["category"] in ("skyblock", "minecraft"), f"{where}.category")
        _require(entry["medal"] in ("bronze", "silver", "gold"), f"{where}.medal")
        _timestamp(entry["earned_at"], f"{where}.earned_at", generated)
    generator = player["generator"]
    _keys(generator, ("tier", "name"), "generator")
    _whole(generator["tier"], "generator.tier", 1, 16)
    _require(_phrase(generator["name"]) is not None, "generator.name")
    _progress(player["expeditions"], "expeditions", "cleared")
    _progress(player["challenges"], "challenges", "completed")
    _progress(player["milestones"], "milestones", "earned")
    _progress(player["islands"], "islands", "reached")
    gear = player["gear"]
    _keys(gear, SLOTS, "gear")
    if player["gear_seen_at"] is None:
        _require(all(gear[slot] is None for slot in SLOTS), "gear")
    else:
        _timestamp(player["gear_seen_at"], "gear_seen_at", generated)
    for slot in SLOTS:
        _item(gear[slot], f"gear.{slot}")


def check_document(document, now):
    _keys(document, ("schema_version", "generated_at", "players"), "")
    _require(document["schema_version"] == PLAYERS_SCHEMA, "schema_version")
    generated = _timestamp(document["generated_at"], "generated_at", now, 300)
    players = document["players"]
    _require(isinstance(players, list) and len(players) <= MAX_PLAYERS, "players")
    seen = set()
    for index, player in enumerate(players):
        try:
            check_player(player, now, generated)
        except ContractError as error:
            raise ContractError(f"players[{index}].{error}" if str(error) else f"players[{index}]") from None
        key = player["gamertag"].lower()
        _require(key not in seen, f"players[{index}].gamertag")
        seen.add(key)


# ---------------------------------------------------------------------------------------
# Writing the file
# ---------------------------------------------------------------------------------------

def write_atomically(path, data, mode):
    """Writes bytes to a temporary file in the same folder, then renames it over `path`."""
    directory = os.path.dirname(path) or "."
    temporary = os.path.join(directory, f".{os.path.basename(path)}.{os.getpid()}.tmp")
    try:
        with open(temporary, "wb") as stream:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        os.chmod(temporary, mode)
        os.replace(temporary, path)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


def load_state(path):
    try:
        with open(path, encoding="utf-8") as stream:
            return PlayerSheets.from_state(json.load(stream)), True
    except FileNotFoundError:
        return PlayerSheets(), False
    except (OSError, ValueError):
        return PlayerSheets(), True


class PlayersExporter:
    """Keeps the sheets, the state file (owner-only, mode 0600) and the players file (0644)."""

    def __init__(self, path, state_path, sheets=None, log=print):
        self.path, self.state_path, self.log = path, state_path, log
        self.sheets = sheets if sheets is not None else PlayerSheets()
        self.dirty = True
        self.written = 0.0
        self.state_saved = 0.0
        self.reported = set()

    def touch(self):
        self.dirty = True

    def due(self, now):
        return (self.dirty and now - self.written >= WRITE_GAP) or now - self.written >= WRITE_EVERY

    def publish(self, now, online):
        """Writes the players file (and the state, when it changed). `online`: gamertags on the server."""
        try:
            document, skipped = self.sheets.document(now, online)
        except ContractError as error:
            self.log(f"players file not written: off-contract at {error}")
            self.written = now
            return False
        for reason in skipped:
            if reason not in self.reported:
                self.reported.add(reason)
                self.log(f"players file: left out {reason}")
        data = (json.dumps(document, ensure_ascii=False, separators=(",", ":")) + "\n").encode("utf-8")
        if len(data) > MAX_BYTES:
            self.log(f"players file not written: {len(data)} bytes is over the {MAX_BYTES} limit")
            self.written = now
            return False
        try:
            write_atomically(self.path, data, 0o644)
        except OSError as error:
            self.log(f"could not write the players file ({error.__class__.__name__})")
            self.written = now
            return False
        self.dirty, self.written = False, now
        self.save_state(now)
        return True

    def save_state(self, now, force=False):
        if not self.state_path or not self.sheets.changed or (not force and now - self.state_saved < STATE_EVERY):
            return
        try:
            data = json.dumps(self.sheets.to_state(), ensure_ascii=False, separators=(",", ":")).encode("utf-8")
            write_atomically(self.state_path, data, 0o600)
            self.sheets.changed = False
            self.state_saved = now
        except OSError as error:
            self.log(f"could not save the players state ({error.__class__.__name__})")

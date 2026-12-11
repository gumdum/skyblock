#!/usr/bin/env python3
"""The island download exporter: turns Realm Book download codes into .mcworld files for gumdum.com.

It follows the server's log for the `island_download` and `island_download_cancel` report lines
of the gumdum_skyblock_downloads add-on, builds each code's file from the nightly copy the player
picked (skyblock_snapshot.py) with the download builder (island_export.py), and publishes the
skyblock-island-downloads-v1 document the website reads (the contract lives in gumdum/gumdum,
shared/data/contracts/skyblock-island-downloads.v1.json). The rules (one code per player, replace,
withdraw, the night's copy, the hour kept after expiry) are the game's own, in
domain/island-export/download-registry.js, asked through download-registry.mjs; the plan for a
build comes from download-plan.mjs.

Published, in SKYBLOCK_DOWNLOADS_OUT (readable by the website, never written by it):
    downloads.json      replaced atomically, within seconds of every change and every 4 minutes
    files/<random>.mcworld
    files/.<random>.building   a file being written, renamed to its name only when complete
Kept private, in SKYBLOCK_DOWNLOADS_STATE (0700):
    state.json          the list (code hashes only, never a plain code) and the log position

Make SKYBLOCK_DOWNLOADS_OUT and its files/ folder owned by the exporter's user with the website's
group and the setgid bit (2750): every file then takes the website's group as it is created, and
is written 0640, so the website can read it and nobody else can. Files are built inside files/ for
that reason, under a hidden temporary name.

The add-on (0.1.1 and later) writes only each code's SHA-256 to the log, as `codeSha256`; the
exporter never sees a plain code. A line that carries no valid hash is ignored, and any plain
`code` field is dropped unread, so a plain code is never written anywhere.

Run it as a long-running service under its own system user. Example unit:

    # gumdum-skyblock-downloads.service
    [Service]
    User=gumdum-skyblock-downloads
    SupplementaryGroups=systemd-journal
    EnvironmentFile=/path/to/skyblock-downloads.env
    ExecStart=/usr/bin/python3 -B /path/to/skyblock_downloads.py
    UMask=0027
    Restart=on-failure
    RestartSec=30
    NoNewPrivileges=true
    PrivateTmp=true
    ProtectHome=true
    ProtectSystem=strict
    ReadWritePaths=/var/lib/gumdum-skyblock-downloads /var/lib/gumdum-skyblock-downloads-state

Environment:
    SKYBLOCK_DOWNLOADS_UNIT        the server's systemd unit, whose journal has the report lines (required)
    SKYBLOCK_DOWNLOADS_SNAPSHOTS   the nightly copies' folder, absolute (required)
    SKYBLOCK_DOWNLOADS_LEVEL       the world's folder name inside each copy (required)
    SKYBLOCK_DOWNLOADS_OUT         the published folder, absolute (required)
    SKYBLOCK_DOWNLOADS_STATE       the private folder, absolute (required)
    SKYBLOCK_DOWNLOADS_NODE        the node command (optional, default node)
    SKYBLOCK_DOWNLOADS_POLL        seconds between looks at the log (optional, default 10)

Usage: skyblock_downloads.py [--once]   (--once looks, builds, and publishes once, then stops)
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import secrets
import stat
import subprocess
import sys
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Callable, Mapping

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import island_export  # noqa: E402
from skyblock_snapshot import NAME, STAMP, UNIT  # noqa: E402

REPORT_MARKER = "GUMDUM_SKYBLOCK_REPORT v=1 "
EVENTS = ("island_download", "island_download_cancel")
CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
CODE = re.compile(f"^[{CODE_ALPHABET}]{{8}}$")
HASH = re.compile(r"^[0-9a-f]{64}$")
FILE_NAME = re.compile(r"^[a-z0-9][a-z0-9-]{15,63}\.mcworld$")
BUILDING = re.compile(r"^\.[a-z0-9][a-z0-9-]{15,63}\.mcworld\.building(\.partial)?$")
FIRST_LOOK_SECONDS = 26 * 60 * 60  # with no saved position, read back past every live code
REPUBLISH_SECONDS = 240             # the contract asks for at least every 5 minutes
PUBLISHED_MODE = 0o640
MAX_FILE_BYTES = 1024 * 1024 * 1024


class ExporterError(RuntimeError):
    """The exporter cannot go on safely (bad settings, a symbolic link where a folder should be)."""


@dataclass(frozen=True)
class Settings:
    unit: str
    snapshots: Path
    level: str
    out: Path
    state: Path
    node: str
    poll: float


def settings_from(environment: Mapping[str, str]) -> Settings:
    def get(name: str) -> str:
        return str(environment.get(name, "")).strip()

    unit, level = get("SKYBLOCK_DOWNLOADS_UNIT"), get("SKYBLOCK_DOWNLOADS_LEVEL")
    if not UNIT.match(unit):
        raise ExporterError("SKYBLOCK_DOWNLOADS_UNIT must be a systemd .service name")
    if not NAME.match(level):
        raise ExporterError("SKYBLOCK_DOWNLOADS_LEVEL must be a plain folder name")
    paths = {}
    for name in ("SKYBLOCK_DOWNLOADS_SNAPSHOTS", "SKYBLOCK_DOWNLOADS_OUT", "SKYBLOCK_DOWNLOADS_STATE"):
        value = get(name)
        if not value or not os.path.isabs(value):
            raise ExporterError(f"{name} must be an absolute path")
        paths[name] = Path(value)
    try:
        poll = float(get("SKYBLOCK_DOWNLOADS_POLL") or 10)
    except ValueError as error:
        raise ExporterError("SKYBLOCK_DOWNLOADS_POLL must be a number of seconds") from error
    return Settings(unit, paths["SKYBLOCK_DOWNLOADS_SNAPSHOTS"], level, paths["SKYBLOCK_DOWNLOADS_OUT"],
                    paths["SKYBLOCK_DOWNLOADS_STATE"], get("SKYBLOCK_DOWNLOADS_NODE") or "node", max(1.0, min(poll, 60.0)))


# --- Codes ---

def code_sha256(code: object) -> str | None:
    """The contract's hash: SHA-256 of the code upper-cased without dashes or spaces. None if not a code.

    The add-on computes the same hash in game; this copy is for operators matching a code by hand."""
    normalized = re.sub(r"[\s-]", "", str(code or "")).upper()
    if not CODE.match(normalized):
        return None
    return hashlib.sha256(normalized.encode("ascii")).hexdigest()


def accepted(report: dict) -> dict | None:
    """A report line carrying its code's hash, without any plain code, or None if it is not usable."""
    digest = report.get("codeSha256")
    if report.get("event") not in EVENTS or not isinstance(digest, str) or not HASH.match(digest):
        return None
    return {key: value for key, value in report.items() if key != "code"}


# --- The server's log ---

class Journal:
    """The report lines in the server unit's journal, after a saved position."""

    def __init__(self, unit: str, run: Callable = subprocess.run):
        self.unit = unit
        self.run = run

    def read(self, cursor: str | None, now: float) -> tuple[list[dict], str | None]:
        start = [f"--after-cursor={cursor}"] if cursor else [f"--since=@{int(now - FIRST_LOOK_SECONDS)}"]
        result = self.run(["journalctl", f"--unit={self.unit}", "--output=json", "--no-pager", *start],
                          capture_output=True, text=True, timeout=60)
        if result.returncode != 0:
            raise ExporterError(f"journalctl failed ({result.returncode})")
        reports = []
        for line in result.stdout.splitlines():
            try:
                entry = json.loads(line)
            except json.JSONDecodeError:
                continue
            if not isinstance(entry, dict):
                continue
            cursor = entry.get("__CURSOR", cursor)
            message = entry.get("MESSAGE")
            if not isinstance(message, str) or REPORT_MARKER not in message:
                continue
            try:
                report = json.loads(message[message.index(REPORT_MARKER) + len(REPORT_MARKER):])
            except json.JSONDecodeError:
                continue
            if isinstance(report, dict):
                clean = accepted(report)
                if clean is not None:
                    reports.append(clean)
        return reports, cursor


# --- Files ---

def real_folder(path: Path, mode: int) -> Path:
    """Makes the folder if it is missing; refuses a symbolic link or anything that is not a folder."""
    if path.is_symlink():
        raise ExporterError(f"{path} is a symbolic link")
    if not path.exists():
        path.mkdir(mode=mode, parents=True)
    if not stat.S_ISDIR(os.lstat(path).st_mode):
        raise ExporterError(f"{path} is not a folder")
    return path


def write_atomically(path: Path, data: bytes, mode: int) -> None:
    """A temporary file in the same folder, flushed, then renamed over the old one."""
    temporary = path.with_name(f".{path.name}.{secrets.token_hex(6)}.tmp")
    descriptor = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, mode)
    try:
        with os.fdopen(descriptor, "wb") as handle:
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
        os.chmod(temporary, mode)
        os.replace(temporary, path)
    except BaseException:
        temporary.unlink(missing_ok=True)
        raise


def sha256_of(path: Path) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for block in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def remove_file(files: Path, name: str) -> None:
    if FILE_NAME.match(name):
        target = files / name
        if target.is_file() and not target.is_symlink():
            target.unlink()


class Exporter:
    def __init__(self, settings: Settings, run: Callable = subprocess.run, clock: Callable = time.time,
                 builder: Callable = island_export.build, log: Callable = print):
        self.settings = settings
        self.run = run
        self.clock = clock
        self.builder = builder
        self.log = log
        self.journal = Journal(settings.unit, run)
        self.files = real_folder(real_folder(settings.out, 0o750) / "files", 0o750)
        self.state_path = real_folder(settings.state, 0o700) / "state.json"
        saved = json.loads(self.state_path.read_text(encoding="utf-8")) if self.state_path.exists() else {}
        self.registry = saved.get("registry")
        self.cursor = saved.get("cursor")
        self.published: str | None = None
        self.published_at = 0.0

    def node(self, script: str, payload: dict) -> dict:
        result = self.run([self.settings.node, str(HERE / script)], input=json.dumps(payload),
                          capture_output=True, text=True, timeout=120)
        if result.returncode != 0:
            raise ExporterError(f"{script} failed: {result.stderr.strip()[-300:]}")
        return json.loads(result.stdout)

    def snapshots(self) -> list[dict]:
        kept = []
        if not self.settings.snapshots.is_dir():
            return kept
        for entry in self.settings.snapshots.iterdir():
            if not STAMP.match(entry.name) or entry.is_symlink() or not entry.is_dir():
                continue
            try:
                record = json.loads((entry / "snapshot.json").read_text(encoding="utf-8"))
            except (OSError, ValueError):
                continue
            if record.get("id") == entry.name and isinstance(record.get("takenAt"), (int, float)):
                kept.append({"id": entry.name, "takenAt": record["takenAt"]})
        return kept

    def save_state(self) -> None:
        data = json.dumps({"registry": self.registry, "cursor": self.cursor}, separators=(",", ":")).encode("utf-8")
        write_atomically(self.state_path, data, 0o600)

    def publish(self, document: dict, now: float, force: bool = False) -> bool:
        body = json.dumps(document["downloads"], sort_keys=True)
        if not force and body == self.published and now - self.published_at < REPUBLISH_SECONDS:
            return False
        data = (json.dumps(document, indent=2) + "\n").encode("utf-8")
        write_atomically(self.settings.out / "downloads.json", data, PUBLISHED_MODE)
        self.published, self.published_at = body, now
        return True

    def build(self, entry: dict, snapshot: dict) -> dict:
        """Builds one code's file. Returns the build result for the registry."""
        world = self.settings.snapshots / snapshot["id"] / self.settings.level
        if not (world / "db").is_dir():
            return {"codeSha256": entry["codeSha256"], "file": None, "failure": "snapshot_missing"}
        name = f"{secrets.token_hex(16)}.mcworld"
        work = self.files / f".{name}.building"
        try:
            properties = island_export.dynamic_properties(str(world))
            chosen = {key: value for key, value in properties.items() if isinstance(value, str) and key.startswith(
                ("skyblock:arch:", "gsb_expeditions:instance:", f"gsb_expeditions:explorer:{entry['ownerId']}"))}
            answer = self.node("download-plan.mjs", {
                "properties": chosen, "ownerId": entry["ownerId"], "mode": entry["mode"],
                "takenAt": snapshot["takenAt"], "nether": island_export.nether_facts(str(world)),
            })
            if "plan" not in answer:
                return {"codeSha256": entry["codeSha256"], "file": None, "failure": "owner_not_found"}
            title = f"{entry['ownerName']}'s Skyblock {entry['day']}"[:64]
            requester = int(entry["requesterId"]) if re.fullmatch(r"-?[0-9]{1,20}", entry["requesterId"]) else None
            try:
                self.builder(str(world), answer["plan"], str(work), title, requester)
            except island_export.ExportError as error:
                if requester is None or not str(error).startswith("no player record"):
                    raise
                # Not in that night's copy (they joined after it): the islands come without their
                # inventory, and they start at the home island's spawn.
                self.builder(str(world), answer["plan"], str(work), title, None)
            size = work.stat().st_size
            if not 1 <= size <= MAX_FILE_BYTES:
                return {"codeSha256": entry["codeSha256"], "file": None, "failure": "build_failed"}
            digest = sha256_of(work)
            os.chmod(work, PUBLISHED_MODE)
            os.replace(work, self.files / name)
            return {"codeSha256": entry["codeSha256"], "file": {"name": name, "bytes": size, "sha256": digest}, "failure": None}
        except Exception as error:  # noqa: BLE001 - any failure of one build fails that code alone
            self.log(f"build failed: {type(error).__name__}: {error}")
            return {"codeSha256": entry["codeSha256"], "file": None, "failure": "build_failed"}
        finally:
            work.unlink(missing_ok=True)
            Path(str(work) + ".partial").unlink(missing_ok=True)

    def step(self, reports: list[dict], results: list[dict]) -> dict | None:
        """Updates the list, deletes unwanted files, saves, publishes. Returns the next build or None."""
        now = self.clock()
        answer = self.node("download-registry.mjs", {
            "registry": self.registry, "now": int(now * 1000), "reports": reports, "results": results,
            "snapshots": self.snapshots(),
        })
        for name in answer["deleteFiles"]:
            remove_file(self.files, name)
        self.registry = answer["registry"]
        self.save_state()
        self.publish(answer["document"], now)
        return answer["build"]

    def sweep(self) -> None:
        """Deletes files no entry names, and any file left half-built by a stop mid-build."""
        wanted = {entry["file"]["name"] for entry in (self.registry or {}).get("entries", []) if entry.get("file")}
        for entry in self.files.iterdir():
            unwanted = FILE_NAME.match(entry.name) and entry.name not in wanted
            if (unwanted or BUILDING.match(entry.name)) and entry.is_file() and not entry.is_symlink():
                entry.unlink()

    def once(self, first: bool = False) -> int:
        """Reads new report lines, then builds until nothing is waiting. Returns how many builds ran."""
        reports, cursor = self.journal.read(self.cursor, self.clock())
        build = self.step(reports, [])
        self.cursor = cursor
        self.save_state()
        if first:
            self.sweep()
        built = 0
        while build:
            result = self.build(build["entry"], build["snapshot"])
            self.log(f"built {build['entry']['codeSha256'][:12]}: {result['failure'] or str(result['file']['bytes']) + ' bytes'}")
            built += 1
            build = self.step([], [result])
        return built


def main(argv: list[str], environment: Mapping[str, str] = os.environ, run: Callable = subprocess.run,
         clock: Callable = time.time, sleep: Callable = time.sleep) -> int:
    try:
        exporter = Exporter(settings_from(environment), run=run, clock=clock)
        exporter.once(first=True)
        while "--once" not in argv:
            sleep(exporter.settings.poll)
            exporter.once()
    except ExporterError as error:
        print(f"island downloads: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))

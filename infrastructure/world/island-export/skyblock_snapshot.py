#!/usr/bin/env python3
"""Takes the daily snapshot of the Skyblock world that island downloads are built from.

The server keeps running. The job asks it to hold saving (`save hold`), asks until the world's
files are ready (`save query`), copies each file at the length the server lists, and always lets
saving go on again (`save resume`). The copy is read back with the download builder's own
database reader; a copy that does not read is thrown away. Snapshots older than a week are then
deleted, as the domain decides (domain/island-export/export-plan.js snapshotsExpired, asked
through expired-snapshots.mjs).

Each snapshot is a folder <SNAPSHOT_DIR>/<UTC stamp>/ holding snapshot.json ({id, takenAt}) and
the world folder, ready for island_export.py. Only folders this job made (a stamp name and a
snapshot.json) are ever deleted.

Run it as root from a systemd timer once a day. Example units:

    # skyblock-snapshot.service
    [Service]
    Type=oneshot
    EnvironmentFile=/path/to/skyblock-snapshot.env
    ExecStart=/usr/bin/python3 -B /path/to/skyblock_snapshot.py
    TimeoutStartSec=300

    # skyblock-snapshot.timer
    [Timer]
    OnCalendar=*-*-* 09:00:00 UTC
    Persistent=true
    [Install]
    WantedBy=timers.target

Environment:
    SKYBLOCK_SNAPSHOT_CONTAINER   the server's Podman container (required)
    SKYBLOCK_SNAPSHOT_USER        uid:gid of the server process inside it (optional)
    SKYBLOCK_SNAPSHOT_UNIT        the server's systemd unit, whose journal shows console replies (required)
    SKYBLOCK_SNAPSHOT_WORLDS      the server's worlds folder, absolute (required)
    SKYBLOCK_SNAPSHOT_LEVEL       the world's folder name in it (required)
    SKYBLOCK_SNAPSHOT_DIR         where snapshots are kept, absolute (required)
    SKYBLOCK_SNAPSHOT_NODE        the node command (optional, default node)
    SKYBLOCK_SNAPSHOT_READERS     a group (name or gid) that may read the snapshots (optional)

Snapshots are root's alone (folders 0700, files 0600). With SKYBLOCK_SNAPSHOT_READERS set, the
snapshot folder and everything in it take that group, folders 0750 and files 0640, so the island
download exporter, whose own group it is, can read them and nobody else can. Every run, including
--keep-only, puts the kept snapshots back to these permissions, so a change of the setting
reaches the older copies too. (An ACL would not hold: the job's own chmod clears its mask.)

Usage: skyblock_snapshot.py [--keep-only]   (--keep-only deletes expired snapshots and takes none)
"""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Callable, Mapping

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import bedrock_db  # noqa: E402

READY = "Files are now ready to be copied"
QUERY_TRIES = 30
QUERY_WAIT_SECONDS = 1.0
STAMP = re.compile(r"^\d{8}T\d{6}Z$")
NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$")
USER = re.compile(r"^[0-9]{1,10}(?::[0-9]{1,10})?$")
UNIT = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.@-]{0,120}\.service$")
# One "path:length" entry of the save query reply; paths start with the world's folder name.
ENTRY = re.compile(r"([^,]+?):(\d+)(?:,\s*|\s*$)")
LOG_PREFIX = re.compile(r"^\[[^\]]*\]\s*")


class SnapshotError(RuntimeError):
    """The snapshot could not be taken safely; nothing half-made is kept."""


@dataclass(frozen=True)
class Settings:
    container: str
    user: str
    unit: str
    worlds: Path
    level: str
    snapshots: Path
    node: str
    readers: int | None = None


def settings_from(environment: Mapping[str, str]) -> Settings:
    """Reads the job's settings; anything missing or odd stops the job before it touches the server."""
    get = lambda key: environment.get(key, "").strip()  # noqa: E731
    container, user, unit, level = get("SKYBLOCK_SNAPSHOT_CONTAINER"), get("SKYBLOCK_SNAPSHOT_USER"), get("SKYBLOCK_SNAPSHOT_UNIT"), get("SKYBLOCK_SNAPSHOT_LEVEL")
    worlds, snapshots = get("SKYBLOCK_SNAPSHOT_WORLDS"), get("SKYBLOCK_SNAPSHOT_DIR")
    if not NAME.match(container):
        raise SnapshotError("SKYBLOCK_SNAPSHOT_CONTAINER is missing or not a container name")
    if user and not USER.match(user):
        raise SnapshotError("SKYBLOCK_SNAPSHOT_USER must be uid or uid:gid")
    if not UNIT.match(unit):
        raise SnapshotError("SKYBLOCK_SNAPSHOT_UNIT is missing or not a .service unit")
    if not NAME.match(level):
        raise SnapshotError("SKYBLOCK_SNAPSHOT_LEVEL is missing or not a folder name")
    for key, value in (("SKYBLOCK_SNAPSHOT_WORLDS", worlds), ("SKYBLOCK_SNAPSHOT_DIR", snapshots)):
        if not value or not os.path.isabs(value):
            raise SnapshotError(f"{key} must be an absolute path")
    worlds_path, snapshots_path = Path(worlds), Path(snapshots)
    if snapshots_path == worlds_path or worlds_path in snapshots_path.parents or snapshots_path in worlds_path.parents:
        raise SnapshotError("the snapshot folder must be apart from the worlds folder")
    return Settings(container, user, unit, worlds_path, level, snapshots_path, get("SKYBLOCK_SNAPSHOT_NODE") or "node",
                    readers_gid(get("SKYBLOCK_SNAPSHOT_READERS")))


def readers_gid(value: str) -> int | None:
    """The readers group's id, or None when no group may read the snapshots."""
    if not value:
        return None
    if value.isdigit():
        gid = int(value)
    else:
        if not NAME.match(value):
            raise SnapshotError("SKYBLOCK_SNAPSHOT_READERS must be a group name or gid")
        try:
            import grp
            gid = grp.getgrnam(value).gr_gid
        except (ImportError, KeyError) as error:
            raise SnapshotError(f"SKYBLOCK_SNAPSHOT_READERS names no group: {value}") from error
    if gid == 0:
        raise SnapshotError("SKYBLOCK_SNAPSHOT_READERS must not be the root group")
    return gid


def protect(path: Path, settings: Settings) -> None:
    """Root's alone, or readable by the readers group when one is set. Never follows a link."""
    if path.is_symlink():
        raise SnapshotError(f"refusing a link in the snapshots: {path}")
    folder = path.is_dir()
    if settings.readers is None:
        os.chmod(path, 0o700 if folder else 0o600)
        return
    os.chown(path, -1, settings.readers)
    os.chmod(path, 0o750 if folder else 0o640)


def protect_tree(root: Path, settings: Settings) -> None:
    for folder, folders, files in os.walk(root):
        for name in folders + files:
            protect(Path(folder) / name, settings)
    protect(root, settings)


def ready_files(lines: list[str], level: str) -> list[tuple[str, int]] | None:
    """The files and lengths of the first ready reply in the console lines, or None if none yet.

    The reply is a line saying the files are ready, then one line listing "path:length, ...".
    The journal may repeat lines, leave blank ones, and put other server lines between, so the
    list is the first line after the ready line that starts with the world's folder name."""
    for index, line in enumerate(lines):
        if READY not in line:
            continue
        for following in lines[index + 1:]:
            text = LOG_PREFIX.sub("", following.strip())
            if not text.startswith(level + "/"):
                continue
            entries = ENTRY.findall(text)
            if not entries or "".join(f"{p}:{n}" for p, n in entries) != re.sub(r",\s*", "", text):
                raise SnapshotError("the save query reply could not be read")
            return [(path, int(length)) for path, length in entries]
        return None
    return None


def safe_relative(path: str, level: str) -> Path:
    """A listed file as a path inside the world folder; anything that could leave it is refused."""
    parts = path.split("/")
    if parts[0] != level or any(part in ("", ".", "..") for part in parts[1:]) or len(parts) < 2 or "\\" in path:
        raise SnapshotError(f"refusing listed file {path!r}")
    return Path(*parts)


def copy_listed(files: list[tuple[str, int]], settings: Settings, into: Path) -> int:
    """Copies each listed file up to its listed length; returns the bytes copied."""
    total = 0
    for path, length in files:
        relative = safe_relative(path, settings.level)
        source, target = settings.worlds / relative, into / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        with open(source, "rb") as reader, open(target, "wb") as writer:
            remaining = length
            while remaining:
                chunk = reader.read(min(remaining, 1 << 20))
                if not chunk:
                    raise SnapshotError(f"{path} is shorter than the {length} bytes the server listed")
                writer.write(chunk)
                remaining -= len(chunk)
        os.chmod(target, 0o600)
        total += length
    return total


def check_copy(world: Path) -> int:
    """Reads the copied world with the download builder's reader; returns how many records it holds."""
    if not (world / "level.dat").is_file():
        raise SnapshotError("the copy has no level.dat")
    try:
        records = len(bedrock_db.read_database(str(world / "db"), lambda key: True))
    except (bedrock_db.DbError, OSError, ValueError) as error:
        raise SnapshotError(f"the copy does not read: {error}") from error
    if records == 0:
        raise SnapshotError("the copy holds no records")
    return records


class Console:
    """Sends console commands and reads the replies from the server's journal."""

    def __init__(self, settings: Settings, run: Callable = subprocess.run):
        self.settings, self.run = settings, run
        self.cursor = None

    def _journal(self, *args: str) -> str:
        result = self.run(["journalctl", "-u", self.settings.unit, "-o", "cat", "--no-pager", *args],
                          stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=30)
        if result.returncode != 0:
            raise SnapshotError("the server journal could not be read")
        return result.stdout

    def mark(self) -> None:
        """Remembers where the journal ends, so only later replies are read."""
        output = self._journal("-n", "0", "--show-cursor")
        found = re.search(r"^-- cursor: (\S+)", output, re.MULTILINE)
        if not found:
            raise SnapshotError("the server journal gave no cursor")
        self.cursor = found.group(1)

    def replies(self) -> list[str]:
        return self._journal(f"--after-cursor={self.cursor}").splitlines()

    def send(self, command: str) -> None:
        user = self.settings.user
        result = self.run(["podman", "exec", *(["--user", user] if user else []), self.settings.container, "send-command", command],
                          stdin=subprocess.DEVNULL, capture_output=True, timeout=30)
        if result.returncode != 0:
            raise SnapshotError(f"the server did not take {command!r} (is it running?)")


def stamp_of(now_ms: int) -> str:
    return time.strftime("%Y%m%dT%H%M%SZ", time.gmtime(now_ms / 1000))


def take(settings: Settings, console: Console, now_ms: int, sleep: Callable = time.sleep) -> tuple[str, int, int]:
    """Takes one snapshot; returns its id, bytes, and record count."""
    snapshot_id = stamp_of(now_ms)
    final = settings.snapshots / snapshot_id
    if final.exists():
        raise SnapshotError(f"snapshot {snapshot_id} already exists")
    settings.snapshots.mkdir(mode=0o700, parents=True, exist_ok=True)
    protect(settings.snapshots, settings)
    partial = settings.snapshots / f".{snapshot_id}.partial"
    shutil.rmtree(partial, ignore_errors=True)
    partial.mkdir(mode=0o700)
    try:
        console.mark()
        console.send("save hold")
        try:
            files = None
            for _ in range(QUERY_TRIES):
                sleep(QUERY_WAIT_SECONDS)
                console.send("save query")
                files = ready_files(console.replies(), settings.level)
                if files is not None:
                    break
            if files is None:
                raise SnapshotError("the server never said the files were ready")
            size = copy_listed(files, settings, partial)
        finally:
            console.send("save resume")
        records = check_copy(partial / settings.level)
        (partial / "snapshot.json").write_text(json.dumps({"id": snapshot_id, "takenAt": now_ms}) + "\n", encoding="utf-8")
        os.chmod(partial / "snapshot.json", 0o600)
        protect_tree(partial, settings)
        os.rename(partial, final)
    except BaseException:
        shutil.rmtree(partial, ignore_errors=True)
        raise
    return snapshot_id, size, records


def kept_snapshots(settings: Settings) -> list[dict]:
    """The snapshots this job made, as {id, takenAt}."""
    found = []
    if not settings.snapshots.is_dir():
        return found
    for entry in sorted(settings.snapshots.iterdir()):
        if not STAMP.match(entry.name) or entry.is_symlink() or not entry.is_dir():
            continue
        try:
            record = json.loads((entry / "snapshot.json").read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        if isinstance(record, dict) and record.get("id") == entry.name and isinstance(record.get("takenAt"), int):
            found.append({"id": entry.name, "takenAt": record["takenAt"]})
    return found


def expired(settings: Settings, snapshots: list[dict], now_ms: int, run: Callable = subprocess.run) -> list[str]:
    """Asks the domain which snapshots are past the week."""
    result = run([settings.node, str(HERE / "expired-snapshots.mjs")], input=json.dumps({"now": now_ms, "snapshots": snapshots}),
                 capture_output=True, text=True, timeout=60)
    if result.returncode != 0:
        raise SnapshotError("expired-snapshots.mjs failed: " + result.stderr.strip()[-300:])
    ids = json.loads(result.stdout)
    known = {snapshot["id"] for snapshot in snapshots}
    if not isinstance(ids, list) or any(snapshot_id not in known for snapshot_id in ids):
        raise SnapshotError("expired-snapshots.mjs named a snapshot that is not kept")
    return ids


def prune(settings: Settings, now_ms: int, run: Callable = subprocess.run) -> list[str]:
    kept = kept_snapshots(settings)
    ids = expired(settings, kept, now_ms, run)
    for snapshot_id in ids:
        shutil.rmtree(settings.snapshots / snapshot_id)
    if settings.snapshots.is_dir():
        protect(settings.snapshots, settings)
        for snapshot in kept:
            if snapshot["id"] not in ids:
                protect_tree(settings.snapshots / snapshot["id"], settings)
    return ids


def main(argv: list[str], environment: Mapping[str, str] = os.environ, run: Callable = subprocess.run, clock: Callable = time.time) -> int:
    keep_only = argv[1:] == ["--keep-only"]
    if argv[1:] and not keep_only:
        print(__doc__.strip().splitlines()[-1], file=sys.stderr)
        return 2
    try:
        settings = settings_from(environment)
        now_ms = int(clock() * 1000)
        status = 0
        if not keep_only:
            try:
                snapshot_id, size, records = take(settings, Console(settings, run), now_ms)
                print(f"snapshot {snapshot_id}: {size} bytes, {records} records")
            except SnapshotError as error:
                print(f"no snapshot taken: {error}", file=sys.stderr)
                status = 1
        removed = prune(settings, now_ms, run)
        print(f"expired snapshots deleted: {', '.join(removed) if removed else 'none'}")
        return status
    except SnapshotError as error:
        print(f"snapshot job stopped: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv))

"""Tests for the daily snapshot job (run: python3 infrastructure/world/island-export/test_skyblock_snapshot.py)."""

import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import bedrock_db  # noqa: E402
import skyblock_snapshot as snap  # noqa: E402

DAY_MS = 24 * 60 * 60 * 1000
NOW_MS = 1_797_000_000_000


class Result:
    def __init__(self, returncode=0, stdout="", stderr=""):
        self.returncode, self.stdout, self.stderr = returncode, stdout, stderr


class FakeServer:
    """Stands in for podman and journalctl: answers save hold, query, and resume like the server."""

    def __init__(self, worlds, level, ready_after=2, listing=None, running=True):
        self.worlds, self.level = Path(worlds), level
        self.ready_after, self.listing, self.running = ready_after, listing, running
        self.journal, self.commands, self.queries = ["[2026-12-10 03:00:00:000 INFO] earlier line", ""], [], 0

    def files(self):
        root = self.worlds / self.level
        listed = []
        for path in sorted(root.rglob("*")):
            if path.is_file():
                listed.append(f"{self.level}/{path.relative_to(root).as_posix()}:{path.stat().st_size}")
        return ", ".join(listed)

    def say(self, line):
        # The real journal shows each line twice with a blank line between.
        self.journal += [line, "", line]

    def __call__(self, args, **kwargs):
        if args[0] == "journalctl":
            if "--show-cursor" in args:
                return Result(stdout=f"-- cursor: c{len(self.journal)}\n")
            after = next(int(a.split("=c", 1)[1]) for a in args if a.startswith("--after-cursor="))
            return Result(stdout="\n".join(self.journal[after:]) + "\n")
        if args[0] == "podman":
            if not self.running:
                return Result(returncode=125)
            command = args[-1]
            self.commands.append(command)
            if command == "save hold":
                self.say("[2026-12-10 03:00:01:000 INFO] Saving...")
            elif command == "save query":
                self.queries += 1
                if self.queries < self.ready_after:
                    self.say("[2026-12-10 03:00:02:000 INFO] A previous save has not been completed.")
                else:
                    self.say("[2026-12-10 03:00:03:000 INFO] Data saved. Files are now ready to be copied.")
                    self.journal.append(self.listing if self.listing is not None else self.files())
            elif command == "save resume":
                self.say("[2026-12-10 03:00:04:000 INFO] Changes to the world are resumed.")
            return Result()
        if Path(args[0]).stem.lower() == "node":
            return subprocess.run(args, **kwargs)
        raise AssertionError(f"unexpected command {args}")


def make_world(worlds, level="Skyblock"):
    world = Path(worlds) / level
    world.mkdir(parents=True)
    bedrock_db.write_database(str(world / "db"), [(b"~local_player", b"\x0a\x00\x00\x00"), (b"portals", b"\x0a\x00\x00\x00")])
    (world / "level.dat").write_bytes(b"\x0a\x00\x00\x00\x08\x00\x00\x00" + b"\x0a\x00\x00\x00")
    (world / "levelname.txt").write_text("Skyblock", encoding="utf-8")
    return world


class Base(unittest.TestCase):
    def setUp(self):
        self.root = Path(tempfile.mkdtemp())
        self.worlds, self.snapshots = self.root / "worlds", self.root / "snapshots"
        make_world(self.worlds)
        self.env = {
            "SKYBLOCK_SNAPSHOT_CONTAINER": "bedrock", "SKYBLOCK_SNAPSHOT_USER": "1000:1000",
            "SKYBLOCK_SNAPSHOT_UNIT": "server.service", "SKYBLOCK_SNAPSHOT_WORLDS": str(self.worlds),
            "SKYBLOCK_SNAPSHOT_LEVEL": "Skyblock", "SKYBLOCK_SNAPSHOT_DIR": str(self.snapshots),
            "SKYBLOCK_SNAPSHOT_NODE": shutil.which("node") or "node",
        }
        self.settings = snap.settings_from(self.env)

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    def take(self, server):
        return snap.take(self.settings, snap.Console(self.settings, server), NOW_MS, sleep=lambda seconds: None)

    def keep(self, snapshot_id, taken_at):
        folder = self.snapshots / snapshot_id
        (folder / "Skyblock").mkdir(parents=True)
        (folder / "snapshot.json").write_text(json.dumps({"id": snapshot_id, "takenAt": taken_at}))


class SettingsTests(Base):
    def test_missing_or_odd_settings_stop_the_job(self):
        for key, value in (("SKYBLOCK_SNAPSHOT_CONTAINER", ""), ("SKYBLOCK_SNAPSHOT_USER", "root"),
                           ("SKYBLOCK_SNAPSHOT_UNIT", "server"), ("SKYBLOCK_SNAPSHOT_LEVEL", "../x"),
                           ("SKYBLOCK_SNAPSHOT_DIR", "relative/path"),
                           ("SKYBLOCK_SNAPSHOT_DIR", str(self.worlds / "inside"))):
            with self.subTest(key=key, value=value):
                with self.assertRaises(snap.SnapshotError):
                    snap.settings_from({**self.env, key: value})


class ReplyTests(unittest.TestCase):
    def test_list_after_repeated_ready_line_and_other_lines(self):
        lines = ["[t INFO] Data saved. Files are now ready to be copied.", "",
                 "[t INFO] Data saved. Files are now ready to be copied.", "[t INFO] [Scripting] something",
                 "Skyblock/db/000005.ldb:2129, Skyblock/db/CURRENT:16, Skyblock/level.dat:2345", "",
                 "Skyblock/db/000005.ldb:2129, Skyblock/db/CURRENT:16, Skyblock/level.dat:2345"]
        self.assertEqual(snap.ready_files(lines, "Skyblock"),
                         [("Skyblock/db/000005.ldb", 2129), ("Skyblock/db/CURRENT", 16), ("Skyblock/level.dat", 2345)])

    def test_not_ready_yet(self):
        self.assertIsNone(snap.ready_files(["[t INFO] A previous save has not been completed."], "Skyblock"))
        self.assertIsNone(snap.ready_files(["[t INFO] Data saved. Files are now ready to be copied."], "Skyblock"))

    def test_listed_paths_cannot_leave_the_world(self):
        for path in ("Skyblock/../../etc/passwd", "Other/db/CURRENT", "Skyblock", "Skyblock//x", "Skyblock/db\\x"):
            with self.subTest(path=path):
                with self.assertRaises(snap.SnapshotError):
                    snap.safe_relative(path, "Skyblock")


class TakeTests(Base):
    def test_snapshot_holds_copies_and_always_resumes(self):
        server = FakeServer(self.worlds, "Skyblock", ready_after=3)
        snapshot_id, size, records = self.take(server)
        self.assertEqual(server.commands, ["save hold", "save query", "save query", "save query", "save resume"])
        self.assertEqual(snapshot_id, snap.stamp_of(NOW_MS))
        folder = self.snapshots / snapshot_id
        self.assertEqual(json.loads((folder / "snapshot.json").read_text()), {"id": snapshot_id, "takenAt": NOW_MS})
        self.assertEqual(records, 2)
        self.assertEqual(bedrock_db.read_database(str(folder / "Skyblock" / "db"), lambda key: True)[b"portals"], b"\x0a\x00\x00\x00")
        self.assertGreater(size, 0)
        self.assertEqual([p.name for p in self.snapshots.iterdir()], [snapshot_id])

    def test_copies_only_up_to_the_listed_length(self):
        world = self.worlds / "Skyblock"
        server = FakeServer(self.worlds, "Skyblock")
        server.listing = server.files()
        with open(world / "levelname.txt", "a", encoding="utf-8") as handle:
            handle.write(" written after the hold")
        snapshot_id, _, _ = self.take(server)
        self.assertEqual((self.snapshots / snapshot_id / "Skyblock" / "levelname.txt").read_text(), "Skyblock")

    def test_a_copy_that_does_not_read_is_thrown_away_after_resuming(self):
        server = FakeServer(self.worlds, "Skyblock")
        server.listing = "Skyblock/level.dat:8"
        with self.assertRaises(snap.SnapshotError):
            self.take(server)
        self.assertEqual(server.commands[-1], "save resume")
        self.assertEqual(list(self.snapshots.iterdir()), [])

    def test_never_ready_resumes_and_keeps_nothing(self):
        server = FakeServer(self.worlds, "Skyblock", ready_after=10_000)
        with self.assertRaises(snap.SnapshotError):
            self.take(server)
        self.assertEqual(server.commands[0], "save hold")
        self.assertEqual(server.commands[-1], "save resume")
        self.assertEqual(server.queries, snap.QUERY_TRIES)
        self.assertEqual(list(self.snapshots.iterdir()), [])

    def test_stopped_server_takes_no_snapshot(self):
        server = FakeServer(self.worlds, "Skyblock", running=False)
        with self.assertRaises(snap.SnapshotError):
            self.take(server)
        self.assertEqual(list(self.snapshots.iterdir()), [])


@unittest.skipUnless(shutil.which("node"), "node is needed to ask the domain")
class PruneTests(Base):
    def test_deletes_only_this_jobs_snapshots_past_the_week(self):
        self.keep("20261201T090000Z", NOW_MS - 8 * DAY_MS)
        self.keep("20261205T090000Z", NOW_MS - 5 * DAY_MS)
        (self.snapshots / "20261101T090000Z").mkdir()                    # no snapshot.json: not ours
        (self.snapshots / "keep-me").mkdir()                             # not a stamp
        removed = snap.prune(self.settings, NOW_MS, subprocess.run)
        self.assertEqual(removed, ["20261201T090000Z"])
        self.assertEqual(sorted(p.name for p in self.snapshots.iterdir()), ["20261101T090000Z", "20261205T090000Z", "keep-me"])

    def test_main_takes_a_snapshot_then_prunes(self):
        self.keep("20261201T090000Z", NOW_MS - 8 * DAY_MS)
        server = FakeServer(self.worlds, "Skyblock")
        status = snap.main(["job"], self.env, server, clock=lambda: NOW_MS / 1000)
        self.assertEqual(status, 0)
        self.assertEqual([p.name for p in self.snapshots.iterdir()], [snap.stamp_of(NOW_MS)])

    def test_main_still_prunes_when_the_snapshot_fails(self):
        self.keep("20261201T090000Z", NOW_MS - 8 * DAY_MS)
        server = FakeServer(self.worlds, "Skyblock", running=False)
        status = snap.main(["job"], self.env, server, clock=lambda: NOW_MS / 1000)
        self.assertEqual(status, 1)
        self.assertEqual(list(self.snapshots.iterdir()), [])


class ReadersTests(Base):
    def test_readers_setting_is_a_group_and_never_root(self):
        self.assertIsNone(self.settings.readers)
        self.assertEqual(snap.settings_from({**self.env, "SKYBLOCK_SNAPSHOT_READERS": "4242"}).readers, 4242)
        for bad in ("0", "no group/here", "-1"):
            with self.subTest(bad=bad), self.assertRaises(snap.SnapshotError):
                snap.settings_from({**self.env, "SKYBLOCK_SNAPSHOT_READERS": bad})

    @unittest.skipUnless(os.name == "posix", "file modes and groups need a POSIX system")
    def test_without_readers_snapshots_stay_roots_alone(self):
        self.take(FakeServer(self.worlds, "Skyblock"))
        for path in [self.snapshots, *self.snapshots.rglob("*")]:
            self.assertEqual(path.stat().st_mode & 0o777, 0o700 if path.is_dir() else 0o600, path)

    @unittest.skipUnless(os.name == "posix", "file modes and groups need a POSIX system")
    def test_readers_group_reads_new_and_kept_snapshots(self):
        gid = os.getgroups()[-1] if os.getgroups() else os.getgid()
        self.keep("20261205T090000Z", NOW_MS - 5 * DAY_MS)
        old = self.snapshots / "20261205T090000Z"
        os.chmod(old / "snapshot.json", 0o600)
        settings = snap.settings_from({**self.env, "SKYBLOCK_SNAPSHOT_READERS": str(gid)})
        snap.take(settings, snap.Console(settings, FakeServer(self.worlds, "Skyblock")), NOW_MS, sleep=lambda seconds: None)
        snap.prune(settings, NOW_MS, subprocess.run)
        paths = [self.snapshots, *self.snapshots.rglob("*")]
        self.assertGreater(len(paths), 5)
        for path in paths:
            self.assertEqual(path.stat().st_mode & 0o777, 0o750 if path.is_dir() else 0o640, path)
            self.assertEqual(path.stat().st_gid, gid, path)


if __name__ == "__main__":
    unittest.main()

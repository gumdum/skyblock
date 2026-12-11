#!/usr/bin/env python3
"""Tests for skyblock_downloads.py: the island download exporter, on a small synthetic world.

The plan (download-plan.mjs), the list's rules (download-registry.mjs) and the builder
(island_export.py) are the real ones; only the server's journal and the clock are faked.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, "..", "level-dat"))

import bedrock_db as db  # noqa: E402
import island_export as ex  # noqa: E402
import skyblock_downloads as sd  # noqa: E402
import void_world as nbt  # noqa: E402

PAT, SAM = "-64424508691", "-111669149692"
T = 1796924400.0                     # 2026-12-10T17:40:00Z
DAY = 24 * 60 * 60
NIGHT = "20261210T090000Z"
TAKEN = 1796893200000                # 2026-12-10T09:00:00Z
CODES = {"K7QF-M2XP": "7582970af838ce39cbed99213975fda3c3f1b719b6375a3b6b13a3003ace7d50",
         "R4TW-9HNC": "553c576137245912fbb30147dd85a20abb4ddcebfb9c731537c95903eaf0f24f",
         "P8ZD-3KVA": "3c34a2702776ac9c2c27fcd2ce18f2fd8cfc7d626b3ac730911461f680f5c11f"}
TIMESTAMP = re.compile(r"^(20[0-9]{2}|2100)-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,6})?(Z|[+-][0-9]{2}:[0-9]{2})$")
SHA = re.compile(r"^[0-9a-f]{64}$")


def check_contract(test: unittest.TestCase, document: dict) -> None:
    """The skyblock-island-downloads-v1 schema and field rules, as the website's validator applies them."""
    test.assertEqual(set(document), {"schema_version", "generated_at", "downloads"})
    test.assertEqual(document["schema_version"], "skyblock-island-downloads-v1")
    test.assertRegex(document["generated_at"], TIMESTAMP)
    test.assertLessEqual(len(document["downloads"]), 5000)
    hashes, names = set(), set()
    for entry in document["downloads"]:
        test.assertEqual(set(entry), {"code_sha256", "status", "owner_gamertag", "mode", "snapshot_day", "created_at",
                                      "expires_at", "file", "failure"})
        test.assertRegex(entry["code_sha256"], SHA)
        test.assertNotIn(entry["code_sha256"], hashes)
        hashes.add(entry["code_sha256"])
        test.assertIn(entry["status"], ("building", "ready", "failed"))
        test.assertRegex(entry["owner_gamertag"], r"^\S(.*\S)?$")
        test.assertLessEqual(len(entry["owner_gamertag"]), 64)
        test.assertIn(entry["mode"], ("survival", "hardcore"))
        test.assertRegex(entry["snapshot_day"], r"^(20[0-9]{2}|2100)-[0-9]{2}-[0-9]{2}$")
        for key in ("created_at", "expires_at"):
            test.assertRegex(entry[key], TIMESTAMP)
        test.assertLessEqual(entry["created_at"], document["generated_at"])
        test.assertEqual(sd_seconds(entry["expires_at"]) - sd_seconds(entry["created_at"]), DAY)
        if entry["status"] == "ready":
            test.assertEqual(set(entry["file"]), {"name", "bytes", "sha256"})
            test.assertRegex(entry["file"]["name"], r"^[a-z0-9][a-z0-9-]{15,63}\.mcworld$")
            test.assertNotIn(entry["file"]["name"], names)
            names.add(entry["file"]["name"])
            test.assertTrue(isinstance(entry["file"]["bytes"], int) and 1 <= entry["file"]["bytes"] <= 1073741824)
            test.assertRegex(entry["file"]["sha256"], SHA)
        else:
            test.assertIsNone(entry["file"])
        if entry["status"] == "failed":
            test.assertEqual(set(entry["failure"]), {"reason"})
            test.assertIn(entry["failure"]["reason"], ("snapshot_missing", "owner_not_found", "build_failed"))
        else:
            test.assertIsNone(entry["failure"])


def sd_seconds(stamp: str) -> int:
    from datetime import datetime
    return int(datetime.fromisoformat(stamp.replace("Z", "+00:00")).timestamp())


def made(code: str, requester: str = PAT, owner: str = PAT, owner_name: str = "Pat", day: str = "2026-12-10",
         mode: str = "hardcore", at: float = T) -> dict:
    created = int(at * 1000)
    return {"event": "island_download", "codeSha256": sd.code_sha256(code), "requesterId": requester, "requesterName": "Requester",
            "ownerId": owner, "ownerName": owner_name, "mode": mode, "day": day, "createdAt": created,
            "expiresAt": created + DAY * 1000}


def withdrawn(code: str, requester: str = PAT) -> dict:
    return {"event": "island_download_cancel", "codeSha256": sd.code_sha256(code), "requesterId": requester, "at": int(T * 1000)}


class FakeServer:
    """The server unit's journal (report lines doubled, as the console shows them) and a clock."""

    def __init__(self):
        self.now = T
        self.lines: list[dict] = []
        self.journal_calls: list[list[str]] = []

    def say(self, *reports: dict) -> None:
        for report in reports:
            for _ in range(2):
                self.line(f"GUMDUM_SKYBLOCK_REPORT v=1 {json.dumps(report)}")
        self.line("Player connected: Pat, xuid: 1")

    def line(self, text: str) -> None:
        number = len(self.lines) + 1
        self.lines.append({"__CURSOR": f"c{number}", "MESSAGE": f"[2026-12-10 12:40:00:{number:03d} INFO] {text}"})

    def run(self, args, **kwargs):
        if args[0] == "journalctl":
            self.journal_calls.append(list(args))
            after = next((arg.split("=", 1)[1] for arg in args if arg.startswith("--after-cursor=")), None)
            start = int(after[1:]) if after else 0
            out = [json.dumps(line) for line in self.lines[start:]] + ["not json"]
            return subprocess.CompletedProcess(args, 0, "\n".join(out) + "\n", "")
        return subprocess.run(args, **kwargs)

    def clock(self) -> float:
        return self.now


class ExporterTests(unittest.TestCase):
    def setUp(self):
        self.dir = Path(tempfile.mkdtemp(prefix="island-downloads-test-"))
        self.snapshots = self.dir / "snapshots"
        self.make_snapshot(NIGHT, TAKEN, owner=PAT)
        self.server = FakeServer()
        self.environment = {
            "SKYBLOCK_DOWNLOADS_UNIT": "skyblock.service", "SKYBLOCK_DOWNLOADS_SNAPSHOTS": str(self.snapshots),
            "SKYBLOCK_DOWNLOADS_LEVEL": "Skyblock", "SKYBLOCK_DOWNLOADS_OUT": str(self.dir / "out"),
            "SKYBLOCK_DOWNLOADS_STATE": str(self.dir / "state"),
        }
        self.logs: list[str] = []
        self.exporter = self.new_exporter()

    def tearDown(self):
        shutil.rmtree(self.dir, ignore_errors=True)

    def new_exporter(self, builder=ex.build) -> sd.Exporter:
        return sd.Exporter(sd.settings_from(self.environment), run=self.server.run, clock=self.server.clock,
                           builder=builder, log=self.logs.append)

    def make_snapshot(self, stamp: str, taken: int, owner: str) -> None:
        world = self.snapshots / stamp / "Skyblock"
        world.mkdir(parents=True)
        (self.snapshots / stamp / "snapshot.json").write_text(json.dumps({"id": stamp, "takenAt": taken}), encoding="utf-8")
        root = {"LevelName": (nbt.TAG_STRING, "Skyblock"), "RandomSeed": (nbt.TAG_LONG, 5), "GameType": (nbt.TAG_INT, 0),
                "SpawnX": (nbt.TAG_INT, 0), "SpawnY": (nbt.TAG_INT, 64), "SpawnZ": (nbt.TAG_INT, 0)}
        (world / "level.dat").write_bytes(nbt.serialize_level_dat(10, "", root))
        archipelago = json.dumps({"slot": 1, "ownerId": owner, "ownerName": "Pat", "seed": 5})
        explorer = json.dumps({"playerId": owner, "life": 0})
        properties = {"skyblock:arch:1": (nbt.TAG_STRING, archipelago), f"gsb_expeditions:explorer:{owner}": (nbt.TAG_STRING, explorer)}
        player = ex.write_compounds([("", {"UniqueID": (nbt.TAG_LONG, int(PAT)), "Pos": (nbt.TAG_LIST, (nbt.TAG_FLOAT, [1023.5, 67.6, 0.5])),
                                           "DimensionId": (nbt.TAG_INT, 0)})])
        entries = {
            ex.make_chunk_key(0, 63, 0, 0x2C, b""): b"\x28",
            ex.make_chunk_key(0, 63, 0, 0x2F, b"\x04"): b"home-subchunk" * 50,
            b"player_server_pat": player,
            b"DynamicProperties": ex.write_compounds([("", {"pack": (nbt.TAG_COMPOUND, properties)})]),
        }
        db.write_database(str(world / "db"), sorted(entries.items()))

    def document(self) -> dict:
        return json.loads((self.dir / "out" / "downloads.json").read_text(encoding="utf-8"))

    def entries(self) -> dict:
        return {entry["code_sha256"]: entry for entry in self.document()["downloads"]}

    def files(self) -> set[str]:
        return {entry.name for entry in (self.dir / "out" / "files").iterdir()}

    def test_codes_hash_as_the_contract_says(self):
        for code, digest in CODES.items():
            self.assertEqual(sd.code_sha256(code), digest)
        self.assertEqual(sd.code_sha256(" k7qf m2xp "), CODES["K7QF-M2XP"])
        for bad in ("K7QF-M2X0", "K7QF-M2X", "", None, 12345678):
            self.assertIsNone(sd.code_sha256(bad))
        # The same hash the add-on computes in game (application/use-cases/island-downloads.test.mjs).
        self.assertEqual(sd.code_sha256("ADGK-NSVY"), "e588a794ff5e856415271c7b8cc7ce36936c51eb555df7b954cab55caad242ee")

    def test_only_hashed_lines_are_taken_and_a_plain_code_is_dropped(self):
        plain = {key: value for key, value in made("K7QF-M2XP").items() if key != "codeSha256"}
        plain["code"] = "K7QF-M2XP"
        self.assertIsNone(sd.accepted(plain), "a 0.1.0 line with only a plain code is ignored")
        self.assertIsNone(sd.accepted({**made("K7QF-M2XP"), "codeSha256": "A" * 64}))
        self.assertIsNone(sd.accepted({**made("K7QF-M2XP"), "event": "other"}))
        both = sd.accepted({**made("K7QF-M2XP"), "code": "K7QF-M2XP"})
        self.assertNotIn("code", both)
        self.assertEqual(both["codeSha256"], CODES["K7QF-M2XP"])

    def test_a_code_is_built_and_published_with_its_file_facts(self):
        self.server.say(made("K7QF-M2XP"))
        self.assertEqual(self.exporter.once(first=True), 1)
        document = self.document()
        check_contract(self, document)
        entry = self.entries()[CODES["K7QF-M2XP"]]
        self.assertEqual((entry["status"], entry["owner_gamertag"], entry["mode"], entry["snapshot_day"]),
                         ("ready", "Pat", "hardcore", "2026-12-10"))
        self.assertEqual((entry["created_at"], entry["expires_at"]), ("2026-12-10T17:40:00Z", "2026-12-11T17:40:00Z"))
        built = self.dir / "out" / "files" / entry["file"]["name"]
        self.assertEqual(built.stat().st_size, entry["file"]["bytes"])
        self.assertEqual(hashlib.sha256(built.read_bytes()).hexdigest(), entry["file"]["sha256"])
        self.assertEqual(self.files(), {entry["file"]["name"]})
        if os.name == "posix":
            self.assertEqual(built.stat().st_mode & 0o777, 0o640)
            self.assertEqual((self.dir / "out" / "downloads.json").stat().st_mode & 0o777, 0o640)
            self.assertEqual((self.dir / "state" / "state.json").stat().st_mode & 0o777, 0o600)
        # The plain code, the player ids, and the requester's name are written nowhere.
        for folder in ("out", "state"):
            for path in (self.dir / folder).rglob("*"):
                if path.is_file() and path.suffix != ".mcworld":
                    text = path.read_text(encoding="utf-8")
                    for secret in ("K7QF", "K7QFM2XP", "Requester"):
                        self.assertNotIn(secret, text, path.name)
        self.assertNotIn(PAT, (self.dir / "out" / "downloads.json").read_text(encoding="utf-8"))
        # The next look starts after the last line read.
        self.exporter.once()
        self.assertTrue(self.server.journal_calls[0][-1].startswith("--since=@"))
        self.assertEqual(self.server.journal_calls[1][-1], "--after-cursor=c3")

    def test_a_new_code_replaces_the_last_and_its_file_goes(self):
        self.server.say(made("K7QF-M2XP"))
        self.exporter.once(first=True)
        old = self.entries()[CODES["K7QF-M2XP"]]["file"]["name"]
        self.server.now += 600
        self.server.say(withdrawn("K7QF-M2XP"), made("R4TW-9HNC", mode="survival", at=T + 600))
        self.exporter.once()
        entries = self.entries()
        self.assertEqual(list(entries), [CODES["R4TW-9HNC"]])
        self.assertNotIn(old, self.files())
        self.assertEqual(self.files(), {entries[CODES["R4TW-9HNC"]]["file"]["name"]})
        check_contract(self, self.document())

    def test_one_code_per_requester_even_without_a_cancel_line(self):
        self.server.say(made("K7QF-M2XP"), made("R4TW-9HNC", at=T + 1))
        self.exporter.once(first=True)
        self.assertEqual(list(self.entries()), [CODES["R4TW-9HNC"]])
        self.assertEqual(len(self.files()), 1)

    def test_a_withdrawn_code_and_its_file_go(self):
        self.server.say(made("K7QF-M2XP"))
        self.exporter.once(first=True)
        self.server.say(withdrawn("K7QF-M2XP"))
        self.exporter.once()
        self.assertEqual(self.document()["downloads"], [])
        self.assertEqual(self.files(), set())

    def test_a_co_owner_gets_the_owners_islands_beside_the_owners_own_code(self):
        # Sam has no record in the night's copy, so his file comes without his inventory.
        self.server.say(made("K7QF-M2XP"), made("R4TW-9HNC", requester=SAM, at=T + 1))
        self.exporter.once(first=True)
        entries = self.entries()
        self.assertEqual({entry["owner_gamertag"] for entry in entries.values()}, {"Pat"})
        self.assertEqual({entry["status"] for entry in entries.values()}, {"ready"})
        check_contract(self, self.document())

    def test_build_failures_are_listed_with_their_reason(self):
        def broken(*args, **kwargs):
            raise OSError("disk full")
        self.server.say(made("K7QF-M2XP", day="2026-12-03"), made("R4TW-9HNC", requester=SAM, owner="-5", owner_name="Noah"))
        self.exporter.once(first=True)
        entries = self.entries()
        self.assertEqual(entries[CODES["K7QF-M2XP"]]["failure"], {"reason": "snapshot_missing"})
        self.assertEqual(entries[CODES["R4TW-9HNC"]]["failure"], {"reason": "owner_not_found"})
        exporter = self.new_exporter(builder=broken)
        self.server.say(made("P8ZD-3KVA", requester="-7"))
        exporter.once()
        self.assertEqual(self.entries()[CODES["P8ZD-3KVA"]]["failure"], {"reason": "build_failed"})
        self.assertEqual(self.files(), set(), "nothing half-built is left behind")
        check_contract(self, self.document())

    def test_a_code_is_kept_an_hour_past_expiry_then_it_and_its_file_go(self):
        self.server.say(made("K7QF-M2XP"))
        self.exporter.once(first=True)
        name = self.entries()[CODES["K7QF-M2XP"]]["file"]["name"]
        self.server.now = T + DAY + 30
        self.exporter.once()
        self.assertEqual(self.entries()[CODES["K7QF-M2XP"]]["status"], "ready")
        self.assertIn(name, self.files())
        self.server.now = T + DAY + 3600
        self.exporter.once()
        self.assertEqual(self.document()["downloads"], [])
        self.assertEqual(self.files(), set())

    def test_the_document_is_rewritten_on_change_and_every_four_minutes(self):
        self.server.say(made("K7QF-M2XP"))
        self.exporter.once(first=True)
        first = self.document()["generated_at"]
        self.server.now += 60
        self.exporter.once()
        self.assertEqual(self.document()["generated_at"], first, "no change, not due")
        self.server.now += 200
        self.exporter.once()
        self.assertEqual(self.document()["generated_at"], "2026-12-10T17:44:20Z")

    def test_a_restart_keeps_the_list_and_sweeps_leftovers(self):
        self.server.say(made("K7QF-M2XP"))
        self.exporter.once(first=True)
        name = self.entries()[CODES["K7QF-M2XP"]]["file"]["name"]
        files = self.dir / "out" / "files"
        (files / f".{'b' * 32}.mcworld.building.partial").write_bytes(b"half")
        (files / f"{'c' * 32}.mcworld").write_bytes(b"orphan")
        (files / "notes.txt").write_bytes(b"not ours")
        restarted = self.new_exporter(builder=lambda *args, **kwargs: self.fail("nothing to rebuild"))
        self.assertEqual(restarted.once(first=True), 0)
        self.assertEqual(self.files(), {name, "notes.txt"})
        self.assertEqual(list(self.entries()), [CODES["K7QF-M2XP"]])

    def test_settings_are_checked(self):
        for name, value in (("SKYBLOCK_DOWNLOADS_UNIT", "skyblock"), ("SKYBLOCK_DOWNLOADS_LEVEL", "../x"),
                            ("SKYBLOCK_DOWNLOADS_OUT", "relative/out"), ("SKYBLOCK_DOWNLOADS_POLL", "soon")):
            with self.assertRaises(sd.ExporterError):
                sd.settings_from({**self.environment, name: value})
        self.assertEqual(sd.settings_from({**self.environment, "SKYBLOCK_DOWNLOADS_POLL": "0"}).poll, 1.0)

    @unittest.skipUnless(os.name == "posix", "symbolic links need a POSIX system here")
    def test_a_symbolic_link_for_the_published_folder_is_refused(self):
        target = self.dir / "elsewhere"
        target.mkdir()
        link = self.dir / "linked"
        os.symlink(target, link)
        with self.assertRaises(sd.ExporterError):
            sd.Exporter(sd.settings_from({**self.environment, "SKYBLOCK_DOWNLOADS_OUT": str(link)}), run=self.server.run)

    def test_main_reports_bad_settings_and_runs_once(self):
        self.assertEqual(sd.main(["--once"], {}, run=self.server.run), 1)
        self.server.say(made("K7QF-M2XP"))
        self.assertEqual(sd.main(["--once"], self.environment, run=self.server.run, clock=self.server.clock), 0)
        self.assertEqual(self.entries()[CODES["K7QF-M2XP"]]["status"], "ready")


if __name__ == "__main__":
    unittest.main()

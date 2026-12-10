#!/usr/bin/env python3
"""Tests for bedrock_db.py and island_export.py on a small synthetic Bedrock world."""

from __future__ import annotations

import json
import os
import shutil
import struct
import sys
import tempfile
import unittest
import zipfile
import zlib

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, "..", "level-dat"))

import bedrock_db as db  # noqa: E402
import island_export as ex  # noqa: E402
import void_world as nbt  # noqa: E402

PLAYER = -64424508691
OTHER = -111669149692


def compound(**tags) -> dict:
    return dict(tags)


def record(*roots: dict) -> bytes:
    return ex.write_compounds([("", root) for root in roots])


def pos(x: float, y: float, z: float):
    return (nbt.TAG_LIST, (nbt.TAG_FLOAT, [x, y, z]))


def make_table(entries: list[tuple[bytes, int, int, bytes]], compression: int) -> bytes:
    """A one-block LevelDB table of (key, sequence, kind, value), keys already in order."""
    body = bytearray()
    last = b""
    for key, sequence, kind, value in entries:
        internal = key + struct.pack("<Q", sequence << 8 | kind)
        shared = 0
        while shared < min(len(last), len(internal)) and last[shared] == internal[shared]:
            shared += 1
        body += db.varint(shared) + db.varint(len(internal) - shared) + db.varint(len(value))
        body += internal[shared:] + value
        last = internal
    body += struct.pack("<II", 0, 1)
    raw = zlib.compress(bytes(body))[2:-4] if compression == 4 else bytes(body)
    out = bytearray(raw) + bytes([compression]) + b"\0\0\0\0"
    data_handle = db.varint(0) + db.varint(len(raw))
    index = bytearray(db.varint(0) + db.varint(len(last)) + db.varint(len(data_handle)) + last + data_handle)
    index += struct.pack("<II", 0, 1)
    index_handle = db.varint(len(out)) + db.varint(len(index))
    out += index + b"\0" + b"\0\0\0\0"
    meta_handle = db.varint(len(out)) + db.varint(0)
    out += struct.pack("<II", 0, 1)[:0]
    footer = (meta_handle + index_handle).ljust(40, b"\0") + struct.pack("<Q", db.TABLE_MAGIC)
    return bytes(out) + footer


class DatabaseTests(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp(prefix="bedrock-db-test-")

    def tearDown(self):
        shutil.rmtree(self.dir, ignore_errors=True)

    def test_written_database_reads_back_with_good_checksums(self):
        big = bytes(range(256)) * 300  # spans more than one 32 KiB log block
        entries = [(b"a", b"1"), (b"big", big), (b"z" * 40, b"")]
        path = os.path.join(self.dir, "db")
        self.assertEqual(db.write_database(path, entries), 3)
        self.assertEqual(db.read_database(path, lambda key: True), dict(entries))
        with open(os.path.join(path, "000003.log"), "rb") as handle:
            self.assertEqual(len(list(db.log_records(handle.read(), verify=True))), 1)
        with open(os.path.join(path, "CURRENT"), encoding="ascii") as handle:
            self.assertEqual(handle.read(), "MANIFEST-000002\n")

    def test_tables_and_log_resolve_to_the_newest_value_and_respect_deletions(self):
        path = os.path.join(self.dir, "db")
        db.write_database(path, [(b"k-log", b"from-log")])
        # Table 7 is live, table 8 is obsolete (deleted in the MANIFEST) and must be ignored.
        with open(os.path.join(path, "000007.ldb"), "wb") as handle:
            handle.write(make_table([(b"gone", 5, db.VALUE, b"old"), (b"k", 1, db.VALUE, b"table")], 4))
        with open(os.path.join(path, "000008.ldb"), "wb") as handle:
            handle.write(make_table([(b"stale", 1, db.VALUE, b"no")], 0))
        edit = b"".join([db.varint(1), db.varint(len(db.COMPARATOR)), db.COMPARATOR, db.varint(2), db.varint(9),
                         db.varint(3), db.varint(10), db.varint(4), db.varint(20)])
        for number in (7, 8):
            edit += db.varint(7) + db.varint(0) + db.varint(number) + db.varint(1) + db.varint(1) + b"a" + db.varint(1) + b"z"
        edit += db.varint(6) + db.varint(0) + db.varint(8)
        with open(os.path.join(path, "MANIFEST-000002"), "wb") as handle:
            handle.write(db.frame_log([edit]))
        # The current log (9) overwrites k and deletes "gone"; log 3 is older than the log number.
        batch = struct.pack("<QI", 30, 2) + b"\x01" + db.varint(1) + b"k" + db.varint(3) + b"log"
        batch += b"\x00" + db.varint(4) + b"gone"
        with open(os.path.join(path, "000009.log"), "wb") as handle:
            handle.write(db.frame_log([batch]))
        self.assertEqual(db.read_database(path, lambda key: True), {b"k": b"log"})


class ExportTests(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp(prefix="island-export-test-")
        self.world = os.path.join(self.dir, "world")
        os.makedirs(self.world)
        root = {
            "LevelName": (nbt.TAG_STRING, "Skyblock"),
            "RandomSeed": (nbt.TAG_LONG, -8259419961575164769),
            "GameType": (nbt.TAG_INT, 0),
            "Difficulty": (nbt.TAG_INT, 2),
            "IsHardcore": (nbt.TAG_BYTE, 0),
            "SpawnX": (nbt.TAG_INT, 0), "SpawnY": (nbt.TAG_INT, 64), "SpawnZ": (nbt.TAG_INT, 0),
            "commandsEnabled": (nbt.TAG_BYTE, 1),
            "experiments": (nbt.TAG_COMPOUND, {"experiments_ever_used": (nbt.TAG_BYTE, 1), "gametest": (nbt.TAG_BYTE, 1)}),
        }
        with open(os.path.join(self.world, "level.dat"), "wb") as handle:
            handle.write(nbt.serialize_level_dat(10, "", root))
        key = ex.make_chunk_key
        chest = record(compound(id=(nbt.TAG_STRING, "Chest"), x=(nbt.TAG_INT, 1601), y=(nbt.TAG_INT, 70),
                                z=(nbt.TAG_INT, -199990), pairx=(nbt.TAG_INT, 1602), pairz=(nbt.TAG_INT, -199990)))
        ticks = record(compound(tickList=(nbt.TAG_LIST, (nbt.TAG_COMPOUND, [compound(x=(nbt.TAG_INT, 1601), y=(nbt.TAG_INT, 70), z=(nbt.TAG_INT, -199990))]))))
        villager = struct.pack("<q", 77)
        wanderer = struct.pack("<q", 88)
        entries = {
            key(0, 10, 10, 0x2C, b""): b"\x28",                       # home: version
            key(0, 10, 10, 0x2F, b"\x04"): b"home-subchunk",
            key(0, 100, -12500, 0x2F, b"\x04"): b"copy-subchunk",     # an expedition copy
            key(0, 100, -12500, 0x31, b""): chest,
            key(0, 100, -12500, 0x33, b""): ticks,
            key(0, 100, -12500, 0x39, b""): b"spawn-volumes",
            key(1, 2, 2, 0x2F, b"\x00"): b"nether-subchunk",          # the Nether patch
            key(2, 2, 2, 0x2F, b"\x00"): b"end-subchunk",             # the End: never copied
            key(0, 500, 500, 0x2F, b"\x04"): b"someone-else",         # another square
            ex.make_entity_index_key(0, 100, -12500): villager,
            ex.make_entity_index_key(0, 500, 500): wanderer,
            ex.ACTOR + villager: record(compound(identifier=(nbt.TAG_STRING, "minecraft:villager_v2"), Pos=pos(1605.5, 70.0, -199985.5))),
            ex.ACTOR + wanderer: record(compound(identifier=(nbt.TAG_STRING, "minecraft:wandering_trader"), Pos=pos(8000.0, 70.0, 8000.0))),
            b"player_server_a": record(compound(UniqueID=(nbt.TAG_LONG, PLAYER), Pos=pos(1606.0, 71.62, -199986.0),
                                                DimensionId=(nbt.TAG_INT, 0), PlayerGameMode=(nbt.TAG_INT, 0))),
            b"player_server_b": record(compound(UniqueID=(nbt.TAG_LONG, OTHER), Pos=pos(170.0, 70.0, 170.0))),
            b"mobevents": b"not-a-chunk",
            b"DynamicProperties": record(compound(**{"pack": (nbt.TAG_COMPOUND, {"skyblock:arch:1": (nbt.TAG_STRING, "{}")})})),
            b"LevelChunkMetaDataDictionary": b"meta",
        }
        db.write_database(os.path.join(self.world, "db"), sorted(entries.items()))
        self.plan = {
            "version": 1, "slot": 1, "mode": "hardcore", "spawn": {"x": 160, "y": 66, "z": 160},
            "areas": [
                {"label": "islands", "dimension": 0, "from": {"x0": 0, "z0": 0, "x1": 20, "z1": 20}, "move": {"dx": 0, "dz": 0}},
                {"label": "nether", "dimension": 1, "from": {"x0": 0, "z0": 0, "x1": 3, "z1": 3}, "move": {"dx": 0, "dz": 0}},
                {"label": "expedition:village", "dimension": 0, "from": {"x0": 100, "z0": -12500, "x1": 108, "z1": -12492},
                 "move": {"dx": -100, "dz": 12470}},
            ],
        }

    def tearDown(self):
        shutil.rmtree(self.dir, ignore_errors=True)

    def build(self, **overrides):
        plan = {**self.plan, **overrides}
        out = os.path.join(self.dir, "out.mcworld")
        summary = ex.build(self.world, plan, out, "Pat's Skyblock", player_id=PLAYER, seed=1234)
        unpacked = os.path.join(self.dir, "unpacked")
        shutil.rmtree(unpacked, ignore_errors=True)
        with zipfile.ZipFile(out) as archive:
            archive.extractall(unpacked)
        with open(os.path.join(unpacked, "level.dat"), "rb") as handle:
            _, _, level = nbt.parse_level_dat(handle.read())
        return summary, db.read_database(os.path.join(unpacked, "db"), lambda key: True), level

    def test_chunk_keys_are_told_from_other_records(self):
        self.assertEqual(ex.chunk_key(ex.make_chunk_key(0, -3, 7, 0x2F, b"\xfc")), (0, -3, 7, 0x2F, b"\xfc"))
        self.assertEqual(ex.chunk_key(ex.make_chunk_key(1, 2, -9, 0x2C, b"")), (1, 2, -9, 0x2C, b""))
        self.assertIsNone(ex.chunk_key(b"mobevents"))
        self.assertIsNone(ex.chunk_key(b"BiomeData"))
        self.assertEqual(ex.entity_index_key(ex.make_entity_index_key(1, 4, -5)), (1, 4, -5))

    def test_the_download_holds_only_the_players_areas_with_moved_copies(self):
        summary, out, _ = self.build()
        key = ex.make_chunk_key
        self.assertEqual(out[key(0, 10, 10, 0x2F, b"\x04")], b"home-subchunk")
        self.assertEqual(out[key(1, 2, 2, 0x2F, b"\x00")], b"nether-subchunk")
        self.assertEqual(out[key(0, 0, -30, 0x2F, b"\x04")], b"copy-subchunk", "the copy moved by whole chunks")
        self.assertNotIn(key(0, 100, -12500, 0x2F, b"\x04"), out)
        self.assertNotIn(key(0, 0, -30, 0x39, b""), out, "absolute spawn volumes are not half-moved")
        for gone in (key(2, 2, 2, 0x2F, b"\x00"), key(0, 500, 500, 0x2F, b"\x04"), b"mobevents",
                     b"DynamicProperties", b"player_server_a", b"player_server_b", ex.ACTOR + struct.pack("<q", 88)):
            self.assertNotIn(gone, out)
        self.assertEqual(out[b"LevelChunkMetaDataDictionary"], b"meta")
        self.assertEqual(summary["mobs"], 1)

    def test_positions_inside_moved_chunks_move_with_them(self):
        _, out, _ = self.build()
        chest = ex.read_compounds(out[ex.make_chunk_key(0, 0, -30, 0x31, b"")])[0][1]
        self.assertEqual((chest["x"][1], chest["z"][1], chest["pairx"][1], chest["pairz"][1]), (1, -470, 2, -470))
        tick = ex.read_compounds(out[ex.make_chunk_key(0, 0, -30, 0x33, b"")])[0][1]["tickList"][1][1][0]
        self.assertEqual((tick["x"][1], tick["y"][1], tick["z"][1]), (1, 70, -470))
        villager = ex.read_compounds(out[ex.ACTOR + struct.pack("<q", 77)])[0][1]
        self.assertEqual(ex.position_of(villager), [5.5, 70.0, -465.5])
        self.assertEqual(out[ex.make_entity_index_key(0, 0, -30)], struct.pack("<q", 77))

    def test_the_player_comes_along_where_they_stood_and_nobody_else(self):
        summary, out, _ = self.build()
        me = ex.read_compounds(out[ex.LOCAL_PLAYER])[0][1]
        self.assertEqual(summary["player"], "expedition:village")
        self.assertEqual(ex.position_of(me)[0], 6.0)
        self.assertEqual(me["PlayerGameMode"][1], 5)
        self.assertEqual(me["UniqueID"][1], PLAYER)

    def test_a_player_standing_outside_their_areas_starts_on_the_home_spawn(self):
        plan = json.loads(json.dumps(self.plan))
        plan["areas"] = plan["areas"][:2]
        summary, out, _ = self.build(areas=plan["areas"])
        me = ex.read_compounds(out[ex.LOCAL_PLAYER])[0][1]
        self.assertEqual(summary["player"], "spawn")
        self.assertEqual(ex.position_of(me)[0], 160.5)

    def test_the_world_plays_as_the_chosen_mode_with_its_own_seed_and_no_experiments(self):
        for mode, hardcore in (("hardcore", 1), ("survival", 0)):
            _, _, level = self.build(mode=mode)
            self.assertEqual(level["IsHardcore"][1], hardcore, mode)
            self.assertEqual(level["GameType"][1], 0)
            self.assertEqual(level["RandomSeed"][1], 1234, "a seed of its own, never the server's")
            self.assertEqual(level["LevelName"][1], "Pat's Skyblock")
            self.assertEqual((level["SpawnX"][1], level["SpawnY"][1], level["SpawnZ"][1]), (160, 66, 160))
            self.assertEqual(level["commandsEnabled"][1], 0)
            self.assertNotIn("gametest", level["experiments"][1])
        self.assertEqual(level["Difficulty"][1], 2, "Survival keeps the server's difficulty")

    def test_chunk_list_areas_copy_only_their_chunks(self):
        areas = self.plan["areas"][:1] + [{"label": "nether-explored", "dimension": 1, "chunks": [[2, 2]], "move": {"dx": 0, "dz": 0}}]
        _, out, _ = self.build(areas=areas)
        self.assertIn(ex.make_chunk_key(1, 2, 2, 0x2F, b"\x00"), out)

    def test_bad_plans_are_refused(self):
        bad = [
            {**self.plan, "version": 2},
            {**self.plan, "mode": "creative"},
            {**self.plan, "areas": []},
            {**self.plan, "areas": self.plan["areas"] + [{**self.plan["areas"][0], "label": "again"}]},
            {**self.plan, "areas": [{**self.plan["areas"][1], "move": {"dx": 1, "dz": 0}}]},
        ]
        for plan in bad:
            with self.assertRaises(ex.ExportError):
                ex.load_plan(plan)

    def test_strings_that_are_not_utf8_come_back_byte_for_byte(self):
        raw = b"\x0a\x00\x00\x08" + struct.pack("<H", 4) + b"name" + struct.pack("<H", 3) + b"ab\xed" + b"\x00"
        self.assertEqual(ex.write_compounds(ex.read_compounds(raw)), raw)

    def test_saved_add_on_values_can_be_read_from_a_copy(self):
        self.assertEqual(ex.dynamic_properties(self.world), {"skyblock:arch:1": "{}"})


if __name__ == "__main__":
    unittest.main()

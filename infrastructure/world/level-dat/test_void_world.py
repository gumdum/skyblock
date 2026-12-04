#!/usr/bin/env python3
"""Tests for void_world.py using a synthetic Bedrock level.dat."""

from __future__ import annotations

import json
import os
import struct
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import void_world as vw  # noqa: E402


def sample_root() -> dict:
    return {
        "LevelName": (vw.TAG_STRING, "Skyblock"),
        "Generator": (vw.TAG_INT, 1),
        "RandomSeed": (vw.TAG_LONG, -1234567890123),
        "SpawnX": (vw.TAG_INT, 12),
        "SpawnY": (vw.TAG_INT, 32767),
        "SpawnZ": (vw.TAG_INT, -8),
        "rainLevel": (vw.TAG_FLOAT, 0.5),
        "commandsEnabled": (vw.TAG_BYTE, 1),
        "NetworkVersion": (vw.TAG_SHORT, 7),
        "seedDouble": (vw.TAG_DOUBLE, 1.25),
        "lastOpenedWithVersion": (vw.TAG_LIST, (vw.TAG_INT, [1, 26, 66, 1, 0])),
        "abilities": (vw.TAG_COMPOUND, {"flying": (vw.TAG_BYTE, 0), "walkSpeed": (vw.TAG_FLOAT, 0.25)}),
        "bytes": (vw.TAG_BYTE_ARRAY, [1, -2, 3]),
        "ints": (vw.TAG_INT_ARRAY, [7, -8]),
        "longs": (vw.TAG_LONG_ARRAY, [9]),
        "emptyList": (vw.TAG_LIST, (vw.TAG_END, [])),
    }


class VoidWorldTest(unittest.TestCase):
    def test_round_trip_is_byte_exact(self) -> None:
        data = vw.serialize_level_dat(10, "", sample_root())
        version, name, root = vw.parse_level_dat(data)
        self.assertEqual((version, name), (10, ""))
        self.assertEqual(root, sample_root())
        self.assertEqual(vw.serialize_level_dat(version, name, root), data)

    def test_header_length_matches_payload(self) -> None:
        data = vw.serialize_level_dat(10, "", sample_root())
        version, length = struct.unpack("<ii", data[:8])
        self.assertEqual(version, 10)
        self.assertEqual(length, len(data) - 8)

    def test_bad_header_length_is_rejected(self) -> None:
        data = bytearray(vw.serialize_level_dat(10, "", sample_root()))
        data[4] ^= 1
        with self.assertRaises(vw.NbtError):
            vw.parse_level_dat(bytes(data))

    def test_make_void_sets_only_target_keys(self) -> None:
        root = sample_root()
        before = vw.make_void(root, (0, 64, 0))
        self.assertEqual(before["Generator"], 1)
        self.assertIsNone(before["FlatWorldLayers"])
        self.assertEqual(root["Generator"], (vw.TAG_INT, 2))
        self.assertEqual((root["SpawnX"][1], root["SpawnY"][1], root["SpawnZ"][1]), (0, 64, 0))
        layers = json.loads(root["FlatWorldLayers"][1])
        self.assertEqual(layers["block_layers"], [{"block_name": "minecraft:air", "count": 1}])
        untouched = {k: v for k, v in sample_root().items() if k not in before}
        self.assertEqual({k: root[k] for k in untouched}, untouched)

    def test_cli_rewrites_file_and_dry_run_does_not(self) -> None:
        data = vw.serialize_level_dat(10, "", sample_root())
        with tempfile.TemporaryDirectory() as directory:
            path = os.path.join(directory, "level.dat")
            with open(path, "wb") as handle:
                handle.write(data)
            with open(os.devnull, "w") as null:
                stdout, sys.stdout = sys.stdout, null
                try:
                    vw.main([path, "--dry-run"])
                    with open(path, "rb") as handle:
                        self.assertEqual(handle.read(), data)
                    vw.main([path, "--spawn", "4", "70", "-4"])
                finally:
                    sys.stdout = stdout
            with open(path, "rb") as handle:
                _, _, root = vw.parse_level_dat(handle.read())
            self.assertEqual(root["Generator"][1], 2)
            self.assertEqual((root["SpawnX"][1], root["SpawnY"][1], root["SpawnZ"][1]), (4, 70, -4))
            self.assertEqual(root["LevelName"][1], "Skyblock")
            self.assertEqual(sorted(os.listdir(directory)), ["level.dat"])


if __name__ == "__main__":
    unittest.main()

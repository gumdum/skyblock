#!/usr/bin/env python3
"""Tests for beta_apis.py using a synthetic Bedrock level.dat."""

from __future__ import annotations

import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import beta_apis  # noqa: E402
import void_world as vw  # noqa: E402
from test_void_world import sample_root  # noqa: E402


def quietly(function, *args):
    with open(os.devnull, "w") as null:
        stdout, sys.stdout = sys.stdout, null
        try:
            return function(*args)
        finally:
            sys.stdout = stdout


class BetaApisTest(unittest.TestCase):
    def test_adds_the_experiments_compound_when_missing(self) -> None:
        root = sample_root()
        self.assertEqual(beta_apis.enable_beta_apis(root), {})
        self.assertEqual(root["experiments"], (vw.TAG_COMPOUND, {
            "gametest": (vw.TAG_BYTE, 1), "experiments_ever_used": (vw.TAG_BYTE, 1),
            "saved_with_toggled_experiments": (vw.TAG_BYTE, 1)}))

    def test_keeps_other_experiments_and_every_other_tag(self) -> None:
        root = sample_root()
        root["experiments"] = (vw.TAG_COMPOUND, {"experiments_ever_used": (vw.TAG_BYTE, 0), "data_driven_items": (vw.TAG_BYTE, 1)})
        before = beta_apis.enable_beta_apis(root)
        self.assertEqual(before, {"experiments_ever_used": 0, "data_driven_items": 1})
        flags = root["experiments"][1]
        self.assertEqual(list(flags), ["experiments_ever_used", "data_driven_items", "gametest", "saved_with_toggled_experiments"])
        self.assertEqual(flags["data_driven_items"], (vw.TAG_BYTE, 1))
        self.assertEqual({k: v for k, v in root.items() if k != "experiments"}, sample_root())

    def test_refuses_odd_tag_types(self) -> None:
        root = sample_root()
        root["experiments"] = (vw.TAG_INT, 1)
        with self.assertRaises(vw.NbtError):
            beta_apis.enable_beta_apis(root)
        root["experiments"] = (vw.TAG_COMPOUND, {"gametest": (vw.TAG_STRING, "on")})
        with self.assertRaises(vw.NbtError):
            beta_apis.enable_beta_apis(root)

    def test_cli_writes_and_dry_run_does_not(self) -> None:
        data = vw.serialize_level_dat(10, "", sample_root())
        with tempfile.TemporaryDirectory() as directory:
            path = os.path.join(directory, "level.dat")
            with open(path, "wb") as handle:
                handle.write(data)
            os.chmod(path, 0o640)
            quietly(beta_apis.main, [path, "--dry-run"])
            with open(path, "rb") as handle:
                self.assertEqual(handle.read(), data)
            quietly(beta_apis.main, [path])
            with open(path, "rb") as handle:
                _, _, root = vw.parse_level_dat(handle.read())
            self.assertEqual(root["experiments"][1]["gametest"], (vw.TAG_BYTE, 1))
            self.assertEqual(root["LevelName"][1], "Skyblock")
            self.assertEqual(os.stat(path).st_mode & 0o777, 0o640)
            self.assertEqual(sorted(os.listdir(directory)), ["level.dat"])


if __name__ == "__main__":
    unittest.main()

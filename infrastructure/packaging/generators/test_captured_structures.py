"""The copies of Minecraft's own structures are committed, current, and exact to their captures."""

from __future__ import annotations

import unittest

import captured_structures as gen
from test_expedition_structures import read_nbt


class CapturedStructuresTest(unittest.TestCase):
    def test_committed_files_are_current(self):
        self.assertEqual(gen.main(["--check"]), 0, "run infrastructure/packaging/generators/captured_structures.py")

    def test_every_block_of_the_crop_is_in_the_file(self):
        for name, rules in gen.manifest().items():
            grid = gen.crop(gen.read_grid(gen.CAPTURES / f"{rules.get('grid', name)}.grid"), rules.get("crop"))
            _, root = read_nbt(gen.structure(grid, rules))
            self.assertEqual(root["size"], list(grid["size"]))
            palette = root["structure"]["palette"]["default"]["block_palette"]
            first = root["structure"]["block_indices"][0]
            self.assertEqual(len(first), len(grid["indices"]))
            for flat in range(0, len(first), 997):  # a spread of blocks, name and states
                name_, states, _ = gen.parse_key(grid["keys"][grid["indices"][flat]])
                entry = palette[first[flat]]
                self.assertEqual(entry["name"], name_)
                self.assertEqual({key: (bool(value) if isinstance(states.get(key), bool) else value) for key, value in entry["states"].items()}, states)

    def test_outpost_banners_are_the_ominous_banner(self):
        rules = gen.manifest()["pillager_outpost"]
        grid = gen.crop(gen.read_grid(gen.CAPTURES / f"{rules['grid']}.grid"), rules["crop"])
        _, root = read_nbt(gen.structure(grid, rules))
        banners = [entry["block_entity_data"] for entry in root["structure"]["palette"]["default"]["block_position_data"].values()]
        self.assertEqual(len(banners), 8)
        self.assertTrue(all(banner["id"] == "Banner" and banner["Type"] == 1 for banner in banners))


if __name__ == "__main__":
    unittest.main()

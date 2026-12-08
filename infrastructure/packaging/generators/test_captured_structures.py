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

    def test_spawners_hold_their_mob_and_fire_is_not_kept(self):
        for name, mob, count in (("stronghold", "silverfish", 1), ("mineshaft", "cave_spider", 4)):
            rules = gen.manifest()[name]
            grid = gen.crop(gen.read_grid(gen.CAPTURES / f"{rules['grid']}.grid"), rules["crop"])
            _, root = read_nbt(gen.structure(grid, rules))
            spawners = [entry["block_entity_data"] for entry in root["structure"]["palette"]["default"]["block_position_data"].values() if entry["block_entity_data"]["id"] == "MobSpawner"]
            self.assertEqual(len(spawners), count, name)
            self.assertTrue(all(spawner["EntityIdentifier"] == f"minecraft:{mob}" for spawner in spawners), name)
            names = {entry["name"] for entry in root["structure"]["palette"]["default"]["block_palette"]}
            self.assertNotIn("minecraft:fire", names, name)
        rules = gen.manifest()["mineshaft"]
        raw = gen.read_grid(gen.CAPTURES / f"{rules['grid']}.grid")
        self.assertTrue(any(key.startswith("minecraft:fire|") for key in raw["keys"]), "the mineshaft's reading had fire to leave out")

    def test_big_copies_are_tiles_no_wider_than_a_structure_block_saves(self):
        for name, rules in gen.manifest().items():
            grid = gen.crop(gen.read_grid(gen.CAPTURES / f"{rules.get('grid', name)}.grid"), rules.get("crop"))
            parts = gen.tiles(grid)
            self.assertEqual(sum(part["size"][0] * part["size"][2] for _, part in parts), grid["size"][0] * grid["size"][2], name)
            for suffix, part in parts:
                self.assertLessEqual(part["size"][0], gen.TILE, f"{name}{suffix}")
                self.assertLessEqual(part["size"][2], gen.TILE, f"{name}{suffix}")
        # 82 x 82 across in 20-wide tiles: 5 x 5 (one placed a tick, so none holds a tick for long).
        self.assertEqual(len(gen.tiles(gen.crop(gen.read_grid(gen.CAPTURES / "monument.grid"), gen.manifest()["monument"]["crop"]))), 25)

    def test_leaves_never_decay_and_suspicious_sand_has_its_loot(self):
        self.assertTrue(gen.parse_key('minecraft:oak_leaves|{"persistent_bit":false,"update_bit":false}')[1]["persistent_bit"])
        rules = gen.manifest()["desert_temple"]
        grid = gen.crop(gen.read_grid(gen.CAPTURES / f"{rules['grid']}.grid"), rules["crop"])
        _, root = read_nbt(gen.structure(grid, rules))
        brushable = [entry["block_entity_data"] for entry in root["structure"]["palette"]["default"]["block_position_data"].values()]
        self.assertEqual(len(brushable), 9)
        self.assertTrue(all(entry["id"] == "BrushableBlock" and entry["LootTable"] == "loot_tables/entities/desert_pyramid_brushable_block.json" for entry in brushable))


    def test_double_chests_name_each_other(self):
        rules = gen.manifest()["mansion"]
        grid = gen.crop(gen.read_grid(gen.CAPTURES / f"{rules['grid']}.grid"), rules["crop"])
        found = {}
        for suffix, part in gen.tiles(grid):
            _, root = read_nbt(gen.structure(part, rules))
            for entry in root["structure"]["palette"]["default"]["block_position_data"].values():
                chest = entry["block_entity_data"]
                if "pairx" in chest:
                    found[(suffix, chest["x"], chest["y"], chest["z"])] = chest
        self.assertEqual(len(found), 26)
        leads = 0
        for (suffix, x, y, z), chest in found.items():
            self.assertEqual(chest["id"], "Chest")
            partner = found[(suffix, chest["pairx"], y, chest["pairz"])]
            self.assertEqual((partner["pairx"], partner["pairz"]), (x, z))
            leads += chest["pairlead"]
        self.assertEqual(leads, 13)


if __name__ == "__main__":
    unittest.main()

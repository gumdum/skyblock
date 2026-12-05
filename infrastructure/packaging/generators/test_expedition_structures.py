"""The expedition structure files are committed, current, and say what the add-on needs."""

from __future__ import annotations

import re
import struct
import unittest
from pathlib import Path

import expedition_structures as gen


def read_nbt(data: bytes):
    """Parses little-endian NBT back into plain Python values: (root name, value)."""
    position = 0

    def take(fmt: str):
        nonlocal position
        values = struct.unpack_from(fmt, data, position)
        position += struct.calcsize(fmt)
        return values[0]

    def text() -> str:
        nonlocal position
        length = take("<H")
        value = data[position:position + length].decode("utf-8")
        position += length
        return value

    def payload(tag: int):
        if tag == 1:
            return take("<b")
        if tag == 2:
            return take("<h")
        if tag == 3:
            return take("<i")
        if tag == 5:
            return take("<f")
        if tag == 8:
            return text()
        if tag == 9:
            item_tag = take("<b")
            return [payload(item_tag) for _ in range(take("<i"))]
        if tag == 10:
            out = {}
            while (inner := take("<b")) != 0:
                key = text()
                out[key] = payload(inner)
            return out
        raise AssertionError(f"unexpected tag {tag}")

    assert take("<b") == 10
    name = text()
    root = payload(10)
    assert position == len(data), "trailing bytes"
    return name, root


class ExpeditionStructuresTest(unittest.TestCase):
    def test_committed_files_are_current(self):
        self.assertEqual(gen.main(["--check"]), 0, "run infrastructure/packaging/generators/expedition_structures.py")

    def test_spawners_spawn_their_mob(self):
        for mob in gen.SPAWNERS:
            _, root = read_nbt(gen.spawner(mob))
            self.assertEqual(root["format_version"], 1)
            self.assertEqual(root["size"], [1, 1, 1])
            palette = root["structure"]["palette"]["default"]
            self.assertEqual(palette["block_palette"][0]["name"], "minecraft:mob_spawner")
            self.assertEqual(root["structure"]["block_indices"], [[0], [-1]])
            entity = palette["block_position_data"]["0"]["block_entity_data"]
            self.assertEqual(entity["id"], "MobSpawner")
            self.assertEqual(entity["EntityIdentifier"], f"minecraft:{mob}")

    def test_signs_glow_and_are_waxed(self):
        for facing, direction in gen.SIGN_FACING.items():
            _, root = read_nbt(gen.glow_sign(facing))
            palette = root["structure"]["palette"]["default"]
            self.assertEqual(palette["block_palette"][0], {"name": gen.SIGN_BLOCK, "states": {"facing_direction": direction}, "version": gen.BLOCK_VERSION})
            entity = palette["block_position_data"]["0"]["block_entity_data"]
            self.assertEqual((entity["id"], entity["IsWaxed"], entity["FrontText"]["GlowingText"]), ("Sign", 1, 1))

    def test_names_match_the_script(self):
        source = (gen.ROOT / "domain/expeditions/blueprints/dungeon.js").read_text(encoding="utf-8")
        mobs = re.search(r"DUNGEON_SPAWNERS = Object\.freeze\(\[([^\]]*)\]", source).group(1)
        mineshaft = (gen.ROOT / "domain/expeditions/blueprints/mineshaft.js").read_text(encoding="utf-8")
        cave = re.search(r"MINESHAFT_SPAWNER = '(\w+)'", mineshaft).group(1)
        self.assertEqual(set(re.findall(r"'(\w+)'", mobs)) | {cave}, set(gen.SPAWNERS))
        writer = (gen.ROOT / "infrastructure/structure-placement/expedition-writer.js").read_text(encoding="utf-8")
        facing = re.search(r"FACING_DIRECTION = Object\.freeze\(\{([^}]*)\}", writer).group(1)
        self.assertEqual(dict((key, int(value)) for key, value in re.findall(r"(\w+): (\d+)", facing)), gen.SIGN_FACING)
        self.assertIn("gumdum_expeditions:glow_sign_", writer)
        self.assertIn("gumdum_expeditions:spawner_", source)
        self.assertEqual(gen.OUT_DIR.name, "gumdum_expeditions")


if __name__ == "__main__":
    unittest.main()

#!/usr/bin/env python3
"""Generate the gumdum_skyblock_expeditions behaviour-pack structure files.

A script can place a monster spawner block but cannot set what it spawns, and can write a sign
but cannot make its text glow. Both are block-entity data, which a .mcstructure file can carry,
so the add-on places these one-block structures instead (structureManager.place):

  gumdum_expeditions:spawner_<mob>      a monster spawner: the dungeon's (zombie, skeleton, spider)
                                        and the mineshaft's (cave_spider)
  gumdum_expeditions:glow_sign_<facing> a waxed spruce wall sign with glowing front text, facing
                                        north, south, east, or west; the script writes its text

A .mcstructure file is little-endian NBT. The output is committed so the pack can be read and
reviewed; test_expedition_structures.py fails when it drifts from this generator.

Usage:
  expedition_structures.py            write the files
  expedition_structures.py --check    exit 1 if the committed files differ
"""

from __future__ import annotations

import argparse
import struct
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
OUT_DIR = ROOT / "infrastructure/packaging/addons/gumdum_skyblock_expeditions/behavior-pack/structures/gumdum_expeditions"

# Block palette version 1.21.60: older versions are upgraded by the game when the file loads.
BLOCK_VERSION = (1 << 24) | (21 << 16) | (60 << 8)

# Must match domain/expeditions/blueprints/dungeon.js (DUNGEON_SPAWNERS).
SPAWNERS = {
    # mob: (display width, display height)
    "zombie": (0.6, 1.9),
    "skeleton": (0.6, 1.99),
    "spider": (1.4, 0.9),
    "cave_spider": (0.7, 0.5),
}
# Must match infrastructure/structure-placement/expedition-writer.js (FACING_DIRECTION).
SIGN_FACING = {"north": 2, "south": 3, "west": 4, "east": 5}
SIGN_BLOCK = "minecraft:spruce_wall_sign"
BLACK = -16777216  # 0xFF000000 as a signed int: black text, as a fresh sign has


# ---- a minimal little-endian NBT writer ------------------------------------------------------
class Byte(int):
    TAG = 1


class Short(int):
    TAG = 2


class Int(int):
    TAG = 3


class Float(float):
    TAG = 5


class String(str):
    TAG = 8


class List(list):
    TAG = 9

    def __init__(self, tag: int, items):
        super().__init__(items)
        self.item_tag = tag


class Compound(dict):
    TAG = 10


def _name(text: str) -> bytes:
    data = text.encode("utf-8")
    return struct.pack("<H", len(data)) + data


def _payload(value) -> bytes:
    if isinstance(value, Byte):
        return struct.pack("<b", value)
    if isinstance(value, Short):
        return struct.pack("<h", value)
    if isinstance(value, Int):
        return struct.pack("<i", value)
    if isinstance(value, Float):
        return struct.pack("<f", value)
    if isinstance(value, String):
        return _name(value)
    if isinstance(value, List):
        return struct.pack("<bi", value.item_tag, len(value)) + b"".join(_payload(item) for item in value)
    if isinstance(value, Compound):
        out = b""
        for key, item in value.items():
            out += struct.pack("<b", item.TAG) + _name(key) + _payload(item)
        return out + b"\x00"
    raise TypeError(f"no NBT tag for {value!r}")


def nbt_file(root: Compound) -> bytes:
    return struct.pack("<b", Compound.TAG) + _name("") + _payload(root)


# ---- one-block structures --------------------------------------------------------------------
def one_block(name: str, states: Compound, block_entity: Compound) -> bytes:
    block_entity = Compound({**block_entity, "isMovable": Byte(1), "x": Int(0), "y": Int(0), "z": Int(0)})
    return nbt_file(Compound({
        "format_version": Int(1),
        "size": List(Int.TAG, [Int(1), Int(1), Int(1)]),
        "structure": Compound({
            "block_indices": List(List.TAG, [List(Int.TAG, [Int(0)]), List(Int.TAG, [Int(-1)])]),
            "entities": List(Compound.TAG, []),
            "palette": Compound({
                "default": Compound({
                    "block_palette": List(Compound.TAG, [Compound({"name": String(name), "states": states, "version": Int(BLOCK_VERSION)})]),
                    "block_position_data": Compound({"0": Compound({"block_entity_data": block_entity})}),
                }),
            }),
        }),
        "structure_world_origin": List(Int.TAG, [Int(0), Int(0), Int(0)]),
    }))


def spawner(mob: str) -> bytes:
    width, height = SPAWNERS[mob]
    return one_block("minecraft:mob_spawner", Compound(), Compound({
        "id": String("MobSpawner"),
        "EntityIdentifier": String(f"minecraft:{mob}"),
        "Delay": Short(20),
        "MinSpawnDelay": Short(200),
        "MaxSpawnDelay": Short(800),
        "SpawnCount": Short(4),
        "MaxNearbyEntities": Short(6),
        "RequiredPlayerRange": Short(16),
        "SpawnRange": Short(4),
        "DisplayEntityWidth": Float(width),
        "DisplayEntityHeight": Float(height),
        "DisplayEntityScale": Float(1.0),
    }))


def sign_side(glowing: bool) -> Compound:
    return Compound({
        "Text": String(""),
        "TextOwner": String(""),
        "SignTextColor": Int(BLACK),
        "GlowingText": Byte(1 if glowing else 0),
        "HideGlowOutline": Byte(0),
        "PersistFormatting": Byte(1),
    })


def glow_sign(facing: str) -> bytes:
    return one_block(SIGN_BLOCK, Compound({"facing_direction": Int(SIGN_FACING[facing])}), Compound({
        "id": String("Sign"),
        "IsWaxed": Byte(1),
        "FrontText": sign_side(True),
        "BackText": sign_side(False),
    }))


def files() -> dict[str, bytes]:
    out = {f"spawner_{mob}.mcstructure": spawner(mob) for mob in SPAWNERS}
    out.update({f"glow_sign_{facing}.mcstructure": glow_sign(facing) for facing in SIGN_FACING})
    return out


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args(argv)
    wanted = files()
    if args.check:
        stale = [name for name, data in wanted.items() if not (OUT_DIR / name).is_file() or (OUT_DIR / name).read_bytes() != data]
        # capture_*.mcstructure files are captured_structures.py's, checked there.
        extra = sorted(path.name for path in OUT_DIR.glob("*.mcstructure") if path.name not in wanted and not path.name.startswith("capture_")) if OUT_DIR.is_dir() else []
        if stale or extra:
            print(f"expedition structures out of date: {', '.join(stale + extra)}", file=sys.stderr)
            return 1
        return 0
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    for name, data in wanted.items():
        (OUT_DIR / name).write_bytes(data)
    print(f"wrote {len(wanted)} structures to {OUT_DIR.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

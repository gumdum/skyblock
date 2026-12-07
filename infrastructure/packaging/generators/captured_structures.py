#!/usr/bin/env python3
"""Generate the expeditions' copies of Minecraft's own structures from captures.

Gumdum (2026-12-07): every expedition but the Village, the Dungeon, and the Geode is to copy the
game's own structure exactly, with the real ground round it. Bedrock will not place most of its
structures from a script (PHASE-2, the 2026-12-04 throwaway test), so each one was generated in a
normal world on a throwaway server and read block by block, with every block's states, by a
throwaway-only script. Those readings are committed under infrastructure/packaging/captures/
(<name>.grid), and this generator turns each into a .mcstructure file the add-on places with
structureManager.place:

  gumdum_expeditions:capture_<name>

A script cannot read block-entity data (a chest's loot table, a spawner's mob, a banner's pattern),
so captures.json gives it for each capture: the loot table for its chests, the mob for its
spawners, and whether its banners are the ominous banner.

A .mcstructure file is little-endian NBT. The output is committed so the pack can be read and
reviewed; test_captured_structures.py fails when it drifts from this generator.

Usage:
  captured_structures.py            write the files
  captured_structures.py --check    exit 1 if the committed files differ
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from expedition_structures import BLOCK_VERSION, OUT_DIR, ROOT, Byte, Compound, Float, Int, List, Short, String, nbt_file

CAPTURES = ROOT / "infrastructure/packaging/captures"
PREFIX = "capture_"


# ---- reading a capture -------------------------------------------------------------------------
def read_grid(path: Path) -> dict:
    """A capture's box: origin, size (x, y, z), palette keys, and one palette index per block in
    .mcstructure order (x, then y, then z fastest)."""
    head = None
    palette: dict[int, list] = {}
    runs: dict[int, list] = {}
    entities: list = []
    for line in path.read_text(encoding="utf-8").splitlines():
        parts = line.split(" ", 2)
        if len(parts) < 3:
            continue
        tag, _, rest = parts
        if tag == "GRID-HEAD":
            head = json.loads(rest)
        elif tag in ("GRID-PALETTE", "GRID-RUNS"):
            start, data = rest.split(" ", 1)
            (palette if tag == "GRID-PALETTE" else runs)[int(start)] = json.loads(data)
        elif tag == "GRID-ENTITIES":
            entities = json.loads(rest)
    if head is None:
        raise ValueError(f"{path}: no GRID-HEAD line")
    keys = [key for start in sorted(palette) for key in palette[start]]
    flat = [value for start in sorted(runs) for value in runs[start]]
    indices: list[int] = []
    for value, count in zip(flat[0::2], flat[1::2]):
        indices.extend([value] * count)
    (x1, y1, z1), (x2, y2, z2) = head["from"], head["to"]
    size = (x2 - x1 + 1, y2 - y1 + 1, z2 - z1 + 1)
    if len(indices) != size[0] * size[1] * size[2]:
        raise ValueError(f"{path}: {len(indices)} blocks for a {size} box")
    if head.get("unloaded"):
        raise ValueError(f"{path}: {head['unloaded']} blocks were not loaded when it was read")
    return {"origin": (x1, y1, z1), "size": size, "keys": keys, "indices": indices, "entities": entities}


def parse_key(key: str) -> tuple[str, dict, bool]:
    """'minecraft:stone_stairs|{"weirdo_direction":1}|w' -> (name, states, waterlogged)."""
    parts = key.split("|")
    return parts[0], json.loads(parts[1]), len(parts) > 2 and parts[2] == "w"


def crop(grid: dict, box: dict | None) -> dict:
    """The part of a capture inside `box` ({from, to} in world coordinates), or all of it."""
    if not box:
        return grid
    ox, oy, oz = grid["origin"]
    sx, sy, sz = grid["size"]
    (x1, y1, z1), (x2, y2, z2) = box["from"], box["to"]
    if not (ox <= x1 <= x2 < ox + sx and oy <= y1 <= y2 < oy + sy and oz <= z1 <= z2 < oz + sz):
        raise ValueError(f"crop box {box} is outside the capture")
    indices = []
    for x in range(x1, x2 + 1):
        for y in range(y1, y2 + 1):
            for z in range(z1, z2 + 1):
                indices.append(grid["indices"][((x - ox) * sy + (y - oy)) * sz + (z - oz)])
    return {**grid, "origin": (x1, y1, z1), "size": (x2 - x1 + 1, y2 - y1 + 1, z2 - z1 + 1), "indices": indices}


# ---- writing a structure -----------------------------------------------------------------------
def state_tag(value):
    if isinstance(value, bool):
        return Byte(1 if value else 0)
    if isinstance(value, int):
        return Int(value)
    if isinstance(value, str):
        return String(value)
    raise TypeError(f"no NBT tag for block state {value!r}")


def block_entity(name: str, rules: dict) -> Compound | None:
    """Block-entity data for a block, from the capture's rules, or None for none."""
    if name in ("minecraft:chest", "minecraft:trapped_chest", "minecraft:barrel") and rules.get("loot"):
        return Compound({
            "id": String("Barrel" if name == "minecraft:barrel" else "Chest"),
            "Findable": Byte(0),
            "Items": List(Compound.TAG, []),
            "LootTable": String(f"loot_tables/{rules['loot']}.json"),
            "LootTableSeed": Int(0),
        })
    if name == "minecraft:mob_spawner" and rules.get("spawner"):
        return Compound({
            "id": String("MobSpawner"),
            "EntityIdentifier": String(f"minecraft:{rules['spawner']}"),
            "Delay": Short(20),
            "MinSpawnDelay": Short(200),
            "MaxSpawnDelay": Short(800),
            "SpawnCount": Short(4),
            "MaxNearbyEntities": Short(6),
            "RequiredPlayerRange": Short(16),
            "SpawnRange": Short(4),
            "DisplayEntityWidth": Float(0.8),
            "DisplayEntityHeight": Float(0.8),
            "DisplayEntityScale": Float(1.0),
        })
    if name in ("minecraft:wall_banner", "minecraft:standing_banner") and rules.get("ominous_banners"):
        return Compound({"id": String("Banner"), "Base": Int(15), "Type": Int(1), "Patterns": List(Compound.TAG, [])})
    return None


def structure(grid: dict, rules: dict) -> bytes:
    keys = grid["keys"]
    sx, sy, sz = grid["size"]
    parsed = [parse_key(key) for key in keys]
    # Palette: one entry per block type and states (waterlogging is the second layer), and water.
    names = {}
    palette = []
    for name, states, _ in parsed:
        entry = (name, json.dumps(states, sort_keys=True))
        if entry not in names:
            names[entry] = len(palette)
            palette.append(Compound({
                "name": String(name),
                "states": Compound({key: state_tag(value) for key, value in sorted(states.items())}),
                "version": Int(BLOCK_VERSION),
            }))
    water_key = ("minecraft:water", json.dumps({"liquid_depth": 0}))
    if any(waterlogged for _, _, waterlogged in parsed) and water_key not in names:
        names[water_key] = len(palette)
        palette.append(Compound({"name": String("minecraft:water"), "states": Compound({"liquid_depth": Int(0)}), "version": Int(BLOCK_VERSION)}))
    first, second = [], []
    position_data = {}
    for flat, index in enumerate(grid["indices"]):
        name, states, waterlogged = parsed[index]
        first.append(Int(names[(name, json.dumps(states, sort_keys=True))]))
        second.append(Int(names[water_key] if waterlogged else -1))
        entity = block_entity(name, rules)
        if entity is not None:
            x, rest = divmod(flat, sy * sz)
            y, z = divmod(rest, sz)
            position_data[str(flat)] = Compound({"block_entity_data": Compound({
                **entity, "isMovable": Byte(1), "x": Int(x), "y": Int(y), "z": Int(z),
            })})
    return nbt_file(Compound({
        "format_version": Int(1),
        "size": List(Int.TAG, [Int(sx), Int(sy), Int(sz)]),
        "structure": Compound({
            "block_indices": List(List.TAG, [List(Int.TAG, first), List(Int.TAG, second)]),
            "entities": List(Compound.TAG, []),
            "palette": Compound({
                "default": Compound({
                    "block_palette": List(Compound.TAG, palette),
                    "block_position_data": Compound(position_data),
                }),
            }),
        }),
        "structure_world_origin": List(Int.TAG, [Int(0), Int(0), Int(0)]),
    }))


def manifest() -> dict:
    return json.loads((CAPTURES / "captures.json").read_text(encoding="utf-8"))


def files() -> dict[str, bytes]:
    out = {}
    for name, rules in manifest().items():
        grid = crop(read_grid(CAPTURES / f"{rules.get('grid', name)}.grid"), rules.get("crop"))
        out[f"{PREFIX}{name}.mcstructure"] = structure(grid, rules)
    return out


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args(argv)
    wanted = files()
    if args.check:
        stale = [name for name, data in wanted.items() if not (OUT_DIR / name).is_file() or (OUT_DIR / name).read_bytes() != data]
        extra = sorted(path.name for path in OUT_DIR.glob(f"{PREFIX}*.mcstructure") if path.name not in wanted) if OUT_DIR.is_dir() else []
        if stale or extra:
            print(f"captured structures out of date: {', '.join(stale + extra)}", file=sys.stderr)
            return 1
        return 0
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    for name, data in wanted.items():
        (OUT_DIR / name).write_bytes(data)
    print(f"wrote {len(wanted)} captured structures to {OUT_DIR.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

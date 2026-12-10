#!/usr/bin/env python3
"""Build a player's island download (.mcworld) from a copy of the Skyblock world.

The game's rules decide what a download holds (domain/island-export/export-plan.js): areas of
whole chunks, each in a dimension, some moved by whole chunks. This tool only carries the plan
out, on a copy of the world (a snapshot or a backup), never on the world a server has open:

  * every chunk record inside an area, under its new position when the area moves;
  * the mobs and items standing in those chunks;
  * in a moved chunk, the positions written inside it (chests and other block entities, block
    ticks, mobs) move with it; records of absolute volumes the game rebuilds (structure spawn
    boxes) are left out;
  * when asked, the downloading player's own record (inventory, armour, ender chest), as the
    world's local player. Nobody else's.

Never copied: other players, the add-ons' saved data, villages and points of interest (villagers
find their beds and workstations again), maps, the End, ticking areas, and portals.

The new world is void like the server's, with a fresh seed of its own (Gumdum, 2026-12-10), the
spawn on the home island, Survival or Hardcore as the player chose, no add-ons and no experiments.

Usage:
  island_export.py facts WORLD_DIR PREFIX              saved add-on values whose names start with PREFIX
  island_export.py nether WORLD_DIR                     explored Nether chunks and Nether portals
  island_export.py build WORLD_DIR PLAN_JSON OUT.mcworld --name NAME [--player-id ID] [--seed N]
"""

from __future__ import annotations

import argparse
import io
import json
import os
import random
import shutil
import struct
import sys
import tempfile
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, "..", "level-dat"))

import bedrock_db  # noqa: E402
import void_world as nbt  # noqa: E402

PLAN_VERSION = 1
OVERWORLD, NETHER = 0, 1
DIMENSIONS = (OVERWORLD, NETHER)

SUBCHUNK = 0x2F
BLOCK_ENTITIES = 0x31
LEGACY_ENTITIES = 0x32
PENDING_TICKS = 0x33
RANDOM_TICKS = 0x3A
SPAWN_VOLUMES = 0x39
AABB_VOLUMES = 0x77
# Chunk records Bedrock writes today (and the legacy version tag 0x76). Anything else of a chunk
# key's length is some other record that happens to be 9 or 13 bytes long ("mobevents").
CHUNK_TAGS = frozenset([0x2B, 0x2C, 0x2D, 0x2E, 0x2F, 0x30, 0x31, 0x32, 0x33, 0x34, 0x35, 0x36,
                        0x39, 0x3A, 0x3B, 0x3C, 0x3D, 0x3E, 0x3F, 0x40, 0x41, 0x76, 0x77])
# Absolute volumes: dropped from a moved chunk rather than half-moved.
DROP_WHEN_MOVED = frozenset([SPAWN_VOLUMES, AABB_VOLUMES])
ENTITY_INDEX = b"digp"
ACTOR = b"actorprefix"
GLOBAL_KEYS = (b"LevelChunkMetaDataDictionary",)
LOCAL_PLAYER = b"~local_player"
PLAYER_PREFIX = b"player_server_"


class ExportError(ValueError):
    pass


# --- Keys ---

def chunk_key(key: bytes):
    """(dimension, x, z, tag, rest) for a chunk record, else None."""
    size = len(key)
    if size in (9, 10):
        x, z = struct.unpack_from("<ii", key)
        dimension, at = OVERWORLD, 8
    elif size in (13, 14):
        x, z, dimension = struct.unpack_from("<iii", key)
        at = 12
    else:
        return None
    tag = key[at]
    if tag not in CHUNK_TAGS or dimension not in (0, 1, 2):
        return None
    if (size - at == 2) != (tag == SUBCHUNK):
        return None
    return dimension, x, z, tag, key[at + 1:]


def make_chunk_key(dimension: int, x: int, z: int, tag: int, rest: bytes) -> bytes:
    head = struct.pack("<ii", x, z) if dimension == OVERWORLD else struct.pack("<iii", x, z, dimension)
    return head + bytes([tag]) + rest


def entity_index_key(key: bytes):
    """(dimension, x, z) for a chunk's list of mobs, else None."""
    if not key.startswith(ENTITY_INDEX):
        return None
    body = key[len(ENTITY_INDEX):]
    if len(body) == 8:
        x, z = struct.unpack("<ii", body)
        return OVERWORLD, x, z
    if len(body) == 12:
        return struct.unpack("<iii", body)[2], *struct.unpack_from("<ii", body)
    return None


def make_entity_index_key(dimension: int, x: int, z: int) -> bytes:
    body = struct.pack("<ii", x, z) if dimension == OVERWORLD else struct.pack("<iii", x, z, dimension)
    return ENTITY_INDEX + body


# --- The plan ---

class Area:
    """Whole chunks of one dimension: a rectangle (`from`) or a list (`chunks`), moved by (dx, dz)."""

    def __init__(self, source: dict):
        try:
            self.label = str(source["label"])
            self.dimension = int(source["dimension"])
            self.dx, self.dz = int(source["move"]["dx"]), int(source["move"]["dz"])
            if "chunks" in source:
                self.cells = frozenset((int(x), int(z)) for x, z in source["chunks"])
                if not self.cells:
                    raise ValueError("no chunks")
                xs = [x for x, _ in self.cells]
                zs = [z for _, z in self.cells]
                self.x0, self.z0, self.x1, self.z1 = min(xs), min(zs), max(xs), max(zs)
            else:
                rect = source["from"]
                self.cells = None
                self.x0, self.z0, self.x1, self.z1 = (int(rect[k]) for k in ("x0", "z0", "x1", "z1"))
        except (KeyError, TypeError, ValueError) as error:
            raise ExportError(f"an area of the plan is malformed: {error}") from None
        if self.dimension not in DIMENSIONS or self.x0 > self.x1 or self.z0 > self.z1:
            raise ExportError(f"area {self.label} is not a dimension and rectangle we copy")
        if self.dimension != OVERWORLD and (self.dx or self.dz):
            raise ExportError(f"area {self.label}: only overworld areas move")

    def holds(self, dimension: int, x: int, z: int) -> bool:
        if dimension != self.dimension or not (self.x0 <= x <= self.x1 and self.z0 <= z <= self.z1):
            return False
        return self.cells is None or (x, z) in self.cells

    def each(self):
        if self.cells is not None:
            yield from self.cells
            return
        for x in range(self.x0, self.x1 + 1):
            for z in range(self.z0, self.z1 + 1):
                yield x, z

    @property
    def moves(self) -> bool:
        return bool(self.dx or self.dz)


def load_plan(source: dict):
    if source.get("version") != PLAN_VERSION:
        raise ExportError(f"plan version {source.get('version')} is not {PLAN_VERSION}")
    mode = source.get("mode")
    if mode not in ("survival", "hardcore"):
        raise ExportError(f"plan mode {mode!r} is not survival or hardcore")
    spawn = source.get("spawn") or {}
    if not all(isinstance(spawn.get(axis), int) for axis in "xyz"):
        raise ExportError("plan spawn must be whole block coordinates")
    areas = [Area(area) for area in source.get("areas") or []]
    if not areas:
        raise ExportError("the plan copies nothing")
    targets: set[tuple[int, int, int]] = set()
    for area in areas:
        for x, z in area.each():
            cell = (area.dimension, x + area.dx, z + area.dz)
            if cell in targets:
                raise ExportError(f"area {area.label} lands on another area")
            targets.add(cell)
    return mode, (spawn["x"], spawn["y"], spawn["z"]), areas


def area_of(areas, dimension: int, x: int, z: int):
    for area in areas:
        if area.holds(dimension, x, z):
            return area
    return None


# --- NBT records inside chunks ---

def read_compounds(data: bytes) -> list[tuple[str, dict]]:
    stream = io.BytesIO(data)
    roots = []
    while stream.tell() < len(data):
        (tag,) = struct.unpack("<b", nbt._read_exact(stream, 1))
        if tag != nbt.TAG_COMPOUND:
            raise ExportError(f"expected a compound, found tag {tag}")
        name = nbt._read_string(stream)
        roots.append((name, nbt._read_payload(stream, nbt.TAG_COMPOUND)))
    return roots


def write_compounds(roots: list[tuple[str, dict]]) -> bytes:
    out: list[bytes] = []
    for name, value in roots:
        out.append(struct.pack("<b", nbt.TAG_COMPOUND))
        nbt._write_string(out, name)
        nbt._write_payload(out, nbt.TAG_COMPOUND, value)
    return b"".join(out)


def _shift_int(compound: dict, key: str, by: int) -> None:
    if key in compound and compound[key][0] == nbt.TAG_INT:
        compound[key] = (nbt.TAG_INT, compound[key][1] + by)


def shift_block_entities(data: bytes, bx: int, bz: int) -> bytes:
    roots = read_compounds(data)
    for _, compound in roots:
        for key in ("x", "pairx"):
            _shift_int(compound, key, bx)
        for key in ("z", "pairz"):
            _shift_int(compound, key, bz)
    return write_compounds(roots)


def shift_ticks(data: bytes, bx: int, bz: int) -> bytes:
    roots = read_compounds(data)
    for _, compound in roots:
        ticks = compound.get("tickList")
        if ticks and ticks[0] == nbt.TAG_LIST and ticks[1][0] == nbt.TAG_COMPOUND:
            for tick in ticks[1][1]:
                _shift_int(tick, "x", bx)
                _shift_int(tick, "z", bz)
    return write_compounds(roots)


def position_of(compound: dict):
    pos = compound.get("Pos")
    if not pos or pos[0] != nbt.TAG_LIST or pos[1][0] != nbt.TAG_FLOAT or len(pos[1][1]) != 3:
        return None
    return pos[1][1]


def shift_actor(compound: dict, bx: int, bz: int) -> None:
    pos = position_of(compound)
    if pos is not None:
        x, y, z = pos
        compound["Pos"] = (nbt.TAG_LIST, (nbt.TAG_FLOAT, [x + bx, y, z + bz]))


def shift_actors(data: bytes, bx: int, bz: int) -> bytes:
    roots = read_compounds(data)
    for _, compound in roots:
        shift_actor(compound, bx, bz)
    return write_compounds(roots)


# --- Saved add-on data (read-only, for finding what a player had) ---

def dynamic_properties(world_dir: str) -> dict[str, object]:
    found = bedrock_db.read_database(os.path.join(world_dir, "db"), lambda key: key == b"DynamicProperties")
    if b"DynamicProperties" not in found:
        return {}
    values: dict[str, object] = {}
    for _, root in read_compounds(found[b"DynamicProperties"]):
        for _, (tag, pack) in root.items():
            if tag == nbt.TAG_COMPOUND:
                for name, (_, value) in pack.items():
                    values[name] = value
    return values


def nether_facts(world_dir: str) -> dict:
    """The Nether chunks the world holds and its Nether portals, for netherReach in the plan."""
    found = bedrock_db.read_database(os.path.join(world_dir, "db"), lambda key: key == b"portals" or (
        (chunk_key(key) or (None,))[0] == NETHER and chunk_key(key)[3] == 0x2C))
    explored = sorted([chunk_key(key)[1], chunk_key(key)[2]] for key in found if key != b"portals")
    portals = []
    if b"portals" in found:
        data = read_compounds(found[b"portals"])[0][1].get("data", (0, {}))[1]
        for record in data.get("PortalRecords", (0, (0, [])))[1][1]:
            if record.get("DimId", (0, None))[1] == NETHER:
                portals.append({"x": record["TpX"][1], "z": record["TpZ"][1]})
    return {"explored": explored, "portals": portals}


# --- Building the download ---

def collect(world_dir: str, areas, player_id: int | None):
    """Everything the download takes from the world, under its new keys."""
    db_dir = os.path.join(world_dir, "db")

    def first_pass(key: bytes) -> bool:
        parsed = chunk_key(key)
        if parsed:
            return area_of(areas, parsed[0], parsed[1], parsed[2]) is not None
        indexed = entity_index_key(key)
        if indexed:
            return area_of(areas, *indexed) is not None
        return key in GLOBAL_KEYS or (player_id is not None and key.startswith(PLAYER_PREFIX))

    found = bedrock_db.read_database(db_dir, first_pass)
    out: dict[bytes, bytes] = {}
    actor_moves: dict[bytes, tuple[bytes, object]] = {}
    player_record = None
    counts = {"chunks": 0, "records": 0, "mobs": 0, "dropped": 0}
    chunks: set[tuple[int, int, int]] = set()

    for key, value in found.items():
        parsed = chunk_key(key)
        if parsed:
            dimension, x, z, tag, rest = parsed
            area = area_of(areas, dimension, x, z)
            if area.moves:
                if tag in DROP_WHEN_MOVED:
                    counts["dropped"] += 1
                    continue
                bx, bz = area.dx * 16, area.dz * 16
                if tag == BLOCK_ENTITIES:
                    value = shift_block_entities(value, bx, bz)
                elif tag in (PENDING_TICKS, RANDOM_TICKS):
                    value = shift_ticks(value, bx, bz)
                elif tag == LEGACY_ENTITIES:
                    value = shift_actors(value, bx, bz)
            out[make_chunk_key(dimension, x + area.dx, z + area.dz, tag, rest)] = value
            chunks.add((dimension, x + area.dx, z + area.dz))
            counts["records"] += 1
            continue
        indexed = entity_index_key(key)
        if indexed:
            dimension, x, z = indexed
            area = area_of(areas, dimension, x, z)
            if len(value) % 8:
                raise ExportError(f"a mob list is {len(value)} bytes, not whole ids")
            for at in range(0, len(value), 8):
                actor_moves[ACTOR + value[at:at + 8]] = area
            out[make_entity_index_key(dimension, x + area.dx, z + area.dz)] = value
            continue
        if key in GLOBAL_KEYS:
            out[key] = value
            continue
        if key.startswith(PLAYER_PREFIX) and player_record is None:
            roots = read_compounds(value)
            unique = roots[0][1].get("UniqueID") if roots else None
            if unique and unique[0] == nbt.TAG_LONG and unique[1] == player_id:
                player_record = roots

    if actor_moves:
        actors = bedrock_db.read_database(db_dir, lambda key: key in actor_moves)
        for key, value in actors.items():
            area = actor_moves[key]
            out[key] = shift_actors(value, area.dx * 16, area.dz * 16) if area.moves else value
            counts["mobs"] += 1
        missing = len(actor_moves) - len(actors)
        if missing:
            counts["missing_mobs"] = missing
    counts["chunks"] = len(chunks)
    if player_id is not None and player_record is None:
        raise ExportError(f"no player record has the id {player_id}")
    return out, player_record, counts


def place_player(roots, areas, spawn) -> str:
    """Move the player's record with their area, or onto the spawn when they stood elsewhere."""
    compound = roots[0][1]
    pos = position_of(compound)
    dimension = compound.get("DimensionId", (nbt.TAG_INT, 0))[1]
    area = None
    if pos is not None:
        area = area_of(areas, dimension, int(pos[0] // 16), int(pos[2] // 16))
    if area is not None:
        shift_actor(compound, area.dx * 16, area.dz * 16)
        where = area.label
    else:
        compound["Pos"] = (nbt.TAG_LIST, (nbt.TAG_FLOAT, [spawn[0] + 0.5, spawn[1] + 1.62, spawn[2] + 0.5]))
        compound["DimensionId"] = (nbt.TAG_INT, OVERWORLD)
        where = "spawn"
    if "PlayerGameMode" in compound:
        compound["PlayerGameMode"] = (compound["PlayerGameMode"][0], 5)  # the world's own mode
    return where


def make_level_dat(world_dir: str, name: str, mode: str, spawn, seed: int) -> bytes:
    with open(os.path.join(world_dir, "level.dat"), "rb") as handle:
        version, root_name, root = nbt.parse_level_dat(handle.read())

    def put(key: str, tag: int, value) -> None:
        root[key] = (root[key][0] if key in root else tag, value)

    put("LevelName", nbt.TAG_STRING, name)
    put("RandomSeed", nbt.TAG_LONG, seed)
    for key, value in zip(("SpawnX", "SpawnY", "SpawnZ"), spawn):
        put(key, nbt.TAG_INT, value)
    put("GameType", nbt.TAG_INT, 0)
    put("IsHardcore", nbt.TAG_BYTE, 1 if mode == "hardcore" else 0)
    put("PlayerHasDied", nbt.TAG_BYTE, 0)
    if mode == "hardcore":
        put("Difficulty", nbt.TAG_INT, 3)
    put("spawnradius", nbt.TAG_INT, 0)
    put("commandsEnabled", nbt.TAG_BYTE, 0)
    put("cheatsEnabled", nbt.TAG_BYTE, 0)
    put("MultiplayerGame", nbt.TAG_BYTE, 1)
    put("MultiplayerGameIntent", nbt.TAG_BYTE, 1)
    # No scripts come along, so no experiments either.
    root["experiments"] = (nbt.TAG_COMPOUND, {
        "experiments_ever_used": (nbt.TAG_BYTE, 0),
        "saved_with_toggled_experiments": (nbt.TAG_BYTE, 0),
    })
    data = nbt.serialize_level_dat(version, root_name, root)
    nbt.parse_level_dat(data)
    return data


def build(world_dir: str, plan_source: dict, out_path: str, name: str,
          player_id: int | None = None, seed: int | None = None) -> dict:
    mode, spawn, areas = load_plan(plan_source)
    if not name or len(name) > 64 or not name.isprintable():
        raise ExportError("the world name must be 1 to 64 printable characters")
    entries, player, counts = collect(world_dir, areas, player_id)
    where = None
    if player is not None:
        where = place_player(player, areas, spawn)
        entries[LOCAL_PLAYER] = write_compounds(player)
    seed = seed if seed is not None else random.SystemRandom().randrange(1, 2**31)
    level_dat = make_level_dat(world_dir, name, mode, spawn, seed)

    work = tempfile.mkdtemp(prefix="island-export-")
    try:
        written = bedrock_db.write_database(os.path.join(work, "db"), sorted(entries.items()))
        partial = out_path + ".partial"
        with zipfile.ZipFile(partial, "w", zipfile.ZIP_DEFLATED) as archive:
            archive.writestr("level.dat", level_dat)
            archive.writestr("levelname.txt", name)
            for file_name in sorted(os.listdir(os.path.join(work, "db"))):
                archive.write(os.path.join(work, "db", file_name), f"db/{file_name}")
        os.replace(partial, out_path)
    finally:
        shutil.rmtree(work, ignore_errors=True)
    return {"mode": mode, "spawn": list(spawn), "seed": seed, "entries": written,
            "player": where, **counts, "bytes": os.path.getsize(out_path)}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    commands = parser.add_subparsers(dest="command", required=True)
    facts = commands.add_parser("facts")
    facts.add_argument("world_dir")
    facts.add_argument("prefix")
    nether = commands.add_parser("nether")
    nether.add_argument("world_dir")
    make = commands.add_parser("build")
    make.add_argument("world_dir")
    make.add_argument("plan_json")
    make.add_argument("out")
    make.add_argument("--name", required=True)
    make.add_argument("--player-id", type=int)
    make.add_argument("--seed", type=int)
    args = parser.parse_args(argv)

    if args.command == "facts":
        values = dynamic_properties(args.world_dir)
        chosen = {key: values[key] for key in sorted(values) if key.startswith(args.prefix)}
        print(json.dumps(chosen, indent=2))
        return 0
    if args.command == "nether":
        print(json.dumps(nether_facts(args.world_dir)))
        return 0
    with open(args.plan_json, "r", encoding="utf-8") as handle:
        plan = json.load(handle)
    summary = build(args.world_dir, plan, args.out, args.name, args.player_id, args.seed)
    print(json.dumps(summary, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())

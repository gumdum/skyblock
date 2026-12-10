#!/usr/bin/env python3
"""Turn a Bedrock Dedicated Server world's level.dat into a void world.

Bedrock level.dat is an 8-byte header (little-endian storage version and
payload length) followed by a little-endian NBT root compound. This tool
rewrites only these keys and preserves every other tag and its order:

  Generator        -> 2 (flat)
  FlatWorldLayers  -> a single air layer, so new chunks generate empty
  SpawnX/Y/Z       -> the requested spawn point

Chunks that already exist keep their terrain; remove the world's chunk
database while the server is stopped if the whole world must be void.

Usage:
  void_world.py LEVEL_DAT [--spawn X Y Z] [--dry-run]
"""

from __future__ import annotations

import argparse
import io
import json
import os
import struct
import sys
import tempfile
from typing import Any, BinaryIO

TAG_END = 0
TAG_BYTE = 1
TAG_SHORT = 2
TAG_INT = 3
TAG_LONG = 4
TAG_FLOAT = 5
TAG_DOUBLE = 6
TAG_BYTE_ARRAY = 7
TAG_STRING = 8
TAG_LIST = 9
TAG_COMPOUND = 10
TAG_INT_ARRAY = 11
TAG_LONG_ARRAY = 12

_SCALARS = {
    TAG_BYTE: "<b",
    TAG_SHORT: "<h",
    TAG_INT: "<i",
    TAG_LONG: "<q",
    TAG_FLOAT: "<f",
    TAG_DOUBLE: "<d",
}

VOID_LAYERS = {
    "biome_id": 1,
    "block_layers": [{"block_name": "minecraft:air", "count": 1}],
    "encoding_version": 6,
    "structure_options": None,
    "world_version": "version.post_1_18",
}
FLAT_GENERATOR = 2

# A tag is (type, value). A compound value is a dict of name -> tag that keeps
# insertion order. A list value is (element_type, [values]).
Tag = tuple[int, Any]


class NbtError(ValueError):
    pass


def _read_exact(stream: BinaryIO, size: int) -> bytes:
    data = stream.read(size)
    if len(data) != size:
        raise NbtError("unexpected end of NBT data")
    return data


def _read_string(stream: BinaryIO) -> str:
    # Bedrock writes some strings that are not valid UTF-8 (in player records, for one); the bytes
    # come back exactly as read, so a record always round-trips.
    (length,) = struct.unpack("<H", _read_exact(stream, 2))
    return _read_exact(stream, length).decode("utf-8", "surrogateescape")


def _read_payload(stream: BinaryIO, tag_type: int) -> Any:
    if tag_type in _SCALARS:
        fmt = _SCALARS[tag_type]
        return struct.unpack(fmt, _read_exact(stream, struct.calcsize(fmt)))[0]
    if tag_type == TAG_STRING:
        return _read_string(stream)
    if tag_type in (TAG_BYTE_ARRAY, TAG_INT_ARRAY, TAG_LONG_ARRAY):
        (count,) = struct.unpack("<i", _read_exact(stream, 4))
        width = {TAG_BYTE_ARRAY: "b", TAG_INT_ARRAY: "i", TAG_LONG_ARRAY: "q"}[tag_type]
        size = struct.calcsize("<" + width)
        return list(struct.unpack(f"<{count}{width}", _read_exact(stream, count * size)))
    if tag_type == TAG_LIST:
        (element_type,) = struct.unpack("<b", _read_exact(stream, 1))
        (count,) = struct.unpack("<i", _read_exact(stream, 4))
        return (element_type, [_read_payload(stream, element_type) for _ in range(count)])
    if tag_type == TAG_COMPOUND:
        result: dict[str, Tag] = {}
        while True:
            (child_type,) = struct.unpack("<b", _read_exact(stream, 1))
            if child_type == TAG_END:
                return result
            name = _read_string(stream)
            result[name] = (child_type, _read_payload(stream, child_type))
    raise NbtError(f"unknown NBT tag type {tag_type}")


def _write_string(out: list[bytes], value: str) -> None:
    raw = value.encode("utf-8", "surrogateescape")
    out.append(struct.pack("<H", len(raw)))
    out.append(raw)


def _write_payload(out: list[bytes], tag_type: int, value: Any) -> None:
    if tag_type in _SCALARS:
        out.append(struct.pack(_SCALARS[tag_type], value))
    elif tag_type == TAG_STRING:
        _write_string(out, value)
    elif tag_type in (TAG_BYTE_ARRAY, TAG_INT_ARRAY, TAG_LONG_ARRAY):
        width = {TAG_BYTE_ARRAY: "b", TAG_INT_ARRAY: "i", TAG_LONG_ARRAY: "q"}[tag_type]
        out.append(struct.pack("<i", len(value)))
        out.append(struct.pack(f"<{len(value)}{width}", *value))
    elif tag_type == TAG_LIST:
        element_type, items = value
        out.append(struct.pack("<b", element_type))
        out.append(struct.pack("<i", len(items)))
        for item in items:
            _write_payload(out, element_type, item)
    elif tag_type == TAG_COMPOUND:
        for name, (child_type, child_value) in value.items():
            out.append(struct.pack("<b", child_type))
            _write_string(out, name)
            _write_payload(out, child_type, child_value)
        out.append(struct.pack("<b", TAG_END))
    else:
        raise NbtError(f"unknown NBT tag type {tag_type}")


def parse_level_dat(data: bytes) -> tuple[int, str, dict[str, Tag]]:
    """Return (storage_version, root_name, root_compound)."""
    if len(data) < 8:
        raise NbtError("level.dat is shorter than its header")
    version, length = struct.unpack("<ii", data[:8])
    if length != len(data) - 8:
        raise NbtError(f"header length {length} does not match payload {len(data) - 8}")
    stream = io.BytesIO(data[8:])
    (root_type,) = struct.unpack("<b", _read_exact(stream, 1))
    if root_type != TAG_COMPOUND:
        raise NbtError("level.dat root is not a compound")
    root_name = _read_string(stream)
    root = _read_payload(stream, TAG_COMPOUND)
    if stream.read(1):
        raise NbtError("trailing bytes after the root compound")
    return version, root_name, root


def serialize_level_dat(version: int, root_name: str, root: dict[str, Tag]) -> bytes:
    out: list[bytes] = [struct.pack("<b", TAG_COMPOUND)]
    _write_string(out, root_name)
    _write_payload(out, TAG_COMPOUND, root)
    payload = b"".join(out)
    return struct.pack("<ii", version, len(payload)) + payload


def _set_int(root: dict[str, Tag], key: str, value: int) -> None:
    tag_type = root[key][0] if key in root else TAG_INT
    if tag_type not in (TAG_INT, TAG_LONG, TAG_SHORT, TAG_BYTE):
        raise NbtError(f"{key} has non-integer tag type {tag_type}")
    root[key] = (tag_type, value)


def make_void(root: dict[str, Tag], spawn: tuple[int, int, int]) -> dict[str, Any]:
    """Apply the void settings in place and return the before values."""
    keys = ("Generator", "FlatWorldLayers", "SpawnX", "SpawnY", "SpawnZ")
    before = {key: root[key][1] if key in root else None for key in keys}
    _set_int(root, "Generator", FLAT_GENERATOR)
    root["FlatWorldLayers"] = (TAG_STRING, json.dumps(VOID_LAYERS, separators=(",", ":")))
    for key, value in zip(("SpawnX", "SpawnY", "SpawnZ"), spawn):
        _set_int(root, key, value)
    return before


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("level_dat")
    parser.add_argument("--spawn", nargs=3, type=int, default=(0, 64, 0), metavar=("X", "Y", "Z"))
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args(argv)

    with open(args.level_dat, "rb") as handle:
        data = handle.read()
    version, root_name, root = parse_level_dat(data)
    if serialize_level_dat(version, root_name, root) != data:
        raise NbtError("level.dat does not round-trip byte for byte; refusing to rewrite it")

    before = make_void(root, tuple(args.spawn))
    new_data = serialize_level_dat(version, root_name, root)
    parse_level_dat(new_data)

    after = {key: root[key][1] for key in before}
    print(json.dumps({"storage_version": version, "before": before, "after": after}, indent=2))
    if args.dry_run:
        print("dry run: level.dat not written")
        return 0

    write_atomically(args.level_dat, new_data)
    print(f"wrote {args.level_dat}")
    return 0


def write_atomically(path: str, new_data: bytes) -> None:
    """Replace the file in one step, keeping its mode and, when allowed, its owner."""
    directory = os.path.dirname(os.path.abspath(path))
    stat = os.stat(path)
    fd, temp_path = tempfile.mkstemp(prefix=".level.dat.", dir=directory)
    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write(new_data)
            handle.flush()
            os.fsync(handle.fileno())
        os.chmod(temp_path, stat.st_mode & 0o7777)
        try:
            os.chown(temp_path, stat.st_uid, stat.st_gid)
        except PermissionError:
            pass
        os.replace(temp_path, path)
    except BaseException:
        if os.path.exists(temp_path):
            os.unlink(temp_path)
        raise


if __name__ == "__main__":
    sys.exit(main())

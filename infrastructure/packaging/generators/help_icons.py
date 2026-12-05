#!/usr/bin/env python3
"""Generate the Realm Book Help page icons in the gumdum_skyblock_main resource pack.

Bedrock forms show pictures only on buttons, so the Help page gives each link its own button
and icon: a chat bubble for the Discord, a globe for the website, and a friend with a plus for
the Xbox friend invite, and code brackets for the source code. They are our own pixel art (16 x 16, drawn at 32 x 32), written as
plain PNG files with no imaging library. The other servers use vanilla textures.

The output is committed so the pack can be read and reviewed; test_help_icons.py fails when it
drifts from this generator.

Usage:
  help_icons.py            write the files
  help_icons.py --check    exit 1 if the committed files differ
"""

from __future__ import annotations

import argparse
import struct
import sys
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
OUT_DIR = ROOT / "infrastructure/packaging/addons/gumdum_skyblock_main/resource-pack/textures/gumdum/help"
SCALE = 2

# Each icon: a 16 x 16 grid, and the colour of each character ('.' is transparent).
ICONS = {
    "chat": (
        [
            "................",
            "................",
            "...##########...",
            "..############..",
            ".##############.",
            ".##############.",
            ".##############.",
            ".##ww##ww##ww##.",
            ".##ww##ww##ww##.",
            ".##############.",
            ".##############.",
            "..############..",
            "...##########...",
            "....###.........",
            "....##..........",
            "....#...........",
        ],
        {"#": (88, 101, 242), "w": (255, 255, 255)},
    ),
    "globe": (
        [
            ".....oooooo.....",
            "...oobbbbggoo...",
            "..obbbggggbbbo..",
            ".obbbbgggbbbbbo.",
            ".obggbbggbbbbbo.",
            "obgggbbbbbbbgbbo",
            "obggggbbbbbggbbo",
            "obbgggbbbbgggbbo",
            "obbbggbbbbbgggbo",
            "obbbbgbbbbbbggbo",
            "obbbbbbgggbbbbbo",
            ".obbbbbggggbbbo.",
            ".obbbbbbgggbbbo.",
            "..obbbbbbgbbbo..",
            "...oobbbbbbboo..",
            ".....oooooo.....",
        ],
        {"o": (24, 58, 110), "b": (60, 130, 220), "g": (70, 170, 80)},
    ),
    "friend": (
        [
            "................",
            "....kkkk........",
            "...kkkkkk...pp..",
            "...kkkkkk...pp..",
            "...kkkkkk.pppppp",
            "....kkkk..pppppp",
            "............pp..",
            "..kkkkkkkk..pp..",
            ".kkkkkkkkkk.....",
            ".kkkkkkkkkk.....",
            ".kkkkkkkkkk.....",
            ".kkkkkkkkkk.....",
            ".kkkkkkkkkk.....",
            "................",
            "................",
            "................",
        ],
        {"k": (70, 180, 80), "p": (255, 255, 255)},
    ),
    "code": (
        [
            "................",
            "................",
            "................",
            "....cc..wwcc....",
            "...cc...ww.cc...",
            "..cc....ww..cc..",
            ".cc....ww....cc.",
            "cc.....ww.....cc",
            "cc.....ww.....cc",
            ".cc....ww....cc.",
            "..cc..ww....cc..",
            "...cc.ww...cc...",
            "....ccww..cc....",
            "................",
            "................",
            "................",
        ],
        {"c": (240, 180, 60), "w": (230, 230, 230)},
    ),
}


def fit(rows: list[str]) -> list[str]:
    """Pad or trim every row to 16 characters so a slip in the art cannot break the image."""
    return [(row + "." * 16)[:16] for row in rows[:16]] + ["." * 16] * max(0, 16 - len(rows))


def png(rows: list[str], colours: dict[str, tuple[int, int, int]]) -> bytes:
    rows = fit(rows)
    size = 16 * SCALE
    raw = bytearray()
    for row in rows:
        line = bytearray()
        for char in row:
            pixel = (*colours[char], 255) if char in colours else (0, 0, 0, 0)
            line.extend(bytes(pixel) * SCALE)
        for _ in range(SCALE):
            raw.append(0)
            raw.extend(line)

    def chunk(kind: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)

    header = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", zlib.compress(bytes(raw), 9)) + chunk(b"IEND", b"")


def decoded(data: bytes) -> tuple[bytes, bytes]:
    """The header and raw pixel rows of a PNG: compressed bytes differ between zlib builds (the
    server's Python uses zlib-ng), so the drift check compares what the image shows."""
    header, pixels, at = b"", b"", 8
    while at < len(data):
        (length,) = struct.unpack(">I", data[at:at + 4])
        kind, body = data[at + 4:at + 8], data[at + 8:at + 8 + length]
        if kind == b"IHDR":
            header = body
        elif kind == b"IDAT":
            pixels += body
        at += 12 + length
    return header, zlib.decompress(pixels)


def outputs() -> dict[Path, bytes]:
    return {OUT_DIR / f"{name}.png": png(rows, colours) for name, (rows, colours) in ICONS.items()}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args(argv)
    files = outputs()
    if args.check:
        stale = [path for path, data in files.items() if not path.exists() or decoded(path.read_bytes()) != decoded(data)]
        for path in stale:
            print(f"help_icons: {path.relative_to(ROOT)} differs from the generator", file=sys.stderr)
        return 1 if stale else 0
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    for path, data in files.items():
        path.write_bytes(data)
    return 0


if __name__ == "__main__":
    sys.exit(main())

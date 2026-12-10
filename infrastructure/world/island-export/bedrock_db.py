"""Read and write a Bedrock world's database with the Python standard library only.

Bedrock keeps a world in Mojang's fork of LevelDB (the world's db/ folder): sorted tables
(*.ldb) listed by a MANIFEST, plus a write-ahead log (*.log) of the newest changes. Mojang's
tables compress blocks with zlib (type 2) or raw deflate (type 4). This module reads a copy of a
world, never a world a server has open, and writes a brand-new database for a new world.

Reading follows the MANIFEST, so only live tables count (an obsolete table left behind could
bring back something that was deleted), then the logs, and keeps the newest entry for each key.

Writing produces the smallest database LevelDB opens: a MANIFEST that names one log, and that log
holding every entry. Bedrock replays the log into tables the first time it opens the world, the
same recovery it runs after any crash.
"""

from __future__ import annotations

import os
import struct
import zlib
from typing import Callable, Iterable, Iterator

BLOCK_SIZE = 32768
HEADER_SIZE = 7
TABLE_MAGIC = 0xDB4775248B80FB57
COMPARATOR = b"leveldb.BytewiseComparator"
VALUE = 1
DELETION = 0
FULL, FIRST, MIDDLE, LAST = 1, 2, 3, 4
BATCH_BYTES = 1 << 20


class DbError(ValueError):
    pass


# CRC-32C (Castagnoli), as LevelDB checks every log record with it.
_CRC_TABLE = []
for _i in range(256):
    _c = _i
    for _ in range(8):
        _c = (_c >> 1) ^ 0x82F63B78 if _c & 1 else _c >> 1
    _CRC_TABLE.append(_c)


def crc32c(data: bytes, crc: int = 0) -> int:
    crc ^= 0xFFFFFFFF
    table = _CRC_TABLE
    for byte in data:
        crc = table[(crc ^ byte) & 0xFF] ^ (crc >> 8)
    return crc ^ 0xFFFFFFFF


def masked_crc(data: bytes) -> int:
    crc = crc32c(data)
    return (((crc >> 15) | (crc << 17)) + 0xA282EAD8) & 0xFFFFFFFF


def read_varint(buf: bytes, pos: int) -> tuple[int, int]:
    result = 0
    shift = 0
    while True:
        if pos >= len(buf):
            raise DbError("varint runs past the end")
        byte = buf[pos]
        pos += 1
        result |= (byte & 0x7F) << shift
        if not byte & 0x80:
            return result, pos
        shift += 7
        if shift > 63:
            raise DbError("varint is too long")


def varint(value: int) -> bytes:
    out = bytearray()
    while True:
        byte = value & 0x7F
        value >>= 7
        if value:
            out.append(byte | 0x80)
        else:
            out.append(byte)
            return bytes(out)


def _length_prefixed(buf: bytes, pos: int) -> tuple[bytes, int]:
    length, pos = read_varint(buf, pos)
    if pos + length > len(buf):
        raise DbError("string runs past the end")
    return buf[pos:pos + length], pos + length


# --- Log files (the write-ahead log and the MANIFEST share this framing) ---

def log_records(data: bytes, verify: bool = False) -> Iterator[bytes]:
    """Every whole record in a log file. A torn record at the end (a crash) is ignored."""
    pos = 0
    size = len(data)
    pending: list[bytes] | None = None
    while pos + HEADER_SIZE <= size:
        left = BLOCK_SIZE - pos % BLOCK_SIZE
        if left < HEADER_SIZE:
            pos += left
            continue
        crc, length, kind = struct.unpack_from("<IHB", data, pos)
        if kind == 0 and length == 0:
            pos += left  # zeroes: the rest of a preallocated block
            continue
        start = pos + HEADER_SIZE
        end = start + length
        if end > size:
            return
        fragment = data[start:end]
        if verify and masked_crc(bytes([kind]) + fragment) != crc:
            raise DbError(f"log record at {pos} fails its checksum")
        pos = end
        if kind == FULL:
            pending = None
            yield fragment
        elif kind == FIRST:
            pending = [fragment]
        elif kind == MIDDLE and pending is not None:
            pending.append(fragment)
        elif kind == LAST and pending is not None:
            pending.append(fragment)
            yield b"".join(pending)
            pending = None
        else:
            pending = None


def frame_log(records: Iterable[bytes]) -> bytes:
    """Lay records out in 32 KiB blocks, splitting any that cross a block edge."""
    out = bytearray()
    for record in records:
        offset = 0
        first = True
        while True:
            left = BLOCK_SIZE - len(out) % BLOCK_SIZE
            if left < HEADER_SIZE:
                out += b"\x00" * left
                left = BLOCK_SIZE
            room = left - HEADER_SIZE
            piece = record[offset:offset + room]
            offset += len(piece)
            last = offset >= len(record)
            kind = FULL if first and last else FIRST if first else LAST if last else MIDDLE
            out += struct.pack("<IHB", masked_crc(bytes([kind]) + piece), len(piece), kind)
            out += piece
            first = False
            if last:
                break
    return bytes(out)


def batch_entries(record: bytes) -> Iterator[tuple[int, int, bytes, bytes | None]]:
    """(sequence, kind, key, value) for each entry of a write batch."""
    if len(record) < 12:
        raise DbError("write batch is shorter than its header")
    sequence, count = struct.unpack_from("<QI", record, 0)
    pos = 12
    for index in range(count):
        kind = record[pos]
        pos += 1
        key, pos = _length_prefixed(record, pos)
        value = None
        if kind == VALUE:
            value, pos = _length_prefixed(record, pos)
        elif kind != DELETION:
            raise DbError(f"write batch entry of unknown kind {kind}")
        yield sequence + index, kind, key, value


def make_batch(sequence: int, entries: list[tuple[bytes, bytes]]) -> bytes:
    out = [struct.pack("<QI", sequence, len(entries))]
    for key, value in entries:
        out += [bytes([VALUE]), varint(len(key)), key, varint(len(value)), value]
    return b"".join(out)


# --- Tables ---

def _block(data: bytes, handle: bytes) -> bytes:
    offset, pos = read_varint(handle, 0)
    size, _ = read_varint(handle, pos)
    if offset + size + 5 > len(data):
        raise DbError("table block runs past the end of its file")
    raw = data[offset:offset + size]
    kind = data[offset + size]
    if kind == 0:
        return raw
    if kind == 2:
        return zlib.decompress(raw)
    if kind == 4:
        return zlib.decompress(raw, -15)
    raise DbError(f"table block of unknown compression {kind}")


def _block_entries(block: bytes) -> Iterator[tuple[bytes, bytes]]:
    if len(block) < 4:
        raise DbError("table block is too short")
    (restarts,) = struct.unpack_from("<I", block, len(block) - 4)
    limit = len(block) - 4 - 4 * restarts
    pos = 0
    key = b""
    while pos < limit:
        shared, pos = read_varint(block, pos)
        unshared, pos = read_varint(block, pos)
        length, pos = read_varint(block, pos)
        key = key[:shared] + block[pos:pos + unshared]
        pos += unshared
        yield key, block[pos:pos + length]
        pos += length


def table_entries(data: bytes) -> Iterator[tuple[int, int, bytes, bytes]]:
    """(sequence, kind, key, value) for every entry of a table file."""
    if len(data) < 48 or struct.unpack_from("<Q", data, len(data) - 8)[0] != TABLE_MAGIC:
        raise DbError("not a LevelDB table")
    footer = data[-48:]
    _, pos = read_varint(footer, 0)
    _, pos = read_varint(footer, pos)
    index_start = pos
    _, pos = read_varint(footer, pos)
    _, pos = read_varint(footer, pos)
    index = _block(data, footer[index_start:pos])
    for _, handle in _block_entries(index):
        for internal, value in _block_entries(_block(data, handle)):
            if len(internal) < 8:
                raise DbError("table key is shorter than its sequence number")
            (trailer,) = struct.unpack_from("<Q", internal, len(internal) - 8)
            yield trailer >> 8, trailer & 0xFF, internal[:-8], value


# --- The database ---

def _manifest_state(db_dir: str) -> tuple[set[int], int, int]:
    with open(os.path.join(db_dir, "CURRENT"), "r", encoding="ascii") as handle:
        name = handle.read().strip()
    if not name.startswith("MANIFEST-") or "/" in name or "\\" in name:
        raise DbError(f"CURRENT names {name!r}, not a MANIFEST")
    with open(os.path.join(db_dir, name), "rb") as handle:
        data = handle.read()
    live: set[int] = set()
    log_number = 0
    prev_log = 0
    for record in log_records(data):
        pos = 0
        while pos < len(record):
            tag, pos = read_varint(record, pos)
            if tag == 1:
                _, pos = _length_prefixed(record, pos)
            elif tag == 2:
                log_number, pos = read_varint(record, pos)
            elif tag in (3, 4):
                _, pos = read_varint(record, pos)
            elif tag == 9:
                prev_log, pos = read_varint(record, pos)
            elif tag == 5:
                _, pos = read_varint(record, pos)
                _, pos = _length_prefixed(record, pos)
            elif tag == 6:
                _, pos = read_varint(record, pos)
                number, pos = read_varint(record, pos)
                live.discard(number)
            elif tag == 7:
                _, pos = read_varint(record, pos)
                number, pos = read_varint(record, pos)
                _, pos = read_varint(record, pos)
                _, pos = _length_prefixed(record, pos)
                _, pos = _length_prefixed(record, pos)
                live.add(number)
            else:
                raise DbError(f"MANIFEST holds an unknown tag {tag}")
    return live, log_number, prev_log


def _numbered(db_dir: str, suffixes: tuple[str, ...]) -> dict[int, str]:
    found = {}
    for name in os.listdir(db_dir):
        stem, dot, suffix = name.partition(".")
        if dot and suffix in suffixes and stem.isdigit():
            found[int(stem)] = os.path.join(db_dir, name)
    return found


def read_database(db_dir: str, want: Callable[[bytes], bool]) -> dict[bytes, bytes]:
    """The current value of every key `want` accepts."""
    live, log_number, prev_log = _manifest_state(db_dir)
    tables = _numbered(db_dir, ("ldb", "sst"))
    missing = sorted(live - set(tables))
    if missing:
        raise DbError(f"the MANIFEST lists tables that are not there: {missing[:5]}")
    newest: dict[bytes, tuple[int, int, bytes | None]] = {}

    def take(sequence: int, kind: int, key: bytes, value: bytes | None) -> None:
        if not want(key):
            return
        held = newest.get(key)
        if held is None or sequence > held[0]:
            newest[key] = (sequence, kind, value)

    for number in sorted(live):
        with open(tables[number], "rb") as handle:
            data = handle.read()
        for entry in table_entries(data):
            take(*entry)
    for number, path in sorted(_numbered(db_dir, ("log",)).items()):
        if number < log_number and number != prev_log:
            continue
        with open(path, "rb") as handle:
            data = handle.read()
        for record in log_records(data):
            for entry in batch_entries(record):
                take(*entry)
    return {key: value for key, (_, kind, value) in newest.items() if kind == VALUE and value is not None}


def write_database(db_dir: str, entries: Iterable[tuple[bytes, bytes]]) -> int:
    """Write a new database holding these entries. Returns how many were written."""
    os.makedirs(db_dir, exist_ok=False)
    batches = []
    batch: list[tuple[bytes, bytes]] = []
    size = 0
    sequence = 1
    count = 0
    for key, value in entries:
        batch.append((key, value))
        size += len(key) + len(value) + 10
        count += 1
        if size >= BATCH_BYTES:
            batches.append(make_batch(sequence, batch))
            sequence += len(batch)
            batch, size = [], 0
    if batch:
        batches.append(make_batch(sequence, batch))
        sequence += len(batch)
    log_number, manifest_number, next_file = 3, 2, 4
    with open(os.path.join(db_dir, f"{log_number:06d}.log"), "wb") as handle:
        handle.write(frame_log(batches))
    edit = b"".join([
        varint(1), varint(len(COMPARATOR)), COMPARATOR,
        varint(2), varint(log_number),
        varint(9), varint(0),
        varint(3), varint(next_file),
        varint(4), varint(sequence - 1),
    ])
    with open(os.path.join(db_dir, f"MANIFEST-{manifest_number:06d}"), "wb") as handle:
        handle.write(frame_log([edit]))
    with open(os.path.join(db_dir, "CURRENT"), "w", encoding="ascii", newline="\n") as handle:
        handle.write(f"MANIFEST-{manifest_number:06d}\n")
    return count

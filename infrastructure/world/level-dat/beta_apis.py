#!/usr/bin/env python3
"""Turn on the Beta APIs experiment in a Bedrock world's level.dat.

Beta APIs is the "gametest" experiment: it lets behavior packs use the beta script modules
(gumdum_skyblock_chat needs it for the chat event). This tool sets, inside the "experiments"
compound, gametest, experiments_ever_used, and saved_with_toggled_experiments to 1, and
preserves every other tag and its order. A world that has used experiments stays marked so.

Run it only while the server is stopped, after backing the world up. It uses the reader and
writer of void_world.py, which must sit beside it.

Usage:
  beta_apis.py LEVEL_DAT [--dry-run]
"""

from __future__ import annotations

import argparse
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import void_world as vw  # noqa: E402

EXPERIMENT_FLAGS = ("gametest", "experiments_ever_used", "saved_with_toggled_experiments")


def enable_beta_apis(root):
    """Apply the flags in place and return the experiments compound as it was (names -> values)."""
    if "experiments" in root and root["experiments"][0] != vw.TAG_COMPOUND:
        raise vw.NbtError("experiments is not a compound")
    experiments = root["experiments"][1] if "experiments" in root else {}
    before = {name: value for name, (_, value) in experiments.items()}
    for flag in EXPERIMENT_FLAGS:
        if flag in experiments and experiments[flag][0] != vw.TAG_BYTE:
            raise vw.NbtError(f"experiments.{flag} is not a byte")
        experiments[flag] = (vw.TAG_BYTE, 1)
    root["experiments"] = (vw.TAG_COMPOUND, experiments)
    return before


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("level_dat")
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args(argv)

    with open(args.level_dat, "rb") as handle:
        data = handle.read()
    version, root_name, root = vw.parse_level_dat(data)
    if vw.serialize_level_dat(version, root_name, root) != data:
        raise vw.NbtError("level.dat does not round-trip byte for byte; refusing to rewrite it")
    before = enable_beta_apis(root)
    new_data = vw.serialize_level_dat(version, root_name, root)
    vw.parse_level_dat(new_data)
    after = {name: value for name, (_, value) in root["experiments"][1].items()}
    print(json.dumps({"storage_version": version, "experiments_before": before, "experiments_after": after}, indent=2))
    if args.dry_run:
        print("dry run: level.dat not written")
        return 0
    vw.write_atomically(args.level_dat, new_data)
    print(f"wrote {args.level_dat}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

#!/usr/bin/env python3
"""Install or upgrade Gumdum Skyblock on a Bedrock Dedicated Server in one step.

    python3 install.py /path/to/bedrock-server

Run it with the server stopped, after the server has been started once so its world exists.
It will:
  1. back up the world folder and server.properties to <server>/backups/,
  2. turn the world into an empty void world if it is not one yet (asks first; the old
     terrain is moved into the backup, never deleted),
  3. install the packs of every Gumdum Skyblock add-on in the kit: gumdum_skyblock_main and its
     companions such as gumdum_skyblock_waypoints (older versions are moved into the backup),
  4. bind the packs to the world, keeping any other packs already bound,
  5. set texturepack-required=true so every player gets the resource pack.

Running it again upgrades in place. Use --dry-run to see what it would do.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import sys
import tempfile
import zipfile
from datetime import datetime, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
ADDON = "gumdum_skyblock_main"
PACK_FOLDER = re.compile(r"^(gumdum_skyblock_[a-z0-9_]+)_(bp|rp)-([0-9]+(?:\.[0-9]+)*)$")

# The void-world code ships beside this script in the server kit; in the repository it lives
# in infrastructure/world/level-dat/.
for candidate in (HERE, HERE.parents[1] / "world" / "level-dat" if len(HERE.parents) > 1 else HERE):
    if (candidate / "void_world.py").is_file():
        sys.path.insert(0, str(candidate))
        break
import void_world  # noqa: E402


class InstallError(Exception):
    pass


# ---- finding things ------------------------------------------------------------------------

def read_properties(path: Path) -> dict:
    values = {}
    for line in path.read_text(encoding="utf-8", errors="replace").splitlines():
        if "=" in line and not line.lstrip().startswith("#"):
            key, value = line.split("=", 1)
            values[key.strip()] = value.strip()
    return values


def version_key(folder: Path) -> tuple:
    found = re.search(r"-([0-9]+(?:\.[0-9]+)*)$", folder.name)
    return tuple(int(part) for part in found.group(1).split(".")) if found else (0,)


def find_packs() -> list[tuple[Path | None, Path | None]]:
    """(behavior pack or None, resource pack or None) for the newest version of every add-on in the
    server kit (./packs) or a repository build (out/); gumdum_skyblock_main comes first. An add-on
    may be only a behavior pack or only a resource pack."""
    for base in (HERE / "packs", HERE / "out"):
        if not base.is_dir():
            continue
        groups: dict[str, dict[str, list[Path]]] = {}
        for path in base.iterdir():
            found = PACK_FOLDER.match(path.name)
            if found and path.is_dir():
                groups.setdefault(found.group(1), {}).setdefault(found.group(2), []).append(path)
        if not (groups.get(ADDON, {}).get("bp") and groups[ADDON].get("rp")):
            continue
        packs = []
        for name in sorted(groups, key=lambda name: (name != ADDON, name)):
            bps = sorted(groups[name].get("bp", []), key=version_key)
            rps = sorted(groups[name].get("rp", []), key=version_key)
            if bps or rps:
                packs.append((bps[-1] if bps else None, rps[-1] if rps else None))
        return packs
    raise InstallError("No packs found. Use the server kit zip, or build first: python3 infrastructure/packaging/build_pack.py")


def copy_tree_plain(source: Path, destination: Path) -> None:
    """Copy contents and permissions only. Folders and files take the server folder's own
    SELinux label: carrying over a download folder's label (as copytree's copystat does) can
    hide the packs from a containerised server."""
    destination.mkdir()
    for path in sorted(source.iterdir()):
        target = destination / path.name
        if path.is_dir():
            copy_tree_plain(path, target)
        else:
            shutil.copyfile(path, target)
            shutil.copymode(path, target)


def manifest_of(pack: Path) -> dict:
    return json.loads((pack / "manifest.json").read_text(encoding="utf-8"))


# ---- the steps -----------------------------------------------------------------------------

class Installer:
    def __init__(self, server: Path, world_name: str | None, assume_yes: bool, dry_run: bool, ask=input, say=print):
        self.server = server
        self.assume_yes, self.dry_run = assume_yes, dry_run
        self.ask, self.say = ask, say
        properties_path = server / "server.properties"
        if not properties_path.is_file():
            raise InstallError(f"{server} does not look like a Bedrock Dedicated Server folder (no server.properties).")
        self.properties_path = properties_path
        self.world_name = world_name or read_properties(properties_path).get("level-name", "Bedrock level")
        self.world = server / "worlds" / self.world_name
        if not (self.world / "level.dat").is_file():
            raise InstallError(f"No world at {self.world}. Start the server once so it creates the world, stop it, then run this again.")
        stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
        self.backup = server / "backups" / f"skyblock-install-{stamp}"

    def act(self, description, action):
        self.say(("would " if self.dry_run else "") + description)
        if not self.dry_run:
            action()

    def confirm(self, question: str) -> bool:
        if self.assume_yes:
            return True
        if not sys.stdin.isatty() and self.ask is input:
            raise InstallError(f"{question} Re-run with --yes to agree without a prompt.")
        return self.ask(f"{question} [y/N] ").strip().lower() in ("y", "yes")

    def back_up(self):
        def run():
            self.backup.mkdir(parents=True, exist_ok=True)
            with zipfile.ZipFile(self.backup / "world-and-settings.zip", "w", zipfile.ZIP_DEFLATED) as archive:
                archive.write(self.properties_path, "server.properties")
                for path in sorted(self.world.rglob("*")):
                    if path.is_file():
                        archive.write(path, Path("worlds") / self.world_name / path.relative_to(self.world))
        self.act(f"back up {self.world} and server.properties to {self.backup}", run)

    def make_void(self):
        level_dat = self.world / "level.dat"
        version, root_name, root = void_world.parse_level_dat(level_dat.read_bytes())
        layers = root.get("FlatWorldLayers", (None, ""))[1]
        already_void = root.get("Generator", (None, None))[1] == void_world.FLAT_GENERATOR and '"minecraft:air"' in str(layers) \
            and "minecraft:bedrock" not in str(layers) and "minecraft:grass" not in str(layers)
        if already_void:
            self.say(f"{self.world_name} is already a void world")
            return
        if not self.dry_run and not self.confirm(f"Turn '{self.world_name}' into an empty void world? Its current terrain is moved into the backup."):
            raise InstallError("Stopped: Skyblock needs a void world.")

        def run():
            void_world.make_void(root, (0, 64, 0))
            data = void_world.serialize_level_dat(version, root_name, root)
            for name in ("level.dat", "level.dat_old"):
                target = self.world / name
                if target.is_file():
                    temp = target.with_name(f".{name}.tmp")
                    temp.write_bytes(data)
                    os.replace(temp, target)
            if (self.world / "db").exists():
                self.backup.mkdir(parents=True, exist_ok=True)
                shutil.move(str(self.world / "db"), str(self.backup / "old-terrain-db"))
        self.act(f"turn {self.world_name} into a void world (old terrain moves to the backup)", run)

    def install_packs(self, bp: Path | None, rp: Path | None):
        for source, folder in ((bp, "behavior_packs"), (rp, "resource_packs")):
            if source is None:
                continue
            target_dir = self.server / folder
            prefix = source.name.rsplit("-", 1)[0] + "-"
            for old in sorted(target_dir.glob(prefix + "*")) if target_dir.is_dir() else []:
                if old.name != source.name:
                    self.act(f"move older {old.name} into the backup",
                             lambda old=old: (self.backup / "old-packs").mkdir(parents=True, exist_ok=True) or shutil.move(str(old), str(self.backup / "old-packs" / old.name)))
            destination = target_dir / source.name

            def copy(source=source, destination=destination, target_dir=target_dir):
                target_dir.mkdir(exist_ok=True)
                if destination.exists():
                    shutil.rmtree(destination)
                copy_tree_plain(source, destination)
            self.act(f"install {source.name} into {folder}/", copy)

    def bind(self, bp: Path | None, rp: Path | None):
        for pack, file_name in ((bp, "world_behavior_packs.json"), (rp, "world_resource_packs.json")):
            if pack is None:
                continue
            header = manifest_of(pack)["header"]
            path = self.world / file_name
            try:
                existing = json.loads(path.read_text(encoding="utf-8")) if path.is_file() else []
            except json.JSONDecodeError:
                raise InstallError(f"{path} is not valid JSON; fix or remove it and run again.")
            entries = [entry for entry in existing if entry.get("pack_id") != header["uuid"]]
            entries.insert(0, {"pack_id": header["uuid"], "version": header["version"]})

            def write(path=path, entries=entries):
                temp = path.with_name(f".{path.name}.tmp")
                temp.write_text(json.dumps(entries, indent=2) + "\n", encoding="utf-8")
                os.replace(temp, path)
            self.act(f"bind {header['name']} {'.'.join(map(str, header['version']))} in {file_name}", write)

    def require_resource_pack(self):
        text = self.properties_path.read_text(encoding="utf-8")
        if re.search(r"(?m)^texturepack-required=true\s*$", text):
            self.say("texturepack-required is already true")
            return
        if re.search(r"(?m)^texturepack-required=", text):
            updated = re.sub(r"(?m)^texturepack-required=.*$", "texturepack-required=true", text)
        else:
            updated = text.rstrip("\n") + "\ntexturepack-required=true\n"
        self.act("set texturepack-required=true in server.properties", lambda: self.properties_path.write_text(updated, encoding="utf-8"))

    def run(self):
        packs = find_packs()
        names = ", ".join(path.name for pair in packs for path in pair if path is not None)
        self.say(f"Installing {names} into {self.server} (world '{self.world_name}')")
        self.back_up()
        self.make_void()
        for bp, rp in packs:
            self.install_packs(bp, rp)
        # Bound in reverse so gumdum_skyblock_main ends up first in each binding file.
        for bp, rp in reversed(packs):
            self.bind(bp, rp)
        self.require_resource_pack()
        port = read_properties(self.properties_path).get("server-port", "19132")
        self.say("")
        self.say("Done." if not self.dry_run else "Dry run: nothing was changed.")
        self.say(f"Start the server; players join at this machine's address, port {port}.")


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="Install or upgrade Gumdum Skyblock on a Bedrock Dedicated Server.")
    parser.add_argument("server", help="the Bedrock Dedicated Server folder")
    parser.add_argument("--world", help="world folder name (default: level-name from server.properties)")
    parser.add_argument("--yes", action="store_true", help="agree to the void-world conversion without asking")
    parser.add_argument("--dry-run", action="store_true", help="show what would happen and change nothing")
    args = parser.parse_args(argv)
    try:
        Installer(Path(args.server).expanduser().resolve(), args.world, args.yes, args.dry_run).run()
        return 0
    except InstallError as error:
        print(f"Install stopped: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())

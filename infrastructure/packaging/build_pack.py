#!/usr/bin/env python3
"""Build the Gumdum Skyblock add-ons.

Every folder in infrastructure/packaging/addons/ is one add-on: its behavior pack, resource
pack, and an addon.json naming its script entry point. Each add-on ships exactly the modules
its entry point imports (followed transitively through the four DDD layers), so add-ons share
the layered source without shipping each other's code. Source files are never modified.

For each add-on the build writes, under infrastructure/packaging/out/ (git-ignored):
    <name>_bp-<version>/   <name>_rp-<version>/   pack folders for a server install
    <name>_bp-<version>.mcpack, <name>_rp-<version>.mcpack
    <name>-<version>.mcaddon                      both packs; double-click to install
    <name>-<version>.mcworld                      a ready void world with both packs inside
                                                  (only when the add-on has a world-template/)
    <name>-<version>-server-kit.zip               install.py, the void-world tool, and the packs

Usage:
  build_pack.py                    build every add-on
  build_pack.py --addon NAME       build one add-on
  build_pack.py --check            validate only, write nothing
"""

from __future__ import annotations

import argparse
import hashlib
import io
import json
import re
import shutil
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PACKAGING = ROOT / "infrastructure" / "packaging"
ADDONS = PACKAGING / "addons"
OUT = PACKAGING / "out"
LAYERS = ("domain", "application", "infrastructure", "presentation")
IMPORT = re.compile(r"""(?:import|export)\s[^'"]*?from\s+'(\.[^']+)'|import\s+'(\.[^']+)'""")
FIXED_TIME = (2026, 1, 1, 0, 0, 0)


class BuildError(Exception):
    pass


def load_json(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def shipped_modules(entry: str) -> list[Path]:
    """The entry module plus everything it imports, transitively, all inside the four layers."""
    start = ROOT / entry
    if not start.is_file():
        raise BuildError(f"entry {entry} does not exist")
    seen, pending = set(), [start.resolve()]
    while pending:
        path = pending.pop()
        if path in seen:
            continue
        relative = path.relative_to(ROOT)
        if relative.parts[0] not in LAYERS:
            raise BuildError(f"{relative} is outside the four DDD layers")
        if ".test." in path.name or "test-support" in relative.parts:
            raise BuildError(f"runtime code imports test code: {relative}")
        seen.add(path)
        for match in IMPORT.finditer(path.read_text(encoding="utf-8")):
            target = (path.parent / (match.group(1) or match.group(2))).resolve()
            if not target.is_file():
                raise BuildError(f"{relative} imports missing module {target.relative_to(ROOT)}")
            pending.append(target)
    return sorted(seen)


def check_addon(folder: Path) -> dict:
    addon = load_json(folder / "addon.json")
    bp = load_json(folder / "behavior-pack" / "manifest.json")
    rp_path = folder / "resource-pack" / "manifest.json"
    rp = load_json(rp_path) if rp_path.is_file() else None
    errors = []
    if addon.get("name") != folder.name:
        errors.append(f"addon.json name must be {folder.name}")
    version = bp["header"]["version"]
    if any(module["version"] != version for module in bp["modules"]):
        errors.append("behavior pack module versions differ from its header")
    script = next((module for module in bp["modules"] if module["type"] == "script"), None)
    if not script or script.get("entry") != f"scripts/{addon['entry']}":
        errors.append(f"script module entry must be scripts/{addon['entry']}")
    uuids = [bp["header"]["uuid"], *(module["uuid"] for module in bp["modules"])]
    if rp:
        uuids += [rp["header"]["uuid"], *(module["uuid"] for module in rp["modules"])]
        if rp["header"]["version"] != version or any(module["version"] != version for module in rp["modules"]):
            errors.append("resource pack version differs from the behavior pack")
        dependency = [dep for dep in bp.get("dependencies", []) if dep.get("uuid") == rp["header"]["uuid"]]
        if not dependency or dependency[0]["version"] != version:
            errors.append("behavior pack does not depend on this resource pack version")
    if len(set(uuids)) != len(uuids):
        errors.append("pack and module UUIDs must all differ")
    version_file = addon.get("version_file")
    if version_file:
        found = re.search(r"ADDON_VERSION = '([0-9.]+)'", (ROOT / version_file).read_text(encoding="utf-8"))
        if not found or found.group(1) != ".".join(map(str, version)):
            errors.append(f"{version_file} does not say {'.'.join(map(str, version))}")
    try:
        modules = shipped_modules(addon["entry"])
    except BuildError as error:
        errors.append(str(error))
        modules = []
    if errors:
        raise BuildError(f"{folder.name}:\n  " + "\n  ".join(errors))
    return {"addon": addon, "bp": bp, "rp": rp, "version": ".".join(map(str, version)), "modules": modules}


def all_addons(only: str | None = None) -> list[Path]:
    folders = sorted(path for path in ADDONS.iterdir() if (path / "addon.json").is_file())
    if only:
        folders = [path for path in folders if path.name == only]
        if not folders:
            raise BuildError(f"no add-on named {only}")
    return folders


def check_shared_uuids(results: list[dict]) -> None:
    seen = {}
    for result in results:
        manifests = [result["bp"]] + ([result["rp"]] if result["rp"] else [])
        for manifest in manifests:
            for uuid in [manifest["header"]["uuid"], *(module["uuid"] for module in manifest["modules"])]:
                if uuid in seen and seen[uuid] != result["addon"]["name"]:
                    raise BuildError(f"UUID {uuid} is used by both {seen[uuid]} and {result['addon']['name']}")
                seen[uuid] = result["addon"]["name"]


def zip_folders(target: Path, folders: list[tuple[Path, str]]) -> str:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        for folder, prefix in folders:
            for path in sorted(folder.rglob("*")):
                if path.is_file():
                    name = f"{prefix}{path.relative_to(folder).as_posix()}"
                    info = zipfile.ZipInfo(name, date_time=FIXED_TIME)
                    info.compress_type = zipfile.ZIP_DEFLATED
                    archive.writestr(info, path.read_bytes())
    target.write_bytes(buffer.getvalue())
    return hashlib.sha256(buffer.getvalue()).hexdigest()


def files_under(folder: Path, prefix: str) -> list[tuple[Path, str]]:
    return [(path, f"{prefix}{path.relative_to(folder).as_posix()}") for path in sorted(folder.rglob("*")) if path.is_file()]


def zip_files(target: Path, entries: list[tuple[Path, str]], extra: dict[str, str] | None = None) -> str:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        items = [(name, source.read_bytes()) for source, name in entries]
        items += [(name, text.encode("utf-8")) for name, text in (extra or {}).items()]
        for name, data in sorted(items):
            info = zipfile.ZipInfo(name, date_time=FIXED_TIME)
            info.compress_type = zipfile.ZIP_DEFLATED
            archive.writestr(info, data)
    target.write_bytes(buffer.getvalue())
    return hashlib.sha256(buffer.getvalue()).hexdigest()


def binding(manifest: dict) -> str:
    return json.dumps([{"pack_id": manifest["header"]["uuid"], "version": manifest["header"]["version"]}], indent=2) + "\n"


KIT_README = """Gumdum Skyblock server kit {version}

1. Start your Bedrock Dedicated Server once so it creates its world, then stop it.
2. Run:  python3 install.py /path/to/your/bedrock-server
   (Windows: py install.py C:\\path\\to\\bedrock-server)
3. Start the server and join.

Run install.py again with a newer kit to upgrade. Add --dry-run to preview.
Guides: https://github.com/gumdum/skyblock/tree/main/docs
"""


def build_addon(folder: Path, result: dict) -> dict:
    name, version = folder.name, result["version"]
    bp_dir, rp_dir = OUT / f"{name}_bp-{version}", OUT / f"{name}_rp-{version}"
    for target in (bp_dir, rp_dir):
        if target.exists():
            shutil.rmtree(target)
    shutil.copytree(folder / "behavior-pack", bp_dir)
    for module in result["modules"]:
        destination = bp_dir / "scripts" / module.relative_to(ROOT)
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(module, destination)
    packs = [(bp_dir, f"{bp_dir.name}/")]
    if result["rp"]:
        shutil.copytree(folder / "resource-pack", rp_dir)
        packs.append((rp_dir, f"{rp_dir.name}/"))
    summary = {"version": version, "scripts": len(result["modules"])}
    for pack_dir, _ in packs:
        summary[f"{pack_dir.name}.mcpack"] = zip_folders(OUT / f"{pack_dir.name}.mcpack", [(pack_dir, "")])
    summary[f"{name}-{version}.mcaddon"] = zip_folders(OUT / f"{name}-{version}.mcaddon", packs)

    template = folder / "world-template"
    if template.is_dir() and result["rp"]:
        entries = files_under(template, "")
        entries += files_under(bp_dir, f"behavior_packs/{bp_dir.name}/")
        entries += files_under(rp_dir, f"resource_packs/{rp_dir.name}/")
        extra = {"world_behavior_packs.json": binding(result["bp"]), "world_resource_packs.json": binding(result["rp"])}
        summary[f"{name}-{version}.mcworld"] = zip_files(OUT / f"{name}-{version}.mcworld", entries, extra)

        kit = [(PACKAGING / "install_server.py", "install.py"), (ROOT / "infrastructure/world/level-dat/void_world.py", "void_world.py")]
        kit += files_under(bp_dir, f"packs/{bp_dir.name}/") + files_under(rp_dir, f"packs/{rp_dir.name}/")
        summary[f"{name}-{version}-server-kit.zip"] = zip_files(OUT / f"{name}-{version}-server-kit.zip", kit, {"README.txt": KIT_README.format(version=version)})
    return summary


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--addon")
    args = parser.parse_args(argv)
    try:
        folders = all_addons(args.addon)
        results = [check_addon(folder) for folder in folders]
        check_shared_uuids(results)
        if args.check:
            for folder, result in zip(folders, results):
                print(f"pack check OK: {folder.name} {result['version']} ({len(result['modules'])} runtime modules)")
            return 0
        OUT.mkdir(exist_ok=True)
        report = {folder.name: build_addon(folder, result) for folder, result in zip(folders, results)}
        print(json.dumps(report, indent=2))
        return 0
    except BuildError as error:
        print(f"pack check failed: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())

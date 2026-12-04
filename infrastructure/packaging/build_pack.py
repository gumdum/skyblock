#!/usr/bin/env python3
"""Assemble the gumdum_skyblock_main behavior and resource packs.

Copies the runtime JavaScript from the four DDD layers into the behavior pack's scripts/
folder (tests, test support, packaging, validation, and offline tools are left out), adds the
pack assets, checks versions line up, and writes folders plus .mcpack archives under
infrastructure/packaging/out/ (git-ignored). Source files are never modified.

Usage:
  build_pack.py            build
  build_pack.py --check    validate only, write nothing
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import shutil
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PACKAGING = ROOT / "infrastructure" / "packaging"
OUT = PACKAGING / "out"
LAYERS = ("domain", "application", "infrastructure", "presentation")
EXCLUDED_DIRS = {"test-support", "packaging", "validation", "level-dat", "herald"}
ENTRY = "scripts/presentation/composition/main.js"


def runtime_scripts() -> list[Path]:
    files = []
    for layer in LAYERS:
        for path in sorted((ROOT / layer).rglob("*.js")):
            relative = path.relative_to(ROOT)
            if any(part in EXCLUDED_DIRS for part in relative.parts):
                continue
            if path.name.endswith((".test.js", ".test.mjs")):
                continue
            files.append(path)
    return files


def manifest(kind: str) -> dict:
    return json.loads((PACKAGING / kind / "manifest.json").read_text(encoding="utf-8"))


def check() -> tuple[dict, dict, list[Path]]:
    bp, rp = manifest("behavior-pack"), manifest("resource-pack")
    errors = []
    version = bp["header"]["version"]
    if any(module["version"] != version for module in bp["modules"]):
        errors.append("behavior pack module versions differ from the header")
    if rp["header"]["version"] != version or any(module["version"] != version for module in rp["modules"]):
        errors.append("resource pack version differs from the behavior pack")
    rp_dependency = [dep for dep in bp["dependencies"] if dep.get("uuid") == rp["header"]["uuid"]]
    if not rp_dependency or rp_dependency[0]["version"] != version:
        errors.append("behavior pack does not depend on this resource pack version")
    source_version = re.search(r"ADDON_VERSION = '([0-9.]+)'", (ROOT / "presentation/composition/version.js").read_text(encoding="utf-8"))
    if not source_version or source_version.group(1) != ".".join(map(str, version)):
        errors.append(f"presentation/composition/version.js does not say {'.'.join(map(str, version))}")
    if bp["modules"][0].get("entry") != ENTRY:
        errors.append(f"script entry must be {ENTRY}")
    uuids = [bp["header"]["uuid"], rp["header"]["uuid"]] + [m["uuid"] for m in bp["modules"] + rp["modules"]]
    if len(set(uuids)) != len(uuids):
        errors.append("pack and module UUIDs must all be different")
    scripts = runtime_scripts()
    names = {path.relative_to(ROOT).as_posix() for path in scripts}
    if "presentation/composition/main.js" not in names:
        errors.append("composition root missing")
    # Every relative import in a shipped script must point at another shipped script.
    for path in scripts:
        for target in re.findall(r"from '(\.[^']+)'", path.read_text(encoding="utf-8")):
            resolved = (path.parent / target).resolve().relative_to(ROOT).as_posix()
            if resolved not in names:
                errors.append(f"{path.relative_to(ROOT)} imports {target}, which is not shipped")
    if errors:
        raise SystemExit("pack check failed:\n  " + "\n  ".join(errors))
    return bp, rp, scripts


def zip_dir(folder: Path, target: Path) -> str:
    with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as archive:
        for path in sorted(folder.rglob("*")):
            if path.is_file():
                info = zipfile.ZipInfo(path.relative_to(folder).as_posix(), date_time=(2026, 1, 1, 0, 0, 0))
                info.compress_type = zipfile.ZIP_DEFLATED
                archive.writestr(info, path.read_bytes())
    return hashlib.sha256(target.read_bytes()).hexdigest()


def build() -> None:
    bp, rp, scripts = check()
    version = ".".join(map(str, bp["header"]["version"]))
    bp_dir = OUT / f"gumdum_skyblock_main_bp-{version}"
    rp_dir = OUT / f"gumdum_skyblock_main_rp-{version}"
    for folder in (bp_dir, rp_dir):
        if folder.exists():
            shutil.rmtree(folder)
    shutil.copytree(PACKAGING / "behavior-pack", bp_dir)
    shutil.copytree(PACKAGING / "resource-pack", rp_dir)
    for path in scripts:
        destination = bp_dir / "scripts" / path.relative_to(ROOT)
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(path, destination)
    summary = {"version": version, "scripts": len(scripts)}
    for folder in (bp_dir, rp_dir):
        summary[folder.name + ".mcpack"] = zip_dir(folder, OUT / f"{folder.name}.mcpack")
    print(json.dumps(summary, indent=2))


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args(argv)
    if args.check:
        _, _, scripts = check()
        print(f"pack check OK: {len(scripts)} runtime scripts")
        return 0
    build()
    return 0


if __name__ == "__main__":
    sys.exit(main())

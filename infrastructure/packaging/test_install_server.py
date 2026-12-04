"""Tests for install_server.py against a fake Bedrock Dedicated Server folder."""

import io
import json
import os
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parents[0] / "world" / "level-dat"))

import install_server  # noqa: E402
import void_world as vw  # noqa: E402

BP_UUID = "12e12705-ef9d-422c-be89-ed1a4e2fc0f0"


def level_dat(generator=1, layers='{"block_layers":[{"block_name":"minecraft:bedrock","count":1}]}'):
    root = {
        "LevelName": (vw.TAG_STRING, "Bedrock level"),
        "Generator": (vw.TAG_INT, generator),
        "FlatWorldLayers": (vw.TAG_STRING, layers),
        "SpawnX": (vw.TAG_INT, 5), "SpawnY": (vw.TAG_INT, 32767), "SpawnZ": (vw.TAG_INT, 5),
    }
    return vw.serialize_level_dat(10, "", root)


WAYPOINTS_UUID = "0f2f6a59-1111-4222-8333-944455556666"
VISUALS_UUID = "7c1d2e3f-1111-4222-8333-944455557777"


def make_companion(base: Path, version: str):
    folder = base / f"gumdum_skyblock_waypoints_bp-{version}"
    folder.mkdir(parents=True)
    parts = [int(part) for part in version.split(".")]
    (folder / "manifest.json").write_text(json.dumps({"header": {"name": "gumdum_skyblock_waypoints BP", "uuid": WAYPOINTS_UUID, "version": parts}}))


def make_packs(base: Path, version: str):
    for kind, uuid in (("bp", BP_UUID), ("rp", "54f5becb-a85b-418d-b4af-8cd8cfdc5a54")):
        folder = base / f"gumdum_skyblock_main_{kind}-{version}"
        folder.mkdir(parents=True)
        parts = [int(part) for part in version.split(".")]
        (folder / "manifest.json").write_text(json.dumps({"header": {"name": f"gumdum_skyblock_main {kind.upper()}", "uuid": uuid, "version": parts}}))


class InstallerTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.server = self.root / "bds"
        self.world = self.server / "worlds" / "Bedrock level"
        (self.world / "db").mkdir(parents=True)
        (self.world / "db" / "000001.ldb").write_bytes(b"terrain")
        (self.world / "level.dat").write_bytes(level_dat())
        (self.server / "server.properties").write_text("server-name=Test\nlevel-name=Bedrock level\nserver-port=19132\ntexturepack-required=false\n")
        (self.world / "world_behavior_packs.json").write_text(json.dumps([{"pack_id": "other-pack", "version": [1, 0, 0]}]))
        self.kit = self.root / "kit" / "packs"
        make_packs(self.kit, "0.1.2")
        install_server.HERE = self.root / "kit"
        self.output = io.StringIO()

    def tearDown(self):
        self.temp.cleanup()

    def installer(self, **options):
        return install_server.Installer(self.server, None, options.get("yes", True), options.get("dry_run", False),
                                        ask=options.get("ask", lambda _: "n"), say=lambda text: self.output.write(text + "\n"))

    def test_fresh_install_does_everything(self):
        self.installer().run()
        _, _, root = vw.parse_level_dat((self.world / "level.dat").read_bytes())
        self.assertEqual(root["Generator"][1], 2)
        self.assertIn("minecraft:air", root["FlatWorldLayers"][1])
        self.assertFalse((self.world / "db").exists(), "old terrain moved out")
        backups = list((self.server / "backups").glob("skyblock-install-*"))
        self.assertEqual(len(backups), 1)
        self.assertTrue((backups[0] / "old-terrain-db" / "000001.ldb").is_file())
        with zipfile.ZipFile(backups[0] / "world-and-settings.zip") as archive:
            self.assertIn("server.properties", archive.namelist())
            self.assertIn("worlds/Bedrock level/level.dat", archive.namelist())
        self.assertTrue((self.server / "behavior_packs" / "gumdum_skyblock_main_bp-0.1.2" / "manifest.json").is_file())
        self.assertTrue((self.server / "resource_packs" / "gumdum_skyblock_main_rp-0.1.2").is_dir())
        bindings = json.loads((self.world / "world_behavior_packs.json").read_text())
        self.assertEqual(bindings[0], {"pack_id": BP_UUID, "version": [0, 1, 2]})
        self.assertIn({"pack_id": "other-pack", "version": [1, 0, 0]}, bindings, "other packs are kept")
        self.assertEqual(json.loads((self.world / "world_resource_packs.json").read_text())[0]["version"], [0, 1, 2])
        self.assertIn("texturepack-required=true", (self.server / "server.properties").read_text())

    def test_upgrade_replaces_the_old_version_and_skips_the_void_step(self):
        self.installer().run()
        make_packs(self.kit, "0.1.3")
        self.installer().run()
        self.assertEqual(sorted(path.name for path in (self.server / "behavior_packs").iterdir()), ["gumdum_skyblock_main_bp-0.1.3"])
        old = [path for path in (self.server / "backups").rglob("gumdum_skyblock_main_bp-0.1.2")]
        self.assertEqual(len(old), 1, "the old pack is kept in a backup")
        self.assertIn("already a void world", self.output.getvalue())
        bindings = json.loads((self.world / "world_behavior_packs.json").read_text())
        self.assertEqual([entry for entry in bindings if entry["pack_id"] == BP_UUID], [{"pack_id": BP_UUID, "version": [0, 1, 3]}])

    def test_companion_add_ons_are_installed_and_bound_after_main(self):
        make_companion(self.kit, "0.1.0")
        (self.kit / "gumdum_skyblock_main_bp-0.1.2.mcpack").write_bytes(b"not a folder")
        self.installer().run()
        self.assertTrue((self.server / "behavior_packs" / "gumdum_skyblock_waypoints_bp-0.1.0" / "manifest.json").is_file())
        bindings = json.loads((self.world / "world_behavior_packs.json").read_text())
        self.assertEqual([entry["pack_id"] for entry in bindings][:2], [BP_UUID, WAYPOINTS_UUID])
        resources = json.loads((self.world / "world_resource_packs.json").read_text())
        self.assertEqual(len(resources), 1, "a behavior-only add-on binds no resource pack")

    def test_resource_only_add_ons_are_installed_and_bound_after_main(self):
        folder = self.kit / "gumdum_skyblock_visuals_rp-0.1.0"
        folder.mkdir(parents=True)
        (folder / "manifest.json").write_text(json.dumps({"header": {"name": "gumdum_skyblock_visuals RP", "uuid": VISUALS_UUID, "version": [0, 1, 0]}}))
        self.installer().run()
        self.assertTrue((self.server / "resource_packs" / "gumdum_skyblock_visuals_rp-0.1.0" / "manifest.json").is_file())
        resources = json.loads((self.world / "world_resource_packs.json").read_text())
        self.assertEqual([entry["pack_id"] for entry in resources], ["54f5becb-a85b-418d-b4af-8cd8cfdc5a54", VISUALS_UUID])
        behaviors = json.loads((self.world / "world_behavior_packs.json").read_text())
        self.assertNotIn(VISUALS_UUID, [entry["pack_id"] for entry in behaviors], "a resource-only add-on binds no behavior pack")

    def test_saying_no_to_the_void_world_changes_nothing_but_the_backup(self):
        with self.assertRaises(install_server.InstallError):
            self.installer(yes=False, ask=lambda _: "no").run()
        self.assertTrue((self.world / "db" / "000001.ldb").is_file())
        self.assertFalse((self.server / "behavior_packs").exists())

    def test_dry_run_writes_nothing(self):
        before = (self.world / "level.dat").read_bytes()
        self.installer(dry_run=True, yes=False, ask=lambda _: self.fail("a dry run must not ask")).run()
        self.assertEqual((self.world / "level.dat").read_bytes(), before)
        self.assertFalse((self.server / "backups").exists())
        self.assertFalse((self.server / "behavior_packs").exists())
        self.assertIn("would install gumdum_skyblock_main_bp-0.1.2", self.output.getvalue())

    def test_missing_world_explains_what_to_do(self):
        (self.world / "level.dat").unlink()
        with self.assertRaisesRegex(install_server.InstallError, "Start the server once"):
            self.installer()


if __name__ == "__main__":
    unittest.main()

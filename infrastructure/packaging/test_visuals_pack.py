"""Checks the gumdum_skyblock_visuals resource pack and resource-only add-ons in the build."""

import json
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import build_pack  # noqa: E402

PACK = HERE / "addons" / "gumdum_skyblock_visuals" / "resource-pack"
SETTINGS = {
    "minecraft:atmosphere_identifier": ("atmosphere_identifier", "atmospherics", "minecraft:atmosphere_settings"),
    "minecraft:color_grading_identifier": ("color_grading_identifier", "color_grading", "minecraft:color_grading_settings"),
    "minecraft:lighting_identifier": ("lighting_identifier", "lighting", "minecraft:lighting_settings"),
    "minecraft:water_identifier": ("water_identifier", "water", "minecraft:water_settings"),
    "minecraft:fog_appearance": ("fog_identifier", "fogs", "minecraft:fog_settings"),
}


def load(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def identifiers(folder: str, root: str) -> set[str]:
    return {load(path)[root]["description"]["identifier"] for path in (PACK / folder).glob("*.json")}


def keyframes(node, path=""):
    """Every keyframe object (all keys are times) anywhere in a settings file."""
    if isinstance(node, dict):
        if node and all(key.replace(".", "", 1).isdigit() for key in node):
            yield path, node
        for key, value in node.items():
            yield from keyframes(value, f"{path}.{key}")


def colours(node, path=""):
    if isinstance(node, dict):
        for key, value in node.items():
            yield from colours(value, f"{path}.{key}")
    elif isinstance(node, list) and len(node) == 3 and all(isinstance(value, int) for value in node):
        yield path, node


class VisualsPackTests(unittest.TestCase):
    def test_manifest_declares_vibrant_visuals(self):
        manifest = load(PACK / "manifest.json")
        self.assertEqual(manifest["capabilities"], ["pbr"])
        self.assertGreaterEqual(manifest["header"]["min_engine_version"], [1, 21, 120])

    def test_plains_points_at_settings_this_pack_defines(self):
        components = load(PACK / "biomes" / "plains.client_biome.json")["minecraft:client_biome"]["components"]
        for component, (field, folder, root) in SETTINGS.items():
            wanted = components[component][field]
            self.assertTrue(wanted.startswith("gumdum:"), f"{wanted} must use our namespace")
            self.assertIn(wanted, identifiers(folder, root), f"plains asks for {wanted}, which {folder}/ does not define")

    def test_only_our_namespace_is_defined(self):
        for _, (_, folder, root) in SETTINGS.items():
            for identifier in identifiers(folder, root):
                self.assertTrue(identifier.startswith("gumdum:"), f"{folder}: {identifier}")

    def test_keyframes_run_from_noon_to_noon_and_colours_are_bytes(self):
        for path in PACK.rglob("*.json"):
            data = load(path)
            for where, frames in keyframes(data):
                times = [float(key) for key in frames]
                self.assertTrue(all(0.0 <= time <= 1.0 for time in times), f"{path.name}{where}")
                self.assertIn(0.0, times, f"{path.name}{where} needs a value at noon (0.0)")
                self.assertIn(1.0, times, f"{path.name}{where} needs a value at noon (1.0)")
            for where, colour in colours(data):
                self.assertTrue(all(0 <= value <= 255 for value in colour), f"{path.name}{where}")

    def test_documented_ranges(self):
        grading = load(PACK / "color_grading" / "skyblock_color_grading.json")["minecraft:color_grading_settings"]
        self.assertNotIn(grading["tone_mapping"]["operator"], ("hable", "aces"), "filmic tone mapping costs more on phones")
        self.assertTrue(1000 <= grading["color_grading"]["temperature"]["temperature"] <= 15000)
        lighting = load(PACK / "lighting" / "skyblock_lighting.json")["minecraft:lighting_settings"]
        self.assertTrue(all(0.0 <= value <= 5.0 for value in lighting["ambient"]["illuminance"].values()))
        fog = load(PACK / "fogs" / "skyblock_fog_setting.json")["minecraft:fog_settings"]
        self.assertNotIn("air", fog["distance"], "distance fog would also change players without Vibrant Visuals")
        air = fog["volumetric"]["density"]["air"]
        self.assertLess(air["max_density_height"], air["zero_density_height"], "haze is thickest below the islands")


class ResourceOnlyAddonTests(unittest.TestCase):
    def test_visuals_is_checked_as_a_resource_only_add_on(self):
        result = build_pack.check_addon(HERE / "addons" / "gumdum_skyblock_visuals")
        self.assertIsNone(result["bp"])
        self.assertEqual(result["modules"], [])
        self.assertEqual(result["version"], ".".join(map(str, load(PACK / "manifest.json")["header"]["version"])))

    def test_a_resource_only_add_on_may_not_name_a_script(self):
        with tempfile.TemporaryDirectory() as temp:
            folder = Path(temp) / "gumdum_skyblock_example"
            (folder / "resource-pack").mkdir(parents=True)
            (folder / "addon.json").write_text(json.dumps({"name": folder.name, "entry": "presentation/x.js"}))
            (folder / "resource-pack" / "manifest.json").write_text(json.dumps({
                "header": {"uuid": "a", "version": [0, 1, 0]},
                "modules": [{"type": "resources", "uuid": "b", "version": [0, 1, 0]}]}))
            with self.assertRaisesRegex(build_pack.BuildError, "names no entry"):
                build_pack.check_addon(folder)


if __name__ == "__main__":
    unittest.main()

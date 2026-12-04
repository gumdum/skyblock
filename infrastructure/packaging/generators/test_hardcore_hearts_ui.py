import unittest

import hardcore_hearts_ui as ui


class HardcoreHeartsUiTest(unittest.TestCase):
    def test_committed_ui_matches_generator(self):
        self.assertEqual(ui.main(["--check"]), 0)

    def test_every_slot_has_every_fill_and_a_background(self):
        hearts = ui.hearts_file()
        for slot in range(ui.SLOTS):
            controls = hearts[f"heart_slot_{slot}"]["controls"]
            names = [next(iter(control)) for control in controls]
            self.assertEqual(names, ["background"] + [f"fill_{code}" for code in ui.FILLS])
            for code in ui.FILLS:
                fill = next(control[f"fill_{code}"] for control in controls if f"fill_{code}" in control)
                self.assertIn(f"'§{slot}§{code}'", fill["bindings"][1]["source_property_name"])

    def test_vanilla_hearts_and_title_hide_only_for_skyblock_titles(self):
        hud = ui.hud_file()
        self.assertIn("'§s§b§h'", hud["heart_renderer"]["bindings"][2]["source_property_name"])
        self.assertIn("'§s§b'", hud["hud_title_text/title_frame"]["bindings"][1]["source_property_name"])
        for layout in ("centered_gui_elements_at_bottom_middle", "centered_gui_elements_at_bottom_middle_touch", "not_centered_gui_elements"):
            self.assertEqual(hud[layout]["modifications"][0]["operation"], "insert_back")


if __name__ == "__main__":
    unittest.main()

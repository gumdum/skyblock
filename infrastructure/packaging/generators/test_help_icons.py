import unittest
from pathlib import Path

import help_icons as icons

ROOT = Path(__file__).resolve().parents[3]


class HelpIconsTest(unittest.TestCase):
    def test_committed_icons_match_generator(self):
        self.assertEqual(icons.main(["--check"]), 0)

    def test_every_grid_is_sixteen_square_and_uses_known_colours(self):
        for name, (rows, colours) in icons.ICONS.items():
            self.assertEqual(len(rows), 16, name)
            for row in rows:
                self.assertEqual(len(row), 16, name)
                self.assertTrue(set(row) <= set(colours) | {"."}, name)

    def test_the_help_page_names_every_icon(self):
        forms = (ROOT / "presentation/forms/realm-book-forms.js").read_text()
        for name in icons.ICONS:
            self.assertIn(f"'textures/gumdum/help/{name}'", forms)


if __name__ == "__main__":
    unittest.main()

"""Checks the main resource pack's replacements for the vanilla sleeping lines."""

import json
import re
import unittest
from pathlib import Path

TEXTS = Path(__file__).resolve().parent / "addons" / "gumdum_skyblock_main" / "resource-pack" / "texts"
REPLACED = ("chat.type.sleeping", "multiplayer.playersSleeping")


def entries(path: Path) -> dict:
    found = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        if line.strip() and not line.startswith("##"):
            key, _, value = line.partition("=")
            found[key] = value
    return found


class MainTextsTests(unittest.TestCase):
    def test_every_listed_language_replaces_the_sleeping_lines(self):
        languages = json.loads((TEXTS / "languages.json").read_text(encoding="utf-8"))
        self.assertIn("en_US", languages)
        for language in languages:
            found = entries(TEXTS / f"{language}.lang")
            self.assertEqual(set(found), set(REPLACED), language)

    def test_no_line_asks_players_to_sleep_together(self):
        for path in TEXTS.glob("*.lang"):
            for key, value in entries(path).items():
                self.assertNotRegex(value, re.compile(r"same time|more players|players sleeping", re.I), f"{path.name} {key}")

    def test_the_chat_line_names_only_the_sleeper(self):
        # The game passes the sleeper's name and a count; the replacement uses the name alone.
        value = entries(TEXTS / "en_US.lang")["chat.type.sleeping"]
        self.assertIn("%1$s", value)
        self.assertNotIn("%2$s", value)
        self.assertEqual(value.count("%"), 1)


if __name__ == "__main__":
    unittest.main()

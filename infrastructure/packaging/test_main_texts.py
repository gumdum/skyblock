"""Checks the main resource pack's replacements for the vanilla sleeping lines and bed caption."""

import json
import re
import unittest
from pathlib import Path

PACK = Path(__file__).resolve().parent / "addons" / "gumdum_skyblock_main" / "resource-pack"
TEXTS = PACK / "texts"
REPLACED = (
    "chat.type.sleeping",
    "multiplayer.playersSleeping",
    "gumdum.bed.sleeping",
    # The Ore UI bed screen (Deep Freeze, 1.26.70) reads its caption from these.
    "hbui.Bedtime.messageWaitingForOthersSingularNight",
    "hbui.Bedtime.messageWaitingForOthersPluralNight",
    "hbui.Bedtime.messageWaitingForOthersSingularThunderstorm",
    "hbui.Bedtime.messageWaitingForOthersPluralThunderstorm",
)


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
                self.assertNotRegex(value, re.compile(r"same time|more players|other player|players sleeping|will be skipped", re.I), f"{path.name} {key}")

    def test_the_bed_caption_shows_our_line_not_the_game_count(self):
        # The vanilla caption is the game's live #wake_up_label_panel text ("waiting for N other
        # players"). A "parent/child" key does not reach a control inside a controls array (main
        # 0.1.21 still showed the count), so the label is removed by name and our own label, with
        # no binding, is added in its place through the screen's modifications.
        screen = json.loads((PACK / "ui" / "in_bed_screen.json").read_text(encoding="utf-8"))
        self.assertEqual(screen["namespace"], "bed")
        self.assertEqual(set(screen), {"namespace", "in_bed_screen_content"})
        changes = screen["in_bed_screen_content"]["modifications"]
        self.assertEqual(changes[0], {"array_name": "controls", "operation": "remove", "control_name": "wake_up_label_panel"})
        self.assertEqual(changes[1]["array_name"], "controls")
        self.assertEqual(changes[1]["operation"], "insert_back")
        [control] = changes[1]["value"]
        [(name, label)] = control.items()
        self.assertNotEqual(name, "wake_up_label_panel")
        self.assertEqual(label["type"], "label")
        self.assertEqual(label["text"], "gumdum.bed.sleeping")
        self.assertNotIn("bindings", label)

    def test_the_chat_line_names_only_the_sleeper(self):
        # The game passes the sleeper's name and a count; the replacement uses the name alone.
        value = entries(TEXTS / "en_US.lang")["chat.type.sleeping"]
        self.assertIn("%1$s", value)
        self.assertNotIn("%2$s", value)
        self.assertEqual(value.count("%"), 1)


if __name__ == "__main__":
    unittest.main()

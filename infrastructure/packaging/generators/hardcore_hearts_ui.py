#!/usr/bin/env python3
"""Generate the gumdum_skyblock_hardcore_hearts resource-pack UI.

Bedrock only draws hardcore hearts for a whole hardcore world, so the pack draws its own row.
The script sends each Hardcore player a hidden title made only of formatting codes, so it draws
nothing even without this pack (see presentation/hud/hardcore-hearts-token.js); this UI:

  * hides any title that carries the Skyblock marker, so the token is never seen;
  * hides vanilla's heart renderer while the hearts token is present;
  * draws ten hearts from vanilla's own textures/ui/hardcore/* textures, one image per heart
    and fill, each shown only while the token holds that heart's fragment (§<slot>§<code>).

The output is committed so the pack can be read and reviewed; test_hardcore_hearts_ui.py fails
when it drifts from this generator.

Usage:
  hardcore_hearts_ui.py            write the files
  hardcore_hearts_ui.py --check    exit 1 if the committed files differ
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
UI_DIR = ROOT / "infrastructure/packaging/addons/gumdum_skyblock_hardcore_hearts/resource-pack/ui"
NAMESPACE = "gumdum_skyblock_hearts"

# Must match presentation/hud/hardcore-hearts-token.js (a Node test checks it).
TITLE_MARKER = "§s§b"
HEARTS_MARKER = TITLE_MARKER + "§h"
SLOTS = 10
HEART_SPACING = 8
HEART_SIZE = 9
FILLS = {
    "n": "textures/ui/hardcore/heart",
    "m": "textures/ui/hardcore/heart_half",
    "p": "textures/ui/hardcore/poison_heart",
    "q": "textures/ui/hardcore/poison_heart_half",
    "w": "textures/ui/hardcore/wither_heart",
    "x": "textures/ui/hardcore/wither_heart_half",
}
BACKGROUND = "textures/ui/heart_background"

TITLE = {"binding_name": "#hud_title_text_string", "binding_name_override": "#gsb_title", "binding_type": "global", "binding_condition": "always"}
SURVIVAL_UI = {"binding_name": "#show_survival_ui", "binding_name_override": "#gsb_survival_ui"}


def contains(text: str) -> str:
    return f"(not ((#gsb_title - '{text}') = #gsb_title))"


def lacks(text: str) -> str:
    return f"((#gsb_title - '{text}') = #gsb_title)"


def visible_when(expression: str) -> dict:
    return {"binding_type": "view", "source_property_name": expression, "target_property_name": "#visible", "binding_condition": "always"}


def fragment(slot: int, code: str) -> str:
    return f"§{slot}§{code}"


def hearts_file() -> dict:
    elements: dict = {}
    for slot in range(SLOTS):
        controls = [{"background": {"type": "image", "texture": BACKGROUND, "size": [HEART_SIZE, HEART_SIZE], "layer": 1}}]
        for code, texture in FILLS.items():
            controls.append({f"fill_{code}": {
                "type": "image",
                "texture": texture,
                "size": [HEART_SIZE, HEART_SIZE],
                "layer": 2,
                "bindings": [dict(TITLE), visible_when(contains(fragment(slot, code)))],
            }})
        elements[f"heart_slot_{slot}"] = {
            "type": "panel",
            "size": [HEART_SIZE, HEART_SIZE],
            "anchor_from": "top_left",
            "anchor_to": "top_left",
            "offset": [slot * HEART_SPACING, 0],
            "controls": controls,
        }
    elements["hearts_row"] = {
        "type": "panel",
        "size": [(SLOTS - 1) * HEART_SPACING + HEART_SIZE, HEART_SIZE],
        "layer": 5,
        "bindings": [dict(SURVIVAL_UI), dict(TITLE), visible_when(f"(#gsb_survival_ui and {contains(HEARTS_MARKER)})")],
        "controls": [{f"heart_slot_{slot}@{NAMESPACE}.heart_slot_{slot}": {}} for slot in range(SLOTS)],
    }
    return {"namespace": NAMESPACE, **elements}


def insert_row(offset: list[int], anchor_from: str, anchor_to: str) -> dict:
    return {"modifications": [{
        "array_name": "controls",
        "operation": "insert_back",
        "value": [{f"gsb_hardcore_hearts@{NAMESPACE}.hearts_row": {"offset": offset, "anchor_from": anchor_from, "anchor_to": anchor_to}}],
    }]}


def hud_file() -> dict:
    # Vanilla places heart_rend (a 1x1 custom renderer) at offset [-1, -40] from the bottom-left
    # of the centered panels and at [2, 2] from the top-left in the classic touch layout. The row
    # is placed so its top-left corner sits where that renderer's top-left corner is.
    return {
        "namespace": "hud",
        "hud_title_text/title_frame": {"bindings": [dict(TITLE), visible_when(lacks(TITLE_MARKER))]},
        "heart_renderer": {"bindings": [dict(SURVIVAL_UI), dict(TITLE), visible_when(f"(#gsb_survival_ui and {lacks(HEARTS_MARKER)})")]},
        "centered_gui_elements_at_bottom_middle": insert_row([-1, -41], "bottom_left", "top_left"),
        "centered_gui_elements_at_bottom_middle_touch": insert_row([-1, -41], "bottom_left", "top_left"),
        "not_centered_gui_elements": insert_row([2, 2], "top_left", "top_left"),
    }


def outputs() -> dict[Path, str]:
    render = lambda value: json.dumps(value, indent=2, ensure_ascii=True) + "\n"
    return {
        UI_DIR / "_ui_defs.json": render({"ui_defs": [f"ui/{NAMESPACE}.json"]}),
        UI_DIR / f"{NAMESPACE}.json": render(hearts_file()),
        UI_DIR / "hud_screen.json": render(hud_file()),
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args(argv)
    stale = []
    for path, text in outputs().items():
        current = path.read_text(encoding="utf-8") if path.is_file() else None
        if current == text:
            continue
        if args.check:
            stale.append(path.relative_to(ROOT).as_posix())
        else:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(text, encoding="utf-8")
            print(f"wrote {path.relative_to(ROOT)}")
    if stale:
        print("out of date (run hardcore_hearts_ui.py): " + ", ".join(stale), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())

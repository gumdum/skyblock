"""Tests for the players file (run: python3 -m unittest discover -s infrastructure/server/herald)."""

import json
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import skyblock_players as players  # noqa: E402

NOW = 1_796_000_000.0   # 2026-11-30T...Z
MS = 1000


def main_part(player_id="p1", name="Pat", at=NOW - 600, **fields):
    part = {
        "event": "sheet", "part": "main", "id": player_id, "name": name, "hidden": False, "mode": "survival", "active": True,
        "played_days": 12, "runs": 1, "hardcore_deaths": 0, "start_overs": 0,
        "milestones": {"earned": 4, "total": 31}, "islands": {"reached": 3, "total": 23},
        "best_hardcore_days": 0, "last_seen_at": int((at - 60) * MS), "seen_now": False,
    }
    part.update(fields)
    return part


def helmet(**extra):
    item = {"id": "minecraft:diamond_helmet", "name": "Diamond Helmet", "count": 1,
            "enchantments": [{"name": "Protection", "level": 3}], "durability": {"remaining": 301, "max": 363}}
    item.update(extra)
    return item


GEAR = {"head": helmet(), "chest": None, "legs": None, "feet": None, "mainhand": None,
        "offhand": {"id": "minecraft:torch", "name": "Torch", "count": 47, "enchantments": [], "durability": None}}


def challenges_part(player_id="p1", **fields):
    part = {"event": "sheet", "part": "challenges", "id": player_id, "rank": {"tier": 2, "title": "Settler"},
            "challenges": {"completed": 18, "total": 31}, "daily_streak": 3}
    part.update(fields)
    return part


def achievements_part(player_id="p1", latest=None):
    latest = latest if latest is not None else [
        {"name": "Gilded Generator", "category": "skyblock", "medal": "silver", "earned_at": int((NOW - 900) * MS)},
        {"name": "Getting Wood", "category": "minecraft", "medal": "bronze", "earned_at": int((NOW - 5000) * MS)},
    ]
    return {"event": "sheet", "part": "achievements", "id": player_id,
            "achievements": {"earned": 3, "total": 106, "skyblock": {"earned": 1, "total": 34},
                             "minecraft": {"earned": 2, "total": 72}, "latest": latest},
            "expeditions": {"cleared": 1, "total": 16}}


def generator_part(player_id="p1", tier=3, name="Gilded"):
    return {"event": "sheet", "part": "generator", "id": player_id, "generator": {"tier": tier, "name": name},
            "base": {"tier": 1, "name": "Pebble"}}


def team_part(player_id, owner_id, owner_name, role="member", size=2):
    return {"event": "sheet", "part": "team", "id": player_id,
            "team": {"owner_id": owner_id, "owner_name": owner_name, "role": role, "size": size}}


def full(sheets, player_id="p1", name="Pat", at=NOW - 600, **main):
    sheets.apply_sheet(main_part(player_id, name, at, **main), at)
    sheets.apply_sheet(challenges_part(player_id), at)
    sheets.apply_sheet(achievements_part(player_id), at)
    sheets.apply_sheet(generator_part(player_id), at)


def by_tag(document):
    return {entry["gamertag"]: entry for entry in document["players"]}


class DocumentTests(unittest.TestCase):
    def test_a_full_sheet_matches_the_contract_field_for_field(self):
        sheets = players.PlayerSheets()
        full(sheets, gear=GEAR, xp_level=14, seen_now=True)
        document, skipped = sheets.document(NOW, online={"pat"})
        self.assertEqual(skipped, [])
        self.assertEqual(document["schema_version"], "skyblock-players-v1")
        pat = by_tag(document)["Pat"]
        self.assertEqual(pat, {
            "gamertag": "Pat", "hidden": False, "mode": "survival", "online": True,
            "last_seen_at": players.stamp(NOW), "rank": {"tier": 2, "title": "Settler"}, "xp_level": 14, "team": None,
            "played_days": 12, "runs": 1, "hardcore_deaths": 0, "start_overs": 0,
            "achievements": {"earned": 3, "total": 106, "skyblock": {"earned": 1, "total": 34}, "minecraft": {"earned": 2, "total": 72},
                             "latest": [
                                 {"name": "Gilded Generator", "category": "skyblock", "medal": "silver", "earned_at": players.stamp(NOW - 900)},
                                 {"name": "Getting Wood", "category": "minecraft", "medal": "bronze", "earned_at": players.stamp(NOW - 5000)},
                             ]},
            "generator": {"tier": 3, "name": "Gilded"}, "expeditions": {"cleared": 1, "total": 16},
            "challenges": {"completed": 18, "total": 31}, "milestones": {"earned": 4, "total": 31},
            "islands": {"reached": 3, "total": 23}, "best_hardcore_days": 0, "daily_streak": 3,
            "gear_seen_at": players.stamp(NOW - 600), "gear": GEAR,
        })
        players.check_document(document, NOW)

    def test_offline_players_keep_their_gear_and_level_and_are_last_seen_when_they_left(self):
        sheets = players.PlayerSheets()
        full(sheets, at=NOW - 3000, gear=GEAR, xp_level=9, seen_now=True)
        sheets.disconnected("Pat", NOW - 800)
        sheets.apply_sheet(main_part(at=NOW - 100, played_days=13, last_seen_at=int((NOW - 2010) * MS)), NOW - 100)   # the startup sweep
        pat = by_tag(sheets.document(NOW, online=set())[0])["Pat"]
        self.assertEqual((pat["online"], pat["last_seen_at"], pat["xp_level"], pat["played_days"]),
                         (False, players.stamp(NOW - 800), 9, 13))
        self.assertEqual((pat["gear_seen_at"], pat["gear"]["head"]["name"]), (players.stamp(NOW - 3000), "Diamond Helmet"))

    def test_no_gear_on_record_means_every_slot_is_empty(self):
        sheets = players.PlayerSheets()
        full(sheets)
        pat = by_tag(sheets.document(NOW, online=set())[0])["Pat"]
        self.assertEqual((pat["gear_seen_at"], set(pat["gear"].values()), pat["xp_level"]), (None, {None}, 0))

    def test_hidden_players_are_only_a_gamertag_and_nobody_learns_their_name_from_a_team(self):
        sheets = players.PlayerSheets()
        full(sheets, "p1", "QuietQuokka", gear=GEAR, seen_now=True)
        sheets.apply_sheet(main_part("p1", "QuietQuokka", hidden=True), NOW - 10)
        full(sheets, "p2", "Sam")
        sheets.apply_sheet(team_part("p2", "p1", "QuietQuokka"), NOW - 10)
        document, _ = sheets.document(NOW, online={"quietquokka"})
        tags = by_tag(document)
        self.assertEqual(tags["QuietQuokka"], {"gamertag": "QuietQuokka", "hidden": True})
        self.assertEqual(tags["Sam"]["team"], {"name": "Island Team", "role": "member", "size": 2})
        self.assertNotIn("QuietQuokka", json.dumps(tags["Sam"]))
        # Nothing but the name is kept for a hidden player, so their old gear never comes back.
        self.assertEqual(sheets.parts["p1"]["main"]["fields"], {"name": "QuietQuokka", "hidden": True})

    def test_a_team_is_named_after_its_owner_as_main_last_named_them(self):
        sheets = players.PlayerSheets()
        full(sheets, "p1", "Pat")
        full(sheets, "p2", "Sam")
        sheets.apply_sheet(team_part("p2", "p1", "OldPatName", role="co_owner", size=3), NOW)
        sheets.apply_sheet(team_part("p1", "p1", "Pat", role="owner", size=3), NOW)
        tags = by_tag(sheets.document(NOW, online=set())[0])
        self.assertEqual(tags["Sam"]["team"], {"name": "Pat's Team", "role": "co_owner", "size": 3})
        self.assertEqual(tags["Pat"]["team"]["role"], "owner")
        sheets.apply_sheet({"event": "sheet", "part": "team", "id": "p2", "team": None}, NOW)
        self.assertIsNone(by_tag(sheets.document(NOW, online=set())[0])["Sam"]["team"])

    def test_missing_companion_parts_are_empty_once_any_player_taught_the_totals(self):
        sheets = players.PlayerSheets()
        sheets.apply_sheet(main_part("p2", "Newcomer"), NOW)
        self.assertEqual(sheets.document(NOW, online=set())[0]["players"], [])
        full(sheets, "p1", "Pat")
        newcomer = by_tag(sheets.document(NOW, online=set())[0])["Newcomer"]
        self.assertEqual((newcomer["rank"], newcomer["challenges"], newcomer["generator"], newcomer["daily_streak"]),
                         ({"tier": 0, "title": None}, {"completed": 0, "total": 31}, {"tier": 1, "name": "Pebble"}, 0))
        self.assertEqual(newcomer["achievements"]["total"], 106)
        self.assertEqual(newcomer["expeditions"], {"cleared": 0, "total": 16})

    def test_players_who_never_picked_a_mode_or_were_never_seen_are_left_out(self):
        sheets = players.PlayerSheets()
        full(sheets, "p1", "Pat")
        full(sheets, "p2", "Lobby", mode=None, runs=0)
        full(sheets, "p3", "Ghost", last_seen_at=None)
        sheets.apply_sheet(achievements_part("p3", latest=[]), NOW)
        self.assertEqual(list(by_tag(sheets.document(NOW, online=set())[0])), ["Pat"])

    def test_hardcore_best_is_never_below_the_days_survived(self):
        sheets = players.PlayerSheets()
        full(sheets, mode="hardcore", played_days=9, best_hardcore_days=4)
        pat = by_tag(sheets.document(NOW, online=set())[0])["Pat"]
        self.assertEqual((pat["mode"], pat["played_days"], pat["best_hardcore_days"]), ("hardcore", 9, 9))

    def test_gamertags_are_unique_ignoring_case_and_the_newest_profile_wins(self):
        sheets = players.PlayerSheets()
        full(sheets, "old", "pat", at=NOW - 5000, played_days=1)
        full(sheets, "new", "Pat", at=NOW - 10, played_days=7)
        document, _ = sheets.document(NOW, online=set())
        self.assertEqual([(entry["gamertag"], entry["played_days"]) for entry in document["players"]], [("Pat", 7)])

    def test_an_off_contract_player_is_left_out_by_field_and_the_rest_are_written(self):
        sheets = players.PlayerSheets()
        full(sheets, "p1", "Pat", gear={**GEAR, "head": helmet(count=0)}, seen_now=True)
        full(sheets, "p2", "Sam")
        document, skipped = sheets.document(NOW, online=set())
        self.assertEqual(list(by_tag(document)), ["Sam"])
        self.assertEqual(skipped, ["Pat (off-contract at gear.head.count)"])
        players.check_document(document, NOW)

    def test_the_latest_achievements_never_outnumber_the_earned_ones_or_carry_unknown_times(self):
        sheets = players.PlayerSheets()
        full(sheets)
        part = achievements_part(latest=[{"name": "A", "category": "skyblock", "medal": "gold", "earned_at": 0}] +
                                 achievements_part()["achievements"]["latest"] * 3)
        sheets.apply_sheet(part, NOW)
        latest = by_tag(sheets.document(NOW, online=set())[0])["Pat"]["achievements"]["latest"]
        self.assertEqual(len(latest), 3)

    def test_check_document_names_the_field_never_the_value(self):
        sheets = players.PlayerSheets()
        full(sheets)
        document, _ = sheets.document(NOW, online=set())
        document["players"][0]["rank"] = {"tier": 0, "title": "Secret Title"}
        with self.assertRaises(players.ContractError) as caught:
            players.check_document(document, NOW)
        self.assertEqual(str(caught.exception), "players[0].rank.title")


class ExporterTests(unittest.TestCase):
    def test_the_file_is_replaced_whole_and_the_state_survives_a_restart(self):
        with tempfile.TemporaryDirectory() as directory:
            path, state = os.path.join(directory, "players.json"), os.path.join(directory, "players-state.json")
            exporter = players.PlayersExporter(path, state, log=lambda text: None)
            full(exporter.sheets, gear=GEAR, seen_now=True)
            self.assertTrue(exporter.due(NOW))
            self.assertTrue(exporter.publish(NOW, set()))
            with open(path, encoding="utf-8") as stream:
                written = json.load(stream)
            self.assertEqual([entry["gamertag"] for entry in written["players"]], ["Pat"])
            self.assertEqual(sorted(os.listdir(directory)), ["players-state.json", "players.json"])
            if os.name == "posix":
                self.assertEqual(os.stat(path).st_mode & 0o777, 0o644)
                self.assertEqual(os.stat(state).st_mode & 0o777, 0o600)
            again, had_state = players.load_state(state)
            self.assertTrue(had_state)
            self.assertEqual(again.document(NOW, set())[0], written)
            self.assertEqual(players.load_state(os.path.join(directory, "none.json"))[1], False)

    def test_writes_follow_changes_at_most_every_few_seconds_and_at_least_every_five_minutes(self):
        with tempfile.TemporaryDirectory() as directory:
            exporter = players.PlayersExporter(os.path.join(directory, "players.json"), None, log=lambda text: None)
            exporter.publish(NOW, set())
            self.assertFalse(exporter.due(NOW + 1))
            exporter.touch()
            self.assertFalse(exporter.due(NOW + 1))
            self.assertTrue(exporter.due(NOW + players.WRITE_GAP))
            exporter.publish(NOW + players.WRITE_GAP, set())
            self.assertFalse(exporter.due(NOW + players.WRITE_EVERY))
            self.assertTrue(exporter.due(NOW + players.WRITE_GAP + players.WRITE_EVERY))


if __name__ == "__main__":
    unittest.main()

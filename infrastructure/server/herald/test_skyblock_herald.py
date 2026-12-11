"""Tests for the Skyblock Herald (run: python3 -m unittest discover -s infrastructure/server/herald)."""

import io
import json
import os
import sys
import tempfile
import unittest
import urllib.error

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import skyblock_herald as herald  # noqa: E402

UNIT = "skyblock.service"


def entry(body, at=1_700_000_000.0, unit=UNIT, prefix="NO LOG FILE! - "):
    # Real server lines carry a millisecond timestamp, so different moments never look identical.
    stamp = f"2026-12-03 22:00:00:{int(at * 1000) % 100000:05d} INFO"
    return {"_SYSTEMD_UNIT": unit, "MESSAGE": f"{prefix}[{stamp}] {body}", "__REALTIME_TIMESTAMP": str(int(at * 1_000_000))}


def report(payload, at=1_700_000_000.0):
    return entry(f"[Scripting] GUMDUM_SKYBLOCK_REPORT v=1 {json.dumps(payload)}", at)


class RecordingChannel:
    def __init__(self):
        self.posts = []

    def post(self, text, nonce):
        self.posts.append((text, nonce))
        return None


class Clock:
    def __init__(self, now):
        self.now = now

    def __call__(self):
        return self.now


class ParsingTests(unittest.TestCase):
    def test_joins_leaves_and_reports(self):
        self.assertEqual(herald.parse_entry(entry("Player connected: Pat, xuid: 123"), UNIT).kind, "connected")
        self.assertEqual(herald.parse_entry(entry("Player disconnected: Pat, xuid: 123, pfid: abc"), UNIT).player, "Pat")
        parsed = herald.parse_entry(report({"event": "death", "name": "Pat", "cause": "void"}), UNIT)
        self.assertEqual((parsed.kind, parsed.player, parsed.report["cause"]), ("report", "Pat", "void"))
        self.assertEqual(herald.parse_entry(entry("Level Name: Skyblock"), UNIT).kind, "started")

    def test_other_units_and_test_builds_are_ignored(self):
        self.assertIsNone(herald.parse_entry(entry("Player connected: Pat, xuid: 1", unit="smp.service"), UNIT))
        self.assertIsNone(herald.parse_entry(report({"event": "run_start", "name": "Build Test", "mode": "hardcore"}), UNIT))
        self.assertIsNone(herald.parse_entry(entry("[Scripting] GUMDUM_SKYBLOCK_REPORT v=1 {broken"), UNIT))


class RenderingTests(unittest.TestCase):
    def test_deaths(self):
        survival = herald.render_report({"event": "death", "name": "Pat", "cause": "void", "mode": "survival", "islandDay": 3, "outcome": "respawn_home"}, 1)
        self.assertEqual(survival.text, "💀 **Pat** fell into the void on Island Day 3.")
        hardcore = herald.render_report({"event": "death", "name": "Pat", "cause": "lava", "mode": "hardcore", "hardcoreDays": 8, "outcome": "retire_and_restart"}, 1)
        self.assertIn("☠️ **Pat** tried to swim in lava. Their Hardcore run is over after 8 days", hardcore.text)

    def test_deaths_name_the_killer(self):
        def text(**fields):
            return herald.render_report({"event": "death", "name": "Pat", "mode": "survival", "islandDay": 2, "outcome": "respawn_home", **fields}, 1).text
        self.assertEqual(text(cause="entityAttack", killer="a Zombie", killerIsPlayer=False), "💀 **Pat** was slain by a Zombie on Island Day 2.")
        self.assertEqual(text(cause="projectile", killer="a Skeleton", killerIsPlayer=False), "💀 **Pat** was shot by a Skeleton on Island Day 2.")
        self.assertEqual(text(cause="entityAttack", killer="Drizzle", killerIsPlayer=True), "💀 **Pat** was slain by **Drizzle** on Island Day 2.")
        self.assertEqual(text(cause="lava", killer="a Zombie", killerIsPlayer=False), "💀 **Pat** tried to swim in lava while fighting a Zombie on Island Day 2.")
        self.assertEqual(text(cause="entityAttack", killer="*Bob*", killerIsPlayer=False), "💀 **Pat** was slain by \\*Bob\\* on Island Day 2.")
        self.assertEqual(text(cause="stalactite"), "💀 **Pat** was skewered by a falling stalactite on Island Day 2.")
        self.assertEqual(text(cause="somethingNew"), "💀 **Pat** died on Island Day 2.")

    def test_milestones_mode_and_runs(self):
        milestone = herald.render_report({"event": "milestone", "name": "Pat", "mode": "survival", "title": "Reached the Badlands island"}, 1)
        self.assertEqual(milestone.text, "🏆 **Pat** reached the Badlands island")
        self.assertIn("went **Hardcore** on Island Day 4", herald.render_report({"event": "mode", "name": "Pat", "mode": "hardcore", "islandDay": 4}, 1).text)
        self.assertIsNone(herald.render_report({"event": "run_start", "name": "Pat", "mode": "survival", "run": 1}, 1))
        self.assertIn("fresh islands", herald.render_report({"event": "run_start", "name": "Pat", "mode": "survival", "run": 2}, 1).text)

    def test_generator_top_tier_is_announced_and_lower_tiers_are_quiet(self):
        top = herald.render_report({"event": "generator_tier", "name": "Pat", "mode": "survival", "tier": 5, "tierName": "Gem"}, 1)
        self.assertIn("top tier, **Gem**", top.text)
        self.assertIsNone(herald.render_report({"event": "generator_tier", "name": "Pat", "mode": "survival", "tier": 3, "tierName": "Gilded"}, 1))

    def test_gold_achievements_are_announced_and_bronze_and_silver_stay_quiet(self):
        gold = herald.render_report({"event": "achievement", "name": "Pat", "id": "the_deep_end", "title": "The Deep End", "medal": "gold"}, 1)
        self.assertEqual(gold.text, "🥇 **Pat** earned the Gold achievement **The Deep End**.")
        other = herald.render_report({"event": "achievement", "name": "Pat", "id": "gem_generator", "title": "Gem Generator", "medal": "gold"}, 1)
        self.assertNotEqual(gold.key, other.key, "two at once are both posted")
        for medal in ("bronze", "silver", None):
            self.assertIsNone(herald.render_report({"event": "achievement", "name": "Pat", "id": "barnyard", "title": "Barnyard", "medal": medal}, 1))

    def test_island_download_codes_are_never_posted(self):
        made = {"event": "island_download", "codeSha256": "a" * 64, "requesterId": "-1", "requesterName": "Pat",
                "ownerId": "-1", "ownerName": "Pat", "mode": "hardcore", "day": "2026-12-09", "createdAt": 1, "expiresAt": 2}
        self.assertIsNone(herald.render_report(made, 1))
        self.assertIsNone(herald.render_report({"event": "island_download_cancel", "codeSha256": "a" * 64, "requesterId": "-1", "at": 1}, 1))

    def test_names_are_escaped(self):
        self.assertEqual(herald.bold("x_y*z"), "**x\\_y\\*z**")


class HeraldTests(unittest.TestCase):
    def make(self, now=1_700_000_000.0):
        clock = Clock(now)
        channel = RecordingChannel()
        return herald.Herald(herald.PresenceLedger(120), channel, UNIT, clock=clock), channel, clock

    def test_quick_reconnect_is_silent_and_lines_are_deduplicated(self):
        bot, channel, clock = self.make()
        join = entry("Player connected: Pat, xuid: 1")
        bot.observe(join)
        bot.observe(dict(join))  # the same line arrives twice
        bot.tick()
        self.assertEqual([text for text, _ in channel.posts], ["🟢 **Pat** joined **Gumdum Skyblock**"])
        bot.observe(entry("Player disconnected: Pat, xuid: 1", at=clock.now + 10))
        bot.observe(entry("Player connected: Pat, xuid: 1", at=clock.now + 30))
        clock.now += 400
        bot.tick()
        self.assertEqual(len(channel.posts), 1)

    def test_leave_after_grace_reports_play_time(self):
        bot, channel, clock = self.make()
        bot.observe(entry("Player connected: Pat, xuid: 1"))
        bot.observe(entry("Player disconnected: Pat, xuid: 1", at=clock.now + 42 * 60))
        clock.now += 42 * 60 + 121
        bot.tick()
        self.assertEqual(channel.posts[-1][0], "🔴 **Pat** left **Gumdum Skyblock** (played 42 min)")

    def test_reports_are_posted_and_stale_ones_dropped(self):
        bot, channel, clock = self.make()
        bot.observe(report({"event": "milestone", "name": "Pat", "title": "Found a diamond in the sky"}, at=clock.now))
        bot.observe(report({"event": "milestone", "name": "Old", "title": "Something"}, at=clock.now - 3600))
        bot.tick()
        self.assertEqual([text for text, _ in channel.posts], ["🏆 **Pat** found a diamond in the sky"])

    def test_rate_limit_waits_and_retries(self):
        calls = []

        class Limited:
            def __init__(self):
                self.first = True

            def __call__(self, request, timeout):
                calls.append(json.loads(request.data))
                if self.first:
                    self.first = False
                    raise urllib.error.HTTPError(request.full_url, 429, "slow down", {}, io.BytesIO(b'{"retry_after": 2}'))
                return Ok()

        class Ok:
            status = 200

            def __enter__(self):
                return self

            def __exit__(self, *exc):
                return False

        clock = Clock(1_700_000_000.0)
        channel = herald.DiscordChannel("token", "123456789012345678", opener=Limited())
        bot = herald.Herald(herald.PresenceLedger(120), channel, UNIT, clock=clock)
        bot.observe(entry("Player connected: Pat, xuid: 1"))
        bot.tick()
        self.assertEqual(len(bot.outbox), 1)
        clock.now += 3
        bot.tick()
        self.assertEqual(len(bot.outbox), 0)
        self.assertEqual(calls[-1]["allowed_mentions"], {"parse": []})
        self.assertEqual(calls[0]["nonce"], calls[1]["nonce"])

    def test_channel_id_is_validated(self):
        with self.assertRaises(ValueError):
            herald.DiscordChannel("token", "not-a-channel")

    def test_webhook_posts_as_herald_without_the_bot_token(self):
        seen = []

        class Ok:
            status = 204

            def __enter__(self):
                return self

            def __exit__(self, *exc):
                return False

        def opener(request, timeout):
            seen.append(request)
            return Ok()

        url = "https://discord.com/api/webhooks/123456789012345678/" + "a" * 68
        channel = herald.WebhookChannel(url, "Herald", opener=opener)
        self.assertIsNone(channel.post("💀 **Pat** fell into the void.", "n1"))
        request = seen[0]
        self.assertEqual(request.full_url, url + "?wait=true")
        self.assertIsNone(request.get_header("Authorization"))
        body = json.loads(request.data)
        self.assertEqual(body["username"], "Herald")
        self.assertEqual(body["allowed_mentions"], {"parse": []})
        self.assertNotIn("nonce", body)
        for bad in ["", "https://example.com/api/webhooks/1/x", "https://discord.com/api/v10/channels/123456789012345678/messages"]:
            with self.assertRaises(ValueError):
                herald.WebhookChannel(bad)


def snowflake(at):
    return str((int(at * 1000) - herald.DISCORD_EPOCH_MS) << 22)


def discord_message(content, at, name="Sam", **extra):
    return {"id": snowflake(at), "type": 0, "content": content,
            "author": {"id": "42", "username": name.lower(), "global_name": name}, **extra}


class FakeInbox:
    def __init__(self):
        self.batches = []

    def poll(self):
        return (self.batches.pop(0) if self.batches else []), herald.CHAT_POLL_EVERY


class RecordingSay:
    def __init__(self):
        self.lines = []

    def say(self, name, text):
        self.lines.append((name, text))
        return True


class RecordingChatChannel:
    def __init__(self):
        self.posts = []

    def post_as(self, player, text, nonce):
        self.posts.append((player, text))
        return None


class ChatBridgeTests(unittest.TestCase):
    def make(self, now=1_800_000_000.0, server_up=True):
        clock = Clock(now)
        inbox, say, out = FakeInbox(), RecordingSay(), RecordingChatChannel()
        chat = herald.ChatBridge(inbox, say, out)
        bot = herald.Herald(herald.PresenceLedger(120), RecordingChannel(), UNIT, clock=clock,
                            live=herald.LiveRoster(server_up), chat=chat)
        return bot, inbox, say, out, clock

    def test_game_chat_goes_to_discord_under_the_player_name_and_not_to_the_herald_channel(self):
        bot, _, _, out, clock = self.make()
        bot.observe(report({"event": "chat", "name": "Pat", "message": "anyone got *sand*?"}, at=clock.now))
        bot.tick()
        self.assertEqual(out.posts, [("Pat", "anyone got \\*sand\\*?")])
        self.assertEqual(bot.channel.posts, [])

    def test_replayed_game_chat_is_not_posted(self):
        bot, _, _, out, clock = self.make()
        bot.quiet_before = clock.now
        bot.observe(report({"event": "chat", "name": "Pat", "message": "old"}, at=clock.now - 30))
        bot.tick()
        self.assertEqual(out.posts, [])

    def test_discord_messages_reach_the_game_and_bots_and_webhooks_do_not(self):
        bot, inbox, say, _, clock = self.make()
        bot.observe(entry("Player connected: Pat, xuid: 1", at=clock.now - 5))
        inbox.batches.append([
            discord_message("hello <@99> <:wave:123456789012345678>", clock.now - 1,
                            mentions=[{"id": "99", "username": "pat", "global_name": "Pat"}]),
            discord_message("from the bridge", clock.now - 1, webhook_id="1"),
            discord_message("beep", clock.now - 1) | {"author": {"id": "7", "username": "herald", "bot": True}},
            discord_message("old news", clock.now - 3600),
            discord_message("", clock.now - 1, attachments=[{"content_type": "image/png"}]),
        ])
        bot.tick()
        self.assertEqual(say.lines, [("Sam", "hello @Pat :wave:"), ("Sam", "[image]")])

    def test_nothing_reaches_the_game_while_nobody_is_online(self):
        bot, inbox, say, _, clock = self.make()
        inbox.batches.append([discord_message("anyone on?", clock.now)])
        bot.tick()
        self.assertEqual(say.lines, [])
        bot.observe(entry("Player connected: Pat, xuid: 1", at=clock.now))
        bot.observe(entry("Stopping server...", at=clock.now + 1))
        inbox.batches.append([discord_message("still there?", clock.now + 1)])
        clock.now += herald.CHAT_POLL_EVERY
        bot.tick()
        self.assertEqual(say.lines, [])

    def test_discord_text_is_flattened_and_capped_for_the_game(self):
        line = herald.discord_line_for_game(discord_message("line one\nline two §c red " + "x" * 400, 1_800_000_000.0))
        self.assertEqual(line[0], "Sam")
        self.assertTrue(line[1].startswith("line one line two red "))
        self.assertLessEqual(len(line[1]), herald.CHAT_TO_GAME_MAX)
        self.assertIsNone(herald.discord_line_for_game(discord_message("joined", 1, type=7)))

    def test_inbox_starts_at_the_newest_message_and_then_reads_after_it(self):
        urls = []

        class Response:
            status = 200

            def __init__(self, body):
                self.body = body

            def read(self):
                return self.body

            def __enter__(self):
                return self

            def __exit__(self, *exc):
                return False

        replies = [b'[{"id": "500"}]', b'[{"id": "502"}, {"id": "501"}]']

        def opener(request, timeout):
            urls.append(request.full_url)
            self.assertEqual(request.get_header("Authorization"), "Bot token")
            return Response(replies.pop(0))

        inbox = herald.DiscordInbox("token", "123456789012345678", opener=opener)
        self.assertEqual(inbox.poll()[0], [])
        self.assertEqual([m["id"] for m in inbox.poll()[0]], ["501", "502"])
        self.assertTrue(urls[0].endswith("?limit=1"))
        self.assertTrue(urls[1].endswith("?after=500&limit=50"))
        self.assertEqual(inbox.after, "502")

    def test_webhook_posts_as_the_player_unless_discord_forbids_the_name(self):
        seen = []

        class Ok:
            status = 204

            def __enter__(self):
                return self

            def __exit__(self, *exc):
                return False

        def opener(request, timeout):
            seen.append(json.loads(request.data))
            return Ok()

        channel = herald.WebhookChannel("https://discord.com/api/webhooks/123456789012345678/" + "a" * 68, "Skyblock", opener=opener)
        channel.post_as("Pat", "hi @everyone", "n")
        channel.post_as("DiscordFan", "hi", "n")
        self.assertEqual((seen[0]["username"], seen[0]["content"], seen[0]["allowed_mentions"]), ("Pat", "hi @everyone", {"parse": []}))
        self.assertEqual((seen[1]["username"], seen[1]["content"]), ("Skyblock", "**DiscordFan**: hi"))


class MemoryFile:
    def __init__(self):
        self.documents = []

    def write(self, document):
        self.documents.append(document)


class LiveStatusTests(unittest.TestCase):
    def make(self, server_up=True, now=1_700_000_000.0, quiet_before=0.0):
        clock = Clock(now)
        channel, live_file = RecordingChannel(), MemoryFile()
        bot = herald.Herald(herald.PresenceLedger(120), channel, UNIT, clock=clock,
                            live=herald.LiveRoster(server_up), live_file=live_file, quiet_before=quiet_before)
        return bot, channel, live_file, clock

    def test_roster_is_incomplete_until_caught_up_then_lists_players_without_grace(self):
        bot, _, live_file, clock = self.make()
        bot.observe(entry("Player connected: Pat, xuid: 1", at=clock.now - 60))
        bot.tick()
        first = live_file.documents[-1]
        self.assertEqual((first["schema_version"], first["server_online"], first["observer_complete"], first["players"]),
                         ("skyblock-live-v1", True, False, []))
        bot.caught_up()
        bot.tick()
        self.assertEqual(live_file.documents[-1]["players"], [{"name": "Pat", "online_since": "2023-11-14T22:12:20Z"}])
        self.assertTrue(live_file.documents[-1]["observer_complete"])
        bot.observe(entry("Player disconnected: Pat, xuid: 1", at=clock.now))
        bot.tick()
        self.assertEqual(live_file.documents[-1]["players"], [])

    def test_server_stop_and_start_clear_the_roster(self):
        bot, _, live_file, clock = self.make()
        bot.caught_up()
        bot.observe(entry("Player connected: Pat, xuid: 1"))
        bot.observe(entry("Stopping server...", at=clock.now + 1))
        bot.tick()
        down = live_file.documents[-1]
        self.assertEqual((down["server_online"], down["observer_complete"], down["players"]), (False, False, []))
        bot.observe(entry("Level Name: Skyblock", at=clock.now + 20))
        bot.tick()
        self.assertEqual((live_file.documents[-1]["server_online"], live_file.documents[-1]["observer_complete"]), (True, True))

    def test_unchanged_roster_is_rewritten_every_thirty_seconds(self):
        bot, _, live_file, clock = self.make()
        bot.tick()
        bot.tick()
        self.assertEqual(len(live_file.documents), 1)
        clock.now += herald.LIVE_EVERY
        bot.tick()
        self.assertEqual(len(live_file.documents), 2)
        self.assertEqual(live_file.documents[-1]["generated_at"], "2023-11-14T22:13:50Z")

    def test_replayed_events_update_the_roster_but_are_never_announced(self):
        bot, channel, live_file, clock = self.make(quiet_before=1_700_000_000.0)
        bot.observe(entry("Player connected: Old, xuid: 1", at=clock.now - 600))
        bot.observe(entry("Player connected: Gone, xuid: 2", at=clock.now - 500))
        bot.observe(entry("Player disconnected: Gone, xuid: 2", at=clock.now - 400))
        bot.observe(report({"event": "death", "name": "Old", "cause": "void"}, at=clock.now - 300))
        bot.caught_up()
        clock.now += 300
        bot.tick()
        self.assertEqual(channel.posts, [])
        self.assertEqual([p["name"] for p in live_file.documents[-1]["players"]], ["Old"])
        bot.observe(entry("Player disconnected: Old, xuid: 1", at=clock.now))
        clock.now += 121
        bot.tick()
        self.assertEqual(channel.posts[-1][0], "🔴 **Old** left **Gumdum Skyblock** (played 15 min)")

    def test_offline_server_is_never_complete(self):
        bot, _, live_file, _ = self.make(server_up=False)
        bot.caught_up()
        bot.tick()
        self.assertEqual((live_file.documents[-1]["server_online"], live_file.documents[-1]["observer_complete"]), (False, False))

    def test_live_file_is_written_atomically_and_world_readable(self):
        with tempfile.TemporaryDirectory() as directory:
            path = os.path.join(directory, "live.json")
            herald.LiveFile(path).write({"schema_version": "skyblock-live-v1", "players": [{"name": "Pät"}]})
            with open(path, encoding="utf-8") as stream:
                self.assertEqual(json.load(stream)["players"][0]["name"], "Pät")
            self.assertEqual(os.stat(path).st_mode & 0o777, 0o644)
            self.assertEqual(os.listdir(directory), ["live.json"])

    def test_active_since_reads_systemd(self):
        class Result:
            def __init__(self, stdout):
                self.stdout = stdout

        self.assertEqual(herald.active_since(UNIT, run=lambda *a, **k: Result("ActiveState=active\nActiveEnterTimestamp=@1796484305\n")), 1796484305)
        self.assertIsNone(herald.active_since(UNIT, run=lambda *a, **k: Result("ActiveState=inactive\nActiveEnterTimestamp=\n")))

    def test_journal_stream_replays_from_the_run_start(self):
        calls = []

        def popen(args, **kwargs):
            calls.append(args)
            return None

        herald.JournalStream(UNIT, since=1796484300, popen=popen)
        herald.JournalStream(UNIT, popen=popen)
        self.assertIn("--since=@1796484300", calls[0])
        self.assertIn("--lines=0", calls[1])



class PlayersFileTests(unittest.TestCase):
    """The herald joins the add-ons' score sheet parts into the website's players file."""

    def sheet(self, part, at, **fields):
        return report({"event": "sheet", "part": part, "id": "-4294967295", **fields}, at=at)

    def test_sheet_lines_need_an_id_not_a_name(self):
        event = herald.parse_entry(self.sheet("challenges", 1_700_000_000.0, daily_streak=2), UNIT)
        self.assertEqual((event.kind, event.player, event.report["daily_streak"]), ("sheet", None, 2))
        self.assertIsNone(herald.parse_entry(report({"event": "sheet", "part": "main"}), UNIT))

    def test_players_file_is_written_once_caught_up_with_who_is_online(self):
        now = 1_796_000_000.0
        with tempfile.TemporaryDirectory() as directory:
            path = os.path.join(directory, "players.json")
            exporter = herald.PlayersExporter(path, os.path.join(directory, "players-state.json"), log=lambda text: None)
            clock = Clock(now)
            bot = herald.Herald(herald.PresenceLedger(120), RecordingChannel(), UNIT, clock=clock,
                                live=herald.LiveRoster(True), live_file=MemoryFile(), quiet_before=now, players=exporter)
            bot.observe(entry("Player connected: Pat, xuid: 1", at=now - 300))
            bot.observe(self.sheet("main", now - 200, name="Pat", hidden=False, mode="hardcore", active=True, played_days=3, runs=2,
                                   hardcore_deaths=1, start_overs=0, milestones={"earned": 2, "total": 31},
                                   islands={"reached": 1, "total": 23}, best_hardcore_days=8, last_seen_at=None, seen_now=True,
                                   xp_level=5, gear={"head": None, "chest": None, "legs": None, "feet": None, "mainhand": None, "offhand": None}))
            bot.observe(self.sheet("challenges", now - 199, rank={"tier": 0, "title": None}, challenges={"completed": 1, "total": 31}, daily_streak=1))
            bot.observe(self.sheet("achievements", now - 198, achievements={"earned": 0, "total": 106, "skyblock": {"earned": 0, "total": 34},
                                   "minecraft": {"earned": 0, "total": 72}, "latest": []}, expeditions={"cleared": 0, "total": 16}))
            bot.observe(self.sheet("generator", now - 197, generator={"tier": 1, "name": "Pebble"}, base={"tier": 1, "name": "Pebble"}))
            bot.tick()
            self.assertFalse(os.path.exists(path))
            bot.caught_up()
            bot.tick()
            with open(path, encoding="utf-8") as stream:
                document = json.load(stream)
            pat = document["players"][0]
            self.assertEqual((pat["gamertag"], pat["online"], pat["last_seen_at"], pat["mode"], pat["best_hardcore_days"]),
                             ("Pat", True, document["generated_at"], "hardcore", 8))
            self.assertNotIn("-4294967295", json.dumps(document))
            bot.observe(entry("Player disconnected: Pat, xuid: 1", at=now + 10))
            clock.now = now + 10 + herald.WRITE_GAP
            bot.tick()
            with open(path, encoding="utf-8") as stream:
                pat = json.load(stream)["players"][0]
            self.assertEqual((pat["online"], pat["last_seen_at"]), (False, "2026-11-30T00:53:30Z"))

if __name__ == "__main__":
    unittest.main()

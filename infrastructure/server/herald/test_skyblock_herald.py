"""Tests for the Skyblock Herald (run: python3 -m unittest discover -s infrastructure/server/herald)."""

import io
import json
import os
import sys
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

    def test_milestones_mode_and_runs(self):
        milestone = herald.render_report({"event": "milestone", "name": "Pat", "mode": "survival", "title": "Reached the Badlands island"}, 1)
        self.assertEqual(milestone.text, "🏆 **Pat** reached the Badlands island")
        self.assertIn("went **Hardcore** on Island Day 4", herald.render_report({"event": "mode", "name": "Pat", "mode": "hardcore", "islandDay": 4}, 1).text)
        self.assertIsNone(herald.render_report({"event": "run_start", "name": "Pat", "mode": "survival", "run": 1}, 1))
        self.assertIn("fresh archipelago", herald.render_report({"event": "run_start", "name": "Pat", "mode": "survival", "run": 2}, 1).text)

    def test_generator_top_tier_is_announced_and_lower_tiers_are_quiet(self):
        top = herald.render_report({"event": "generator_tier", "name": "Pat", "mode": "survival", "tier": 5, "tierName": "Gem"}, 1)
        self.assertIn("top tier, **Gem**", top.text)
        self.assertIsNone(herald.render_report({"event": "generator_tier", "name": "Pat", "mode": "survival", "tier": 3, "tierName": "Gilded"}, 1))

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


if __name__ == "__main__":
    unittest.main()

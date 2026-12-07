"""Tests for the Skyblock bridge health helper (run: python3 -m unittest discover -s infrastructure/server/bridge)."""

import io
import json
import os
import subprocess
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import skyblock_bridge_health as health  # noqa: E402

UNIT = "bridge-under-test.service"
STARTED = 1_765_065_278.0  # service start, unix seconds
CONFIG = """# Core session settings
session:
  remote-address: skyblock.example.test
  remote-port: '19136'
  update-interval: 30
  session-info:
    host-name: Gumdum Skyblock
debug-mode: false
suppress-session-update-message: false
config-version: 7
"""


def completed(stdout="", returncode=0):
    return subprocess.CompletedProcess(args=(), returncode=returncode, stdout=stdout, stderr="")


def startup_lines(at=STARTED):
    return [
        f"{at + 5:.6f} host java[1]: [INFO] [Primary Session] Successfully authenticated as Bot (1) with 4/1000 friends",
        f"{at + 6:.6f} host java[1]: [INFO] [Primary Session] NetherNet signaling started on ID: 1",
        f"{at + 7:.6f} host java[1]: [INFO] [Primary Session] Creation of Xbox LIVE session was successful!",
    ]


def updates(first, last, step=30.0):
    lines, at = [], first
    while at <= last:
        lines.append(f"{at:.6f} host java[1]: [INFO] [Primary Session] Updated session!")
        at += step
    return lines


class FakeSystem:
    """Answers systemctl and journalctl for one bridge and records restarts."""

    def __init__(self, journal_lines, active="active", sub="running", restart_code=0):
        self.journal_lines = journal_lines
        self.active = active
        self.sub = sub
        self.restart_code = restart_code
        self.commands = []

    def __call__(self, command):
        self.commands.append(command)
        if command[:2] == ("systemctl", "show"):
            return completed(
                f"ActiveState={self.active}\nSubState={self.sub}\nMainPID=1\nExecMainStatus=0\n"
                f"ActiveEnterTimestamp=@{int(STARTED)}\n"
            )
        if command[0] == "journalctl":
            if not self.journal_lines:
                return completed("", 1)
            return completed("\n".join(self.journal_lines) + "\n")
        if command[:2] == ("systemctl", "restart"):
            return completed("", self.restart_code)
        raise AssertionError(f"unexpected command {command}")

    def restarts(self):
        return [command for command in self.commands if command[:2] == ("systemctl", "restart")]


class BridgeHealthTest(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        root = Path(self.directory.name)
        self.config = root / "instance" / "config.yml"
        self.config.parent.mkdir()
        self.config.write_text(CONFIG, encoding="utf-8")
        self.environment = {
            "SKYBLOCK_BRIDGE_UNIT": UNIT,
            "SKYBLOCK_BRIDGE_CONFIG": str(self.config),
            "SKYBLOCK_BRIDGE_TARGET": "skyblock.example.test:19136",
            "RUNTIME_DIRECTORY": str(root / "state"),
        }
        self.target = health.target_from_environment(self.environment)

    def tearDown(self):
        self.directory.cleanup()

    # --- identity -------------------------------------------------------------------

    def test_environment_builds_the_one_target(self):
        self.assertEqual(self.target.unit, UNIT)
        self.assertEqual((self.target.public_host, self.target.public_port), ("skyblock.example.test", 19136))

    def test_systemd_runtime_directory_holds_the_episode(self):
        # systemd RuntimeDirectory= sets RUNTIME_DIRECTORY, not STATE_DIRECTORY (first install, 2026-12-07).
        self.assertEqual(self.target.state_directory, Path(self.environment["RUNTIME_DIRECTORY"]))
        fallback = {key: value for key, value in self.environment.items() if key != "RUNTIME_DIRECTORY"}
        fallback["STATE_DIRECTORY"] = "/run/state-fallback"
        self.assertEqual(health.target_from_environment(fallback).state_directory, Path("/run/state-fallback"))

    def test_never_targets_the_bedrock_server_unit(self):
        with self.assertRaises(health.BridgeHealthError):
            health.target_from_environment({**self.environment, "SKYBLOCK_BRIDGE_UNIT": "skyblock.service"})

    def test_missing_or_unsafe_environment_fails_closed(self):
        for key, value in (
            ("SKYBLOCK_BRIDGE_UNIT", ""),
            ("SKYBLOCK_BRIDGE_UNIT", "bad unit; rm.service"),
            ("SKYBLOCK_BRIDGE_CONFIG", "relative/config.yml"),
            ("SKYBLOCK_BRIDGE_TARGET", "skyblock.example.test"),
            ("SKYBLOCK_BRIDGE_TARGET", "skyblock.example.test:99999"),
            ("RUNTIME_DIRECTORY", ""),
        ):
            with self.subTest(key=key, value=value), self.assertRaises(health.BridgeHealthError):
                health.target_from_environment({**self.environment, key: value})

    def test_main_reports_failure_without_environment(self):
        output = io.StringIO()
        with redirect_stdout(output):
            code = health.main(["probe"], FakeSystem([]), lambda: STARTED, environment={})
        self.assertEqual(code, 1)
        self.assertEqual(json.loads(output.getvalue())["recovery"], "failed-alert-required")

    # --- probing --------------------------------------------------------------------

    def test_updating_bridge_is_healthy_and_left_alone(self):
        system = FakeSystem(startup_lines() + updates(STARTED + 30, STARTED + 3600))
        result = health.recover_target(self.target, system, lambda: STARTED + 3620)
        self.assertEqual((result["state"], result["recovery"]), ("healthy", "not-needed"))
        self.assertEqual(system.restarts(), [])

    def test_december_sixth_freeze_is_restarted_once(self):
        # Production 2026-12-06: updates every 30 s, then silence while the JVM kept running.
        last_update = STARTED + 3600
        system = FakeSystem(startup_lines() + updates(STARTED + 30, last_update))
        result = health.recover_target(self.target, system, lambda: last_update + 660)
        self.assertEqual((result["state"], result["recovery"]), ("stalled", "restarted"))
        self.assertEqual(system.restarts(), [("systemctl", "restart", UNIT)])

    def test_short_silence_is_only_observed(self):
        last_update = STARTED + 3600
        system = FakeSystem(startup_lines() + updates(STARTED + 30, last_update))
        result = health.recover_target(self.target, system, lambda: last_update + 300)
        self.assertEqual(result["recovery"], "not-needed")
        self.assertEqual(system.restarts(), [])

    def test_failed_ping_followed_by_updates_stays_healthy(self):
        lines = startup_lines() + [
            f"{STARTED + 40:.6f} host java[1]: [ERROR] [Primary Session] Failed to ping server",
            f"{STARTED + 40:.6f} host java[1]: java.net.ConnectException: could not be reached: connection refused",
        ] + updates(STARTED + 70, STARTED + 600)
        result = health.recover_target(self.target, FakeSystem(lines), lambda: STARTED + 620)
        self.assertEqual(result["state"], "healthy")

    def test_fresh_start_gets_startup_grace(self):
        system = FakeSystem([])
        result = health.recover_target(self.target, system, lambda: STARTED + 20)
        self.assertEqual(result["recovery"], "observing")
        self.assertEqual(system.restarts(), [])

    def test_stopped_unit_is_left_to_systemd(self):
        system = FakeSystem([], active="inactive", sub="dead")
        result = health.recover_target(self.target, system, lambda: STARTED + 9999)
        self.assertEqual((result["state"], result["recovery"]), ("process-down", "not-eligible"))
        self.assertEqual(system.restarts(), [])

    def test_wrong_relay_target_is_never_restarted(self):
        self.config.write_text(CONFIG.replace("skyblock.example.test", "elsewhere.example.test"), encoding="utf-8")
        system = FakeSystem(startup_lines())
        result = health.recover_target(self.target, system, lambda: STARTED + 9999)
        self.assertEqual((result["state"], result["recovery"]), ("target-mismatch", "not-eligible"))
        self.assertEqual(system.restarts(), [])

    def test_suppressed_update_messages_make_silence_unmeasurable(self):
        self.config.write_text(CONFIG.replace("suppress-session-update-message: false", "suppress-session-update-message: true"), encoding="utf-8")
        system = FakeSystem(startup_lines())
        result = health.recover_target(self.target, system, lambda: STARTED + 9999)
        self.assertEqual(result["silent_seconds"], None)
        self.assertEqual(system.restarts(), [])

    def test_dead_main_thread_is_restarted_without_waiting(self):
        lines = startup_lines() + [f'{STARTED + 10:.6f} host java[1]: Exception in thread "main" java.lang.IllegalStateException']
        system = FakeSystem(lines)
        result = health.recover_target(self.target, system, lambda: STARTED + 15)
        self.assertEqual((result["state"], result["recovery"]), ("startup-failure", "restarted"))

    # --- backoff --------------------------------------------------------------------

    def test_restarts_back_off_within_one_episode(self):
        stuck = startup_lines() + updates(STARTED + 30, STARTED + 60)
        now = STARTED + 60 + 700
        self.assertEqual(health.recover_target(self.target, FakeSystem(stuck), lambda: now)["recovery"], "restarted")
        # Still stuck a minute later: inside the first 300-second backoff.
        self.assertEqual(health.recover_target(self.target, FakeSystem(stuck), lambda: now + 60)["recovery"], "backoff")
        self.assertEqual(health.recover_target(self.target, FakeSystem(stuck), lambda: now + 301)["recovery"], "restarted")
        episode = health.read_episode(self.target)
        self.assertEqual(episode["restart_count"], 2)
        self.assertEqual(os.stat(health.state_path(self.target)).st_mode & 0o777, 0o600)

    def test_settled_health_clears_the_episode(self):
        health.write_episode(self.target, 3, STARTED)
        system = FakeSystem(startup_lines() + updates(STARTED + 30, STARTED + 1800))
        health.recover_target(self.target, system, lambda: STARTED + 1810)
        self.assertIsNone(health.read_episode(self.target))

    def test_unsafe_episode_file_fails_closed(self):
        health.write_episode(self.target, 1, STARTED)
        os.chmod(health.state_path(self.target), 0o644)
        with self.assertRaises(health.BridgeHealthError):
            health.read_episode(self.target)

    def test_failed_restart_requires_an_alert(self):
        stuck = startup_lines() + updates(STARTED + 30, STARTED + 60)
        result = health.recover_target(self.target, FakeSystem(stuck, restart_code=1), lambda: STARTED + 800)
        self.assertEqual(result["recovery"], "failed-alert-required")


if __name__ == "__main__":
    unittest.main()

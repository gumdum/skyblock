#!/usr/bin/env python3
"""Probe and boundedly recover the Skyblock MCXboxBroadcast friend bridge.

The bridge can stop posting Xbox session updates while its JVM keeps running, so
systemd never restarts it and the server quietly drops off friends lists. A systemd
timer runs this helper every minute; after ten silent minutes it restarts the bridge
unit, with growing spacing between restarts in one stuck episode. It never targets
the Bedrock server unit.

This is an intentional copy of the proven Hardcore and SMP bridge health helper,
narrowed to one bridge whose identity comes from the systemd unit's environment.

Environment (all required):
    SKYBLOCK_BRIDGE_UNIT     the bridge's systemd unit, for example name.service
    SKYBLOCK_BRIDGE_CONFIG   absolute path of the bridge instance config.yml
    SKYBLOCK_BRIDGE_TARGET   the public Bedrock destination it must relay to, host:port
    RUNTIME_DIRECTORY        set by systemd RuntimeDirectory=; holds the episode record
                             (STATE_DIRECTORY is accepted when RUNTIME_DIRECTORY is unset)

Usage: skyblock_bridge_health.py probe|recover
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import stat
import subprocess
import sys
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Callable, Iterable, Mapping


JOURNAL_EVENT_FILTER = (
    r"auth|login|session|classcastexception|jsonrpc|codec|signaling|"
    r"timeout|timed out|unknownhost|connectexception|connection refused|dns|"
    r"broadcaster|nethernet"
)
# A working bridge logs "Updated session!" every update interval (30 seconds).
# The Hardcore and SMP bridges' journals held one self-healing gap of 6.4 minutes;
# ten silent minutes means stuck.
STALL_SECONDS = 600
# Minimum spacing after each restart within one stuck episode; the last value repeats.
RESTART_BACKOFF_SECONDS = (300, 600, 1200, 1800)
# A healthy probe ends a stuck episode only once its last restart is this old,
# so a bridge that flaps between healthy and stuck keeps its backoff.
EPISODE_SETTLE_SECONDS = 900
# Restarting cannot repair these: re-authentication, a wrong public target, or a
# stopped unit (systemd owns process restarts) need an operator.
NEVER_RESTART_STATES = frozenset({"authentication-required", "target-mismatch", "process-down"})
MAX_CONFIG_BYTES = 1024 * 1024
UNIT_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.@-]{0,120}\.service$")
# The Bedrock server unit is never a restart target, whatever the environment says.
FORBIDDEN_UNITS = frozenset({"skyblock.service"})


class BridgeHealthError(RuntimeError):
    """Raised when a bridge probe cannot make a safe conclusion."""


@dataclass(frozen=True)
class BridgeTarget:
    """Owns the one bridge service and its public Bedrock destination."""

    name: str
    unit: str
    config_path: Path
    public_host: str
    public_port: int
    state_directory: Path


def target_from_environment(environment: Mapping[str, str]) -> BridgeTarget:
    """Builds the single bridge identity; anything missing or unsafe fails closed."""

    unit = environment.get("SKYBLOCK_BRIDGE_UNIT", "")
    config = environment.get("SKYBLOCK_BRIDGE_CONFIG", "")
    destination = environment.get("SKYBLOCK_BRIDGE_TARGET", "")
    state = (environment.get("RUNTIME_DIRECTORY") or environment.get("STATE_DIRECTORY", "")).split(":")[0]
    if not UNIT_PATTERN.match(unit) or unit in FORBIDDEN_UNITS:
        raise BridgeHealthError("unsupported bridge unit")
    if not config.startswith("/") or not config.endswith(".yml"):
        raise BridgeHealthError("unsupported bridge config path")
    host, _, port = destination.rpartition(":")
    if not host or not port.isdigit() or not 0 < int(port) < 65536:
        raise BridgeHealthError("unsupported bridge target")
    if not state.startswith("/"):
        raise BridgeHealthError("state directory unavailable")
    return BridgeTarget(
        name="skyblock",
        unit=unit,
        config_path=Path(config),
        public_host=host,
        public_port=int(port),
        state_directory=Path(state),
    )


Runner = Callable[[tuple[str, ...]], subprocess.CompletedProcess[str]]
Clock = Callable[[], float]


def run_fixed(command: tuple[str, ...]) -> subprocess.CompletedProcess[str]:
    """Runs only command tuples assembled from the validated bridge identity."""

    return subprocess.run(command, capture_output=True, check=False, text=True)


def systemctl_properties(target: BridgeTarget, runner: Runner) -> dict[str, str]:
    """Reads bounded process metadata without exposing unit environment or credentials."""

    completed = runner((
        "systemctl", "show", target.unit,
        "--property=ActiveState,SubState,MainPID,ExecMainStatus,ActiveEnterTimestamp",
        "--timestamp=unix", "--no-pager",
    ))
    if completed.returncode != 0:
        raise BridgeHealthError("bridge service metadata unavailable")

    return {
        key: value
        for line in completed.stdout.splitlines()
        if "=" in line
        for key, value in [line.split("=", 1)]
    }


def active_since_seconds(active_since: str) -> float | None:
    """Converts systemd's unix timestamp form, such as @1792022672, to seconds."""

    if not active_since.startswith("@"):
        return None
    try:
        return float(active_since[1:])
    except ValueError:
        return None


def read_bridge_file(path: Path, limit: int) -> bytes | None:
    """Reads a bridge-owned file as root without following links or blocking on special files."""

    try:
        descriptor = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    except OSError:
        return None
    try:
        with os.fdopen(descriptor, "rb") as handle:
            if not stat.S_ISREG(os.fstat(handle.fileno()).st_mode):
                return None
            contents = handle.read(limit + 1)
    except OSError:
        return None
    return None if len(contents) > limit else contents


def read_config_lines(target: BridgeTarget) -> list[str] | None:
    """Reads the bridge configuration; callers emit no configuration content."""

    contents = read_bridge_file(target.config_path, MAX_CONFIG_BYTES)
    if contents is None:
        return None
    return contents.decode("utf-8", errors="replace").splitlines()


def read_configured_target(target: BridgeTarget) -> tuple[str, int] | None:
    """Reads only the configured relay host and port; no configuration content is emitted.

    Config-version 7 bridges relay joins to session.remote-address and
    session.remote-port; older bridges advertise session.session-info ip and port.
    The newer pair wins when both are present.
    """

    lines = read_config_lines(target)
    if lines is None:
        return None

    stack: list[tuple[int, str]] = []
    values: dict[str, str] = {}
    relay: dict[str, str] = {}
    key_pattern = re.compile(r"^(?P<indent>[ ]*)(?P<key>[A-Za-z][A-Za-z0-9_-]*):(?:[ ]*(?P<value>.*))?$")

    for line in lines:
        if not line or line.lstrip().startswith("#"):
            continue
        match = key_pattern.match(line)
        if match is None:
            continue
        indent = len(match.group("indent"))
        key = match.group("key")
        value = match.group("value")
        while stack and stack[-1][0] >= indent:
            stack.pop()
        if value is None or value == "":
            stack.append((indent, key))
            continue
        parent_keys = tuple(item[1] for item in stack)
        if parent_keys[-2:] == ("session", "session-info") and key in {"ip", "port"}:
            values[key] = value.strip().strip("\"'")
        elif parent_keys == ("session",) and key in {"remote-address", "remote-port"}:
            relay[key.removeprefix("remote-")] = value.strip().strip("\"'")

    if relay:
        values = {"ip": relay.get("address", ""), "port": relay.get("port", "")}
    if set(values) != {"ip", "port"} or not values["ip"] or not values["port"].isdigit():
        return None
    return values["ip"], int(values["port"])


def session_updates_logged(target: BridgeTarget) -> bool:
    """Liveness depends on "Updated session!" lines, which the bridge can be told to suppress."""

    lines = read_config_lines(target)
    if lines is None:
        return False
    pattern = re.compile(r"^suppress-session-update-message:[ ]*(?P<value>\S+)")
    for line in lines:
        match = pattern.match(line)
        if match is not None:
            return match.group("value").strip("\"'").lower() != "true"
    return True


def target_mapping_state(target: BridgeTarget) -> str:
    """Classifies configuration only as approved, mismatch, or unavailable."""

    configured = read_configured_target(target)
    if configured is None:
        return "unavailable"
    if configured == (target.public_host, target.public_port):
        return "approved"
    return "mismatch"


FAILURE_STATES = frozenset({
    "authentication-required",
    "startup-failure",
    "stale-session",
    "protocol-failure",
    "network-failure",
})
HEALTHY_MARKERS = ("authenticated", "session-established", "broadcaster-started")
MAX_BRIDGE_LOG_BYTES = 4 * 1024 * 1024

EVENT_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    (
        "authentication-required",
        re.compile(
            r"\b(auth(?:entication|enticated)?|login)\b.{0,100}"
            r"\b(fail|error|expired|invalid)\b",
            re.IGNORECASE,
        ),
    ),
    # MCXboxBroadcast's main thread died; the JVM keeps running, so systemd never
    # restarts it, and no bridge has ever posted another session update after this.
    (
        "startup-failure",
        re.compile(r'exception in thread "main"|\bsessioncreationexception\b', re.IGNORECASE),
    ),
    ("stale-session", re.compile(r"\bsessionupdateexception\b", re.IGNORECASE)),
    (
        "protocol-failure",
        re.compile(
            r"\b(classcastexception|jsonrpc|codec|error processing signaling frame)\b",
            re.IGNORECASE,
        ),
    ),
    (
        "network-failure",
        re.compile(
            r"\b(timeout|timed out|unknownhost|connectexception|connection refused|dns)\b",
            re.IGNORECASE,
        ),
    ),
    ("authenticated", re.compile(r"\bauthenticated\b", re.IGNORECASE)),
    (
        "session-established",
        re.compile(
            r"\bcreation of xbox live session was successful\b|"
            r"\bsession\b.{0,100}\b(established|ready|connected)\b",
            re.IGNORECASE,
        ),
    ),
    ("broadcaster-started", re.compile(r"\b(broadcaster|nethernet)\b.{0,100}\b(started|ready|listening|connected)\b", re.IGNORECASE)),
    # Liveness: a successful Xbox session update, possible only after a complete startup.
    ("session-updated", re.compile(r"\bupdated session\b", re.IGNORECASE)),
)


def journal_events(target: BridgeTarget, active_since: str, runner: Runner) -> list[tuple[float, str]]:
    """Extracts only fixed safe marker classes from the current service generation."""

    if not active_since:
        return []
    completed = runner((
        "journalctl", "--quiet", "-u", target.unit, "--since", active_since,
        "--grep", JOURNAL_EVENT_FILTER, "--case-sensitive=no",
        "--no-pager", "--output=short-unix",
    ))
    if completed.returncode == 1 and not completed.stdout.strip():
        # journalctl exits 1 when --grep matches nothing, e.g. right after a start;
        # --quiet keeps its "-- No entries --" notice off standard output.
        return []
    if completed.returncode != 0:
        raise BridgeHealthError("bridge journal unavailable")

    events: list[tuple[float, str]] = []
    for line in completed.stdout.splitlines():
        timestamp_text, _, _message = line.partition(" ")
        try:
            timestamp = float(timestamp_text)
        except ValueError:
            continue
        events.extend((timestamp, state) for state in line_states(line))
    return events


def line_states(line: str) -> list[str]:
    """A failure line counts only as that failure; other lines may carry several markers."""

    for state, pattern in EVENT_PATTERNS:
        if state in FAILURE_STATES and pattern.search(line):
            return [state]
    return [state for state, pattern in EVENT_PATTERNS if state not in FAILURE_STATES and pattern.search(line)]


def bridge_log_events(target: BridgeTarget) -> list[tuple[float, str]]:
    """Reads the bridge's own current log when the journal no longer holds its startup.

    MCXboxBroadcast rotates latest.log at every start, so a log that begins with
    the startup banner belongs to the running process. Line order is the clock.
    """

    contents = read_bridge_file(target.config_path.parent / "logs" / "latest.log", MAX_BRIDGE_LOG_BYTES)
    if contents is None:
        return []
    lines = contents.decode("utf-8", errors="replace").splitlines()
    if not lines or "Starting MCXboxBroadcast" not in lines[0]:
        return []
    return [(float(index), state) for index, line in enumerate(lines) for state in line_states(line)]


def classify_events(events: Iterable[tuple[float, str]]) -> tuple[str, dict[str, bool], str | None]:
    """Treats a newer session failure as unhealthy and never treats a PID as proof.

    A successful session update after a failure proves the bridge recovered on its
    own. An update is only possible once this generation authenticated, started its
    broadcaster, and created its session, so it also proves all three startup
    markers after the journal has rotated them away.
    """

    event_list = list(events)
    updated = any(event == "session-updated" for _, event in event_list)
    seen = {name: updated or any(event == name for _, event in event_list) for name in HEALTHY_MARKERS}
    last_healthy = max(
        (timestamp for timestamp, event in event_list if event in HEALTHY_MARKERS or event == "session-updated"),
        default=-1.0,
    )
    failures = [(timestamp, event) for timestamp, event in event_list if event in FAILURE_STATES]
    latest_failure = max(failures, default=None)

    if latest_failure is not None and latest_failure[0] > last_healthy:
        return latest_failure[1], seen, f"{latest_failure[0]:.6f}"
    if all(seen.values()):
        return "healthy", seen, None
    return "unknown", seen, None


def silent_seconds(
    started_at: float | None,
    journal: Iterable[tuple[float, str]],
    updates_logged: bool,
    now: float,
) -> int | None:
    """Seconds since the bridge last proved it is working, or None when unmeasurable.

    The service start counts as proof so a fresh generation gets a full startup grace.
    """

    if started_at is None or not updates_logged:
        return None
    last_alive = max(
        (timestamp for timestamp, event in journal if event == "session-updated"),
        default=started_at,
    )
    return max(0, int(now - max(started_at, last_alive)))


def probe_target(target: BridgeTarget, runner: Runner = run_fixed, clock: Clock = time.time) -> dict[str, object]:
    """Returns a bounded machine result for the bridge and never mutates anything."""

    mapping = target_mapping_state(target)
    properties = systemctl_properties(target, runner)
    active = properties.get("ActiveState") == "active" and properties.get("SubState") == "running"
    if not active:
        return safe_result(target, "process-down", mapping, False, {}, None, None, properties)
    if mapping == "mismatch":
        return safe_result(target, "target-mismatch", mapping, True, {}, None, None, properties)
    if mapping == "unavailable":
        return safe_result(target, "unknown", mapping, True, {}, None, None, properties)

    active_since = properties.get("ActiveEnterTimestamp", "")
    journal = journal_events(target, active_since, runner)
    events = journal
    if not any(event in HEALTHY_MARKERS or event == "session-updated" for _, event in journal):
        events = bridge_log_events(target) or journal
    state, markers, failure_at = classify_events(events)
    silent = silent_seconds(
        active_since_seconds(active_since), journal, session_updates_logged(target), clock(),
    )
    if state == "healthy" and silent is not None and silent >= STALL_SECONDS:
        # Startup proof alone is not health: a bridge that stopped updating is stuck.
        state = "stalled"
    return safe_result(target, state, mapping, True, markers, failure_at, silent, properties)


def safe_result(
    target: BridgeTarget,
    state: str,
    mapping: str,
    service_active: bool,
    markers: dict[str, bool],
    failure_at: str | None,
    silent: int | None,
    properties: dict[str, str],
) -> dict[str, object]:
    """Keeps public target metadata and marker booleans while omitting raw logs and secrets."""

    return {
        "target": target.name,
        "state": state,
        "target_mapping": mapping,
        "service_active": service_active,
        "session_markers": markers,
        "failure_marker_at": failure_at,
        "silent_seconds": silent,
        "service_generation": hashlib.sha256(
            properties.get("ActiveEnterTimestamp", "").encode("utf-8")
        ).hexdigest()[:16],
        "recovery": "not-requested",
        "alert_required": state not in {"healthy"},
    }


def state_path(target: BridgeTarget) -> Path:
    """Stores one private stuck-episode record for the bridge."""

    return target.state_directory / f"{target.name}.json"


def read_episode(target: BridgeTarget) -> dict[str, float] | None:
    """Reads the episode record; malformed or unsafe state fails recovery closed."""

    path = state_path(target)
    if not path.exists():
        return None
    if path.is_symlink() or path.stat().st_mode & 0o077:
        raise BridgeHealthError("unsafe recovery state")
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as error:
        raise BridgeHealthError("invalid recovery state") from error
    if not isinstance(payload, dict):
        raise BridgeHealthError("invalid recovery state")
    count = payload.get("restart_count")
    last_restart_at = payload.get("last_restart_at")
    if (
        not isinstance(count, int) or isinstance(count, bool) or count < 1
        or not isinstance(last_restart_at, (int, float)) or isinstance(last_restart_at, bool)
    ):
        raise BridgeHealthError("invalid recovery state")
    return {"restart_count": count, "last_restart_at": float(last_restart_at)}


def write_episode(target: BridgeTarget, restart_count: int, last_restart_at: float) -> None:
    """Persists the episode before a bridge-only restart can occur."""

    target.state_directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    path = state_path(target)
    temporary = path.with_suffix(".tmp")
    payload = {"restart_count": restart_count, "last_restart_at": last_restart_at}
    descriptor = os.open(
        temporary,
        os.O_WRONLY | os.O_CREAT | os.O_TRUNC | os.O_NOFOLLOW,
        0o600,
    )
    with os.fdopen(descriptor, "w", encoding="utf-8") as handle:
        json.dump(payload, handle, sort_keys=True)
        handle.write("\n")
        handle.flush()
        os.fsync(handle.fileno())
    os.replace(temporary, path)
    os.chmod(path, 0o600)


def clear_episode(target: BridgeTarget) -> None:
    """Clears the episode only after a healthy probe proves it ended."""

    try:
        state_path(target).unlink()
    except FileNotFoundError:
        return


def backoff_seconds(restart_count: int) -> int:
    """Spacing required after the given number of restarts in one episode."""

    return RESTART_BACKOFF_SECONDS[min(restart_count, len(RESTART_BACKOFF_SECONDS)) - 1]


def restart_bridge(target: BridgeTarget, runner: Runner) -> bool:
    """Restarts exactly the bridge unit; the Bedrock server unit is never a command target."""

    return runner(("systemctl", "restart", target.unit)).returncode == 0


def recover_target(target: BridgeTarget, runner: Runner = run_fixed, clock: Clock = time.time) -> dict[str, object]:
    """Restarts a stuck bridge with growing spacing; never loops, never touches the server.

    Stuck means a dead main thread, or not healthy with no successful session update
    for STALL_SECONDS. A bridge that is failing but still updating is left to
    recover on its own.
    """

    result = probe_target(target, runner, clock)
    now = clock()
    episode = read_episode(target)
    state = result["state"]
    silent = result["silent_seconds"]
    alive = silent is not None and silent < STALL_SECONDS and state != "startup-failure"

    if episode is not None and (state == "healthy" or alive) and (
        now - episode["last_restart_at"] >= EPISODE_SETTLE_SECONDS
    ):
        clear_episode(target)
        episode = None
    if state == "healthy":
        result["recovery"] = "not-needed"
        result["alert_required"] = False
        return result
    if state in NEVER_RESTART_STATES:
        result["recovery"] = "not-eligible"
        return result
    if state != "startup-failure":
        if silent is None:
            result["recovery"] = "not-eligible"
            return result
        if silent < STALL_SECONDS:
            result["recovery"] = "observing"
            return result
    if episode is not None and now - episode["last_restart_at"] < backoff_seconds(episode["restart_count"]):
        result["recovery"] = "backoff"
        return result

    restart_count = 1 if episode is None else episode["restart_count"] + 1
    write_episode(target, restart_count, now)
    if not restart_bridge(target, runner):
        result["recovery"] = "failed-alert-required"
        return result
    # The next timer run judges the new generation after its full startup grace.
    result["recovery"] = "restarted"
    return result


def print_result(result: dict[str, object]) -> None:
    """Emits bounded machine-readable metadata only."""

    print(json.dumps(result, sort_keys=True, separators=(",", ":")))


def parse_arguments(arguments: list[str]) -> argparse.Namespace:
    """Accepts only the fixed probe/recover verbs."""

    parser = argparse.ArgumentParser(description="Skyblock MCXboxBroadcast bridge health helper")
    parser.add_argument("action", choices=("probe", "recover"))
    return parser.parse_args(arguments)


def main(
    arguments: list[str] | None = None,
    runner: Runner = run_fixed,
    clock: Clock = time.time,
    environment: Mapping[str, str] | None = None,
) -> int:
    """Runs the requested check without accepting commands, paths, or credentials as arguments."""

    options = parse_arguments(sys.argv[1:] if arguments is None else arguments)
    try:
        target = target_from_environment(os.environ if environment is None else environment)
        if options.action == "probe":
            result = probe_target(target, runner, clock)
        else:
            result = recover_target(target, runner, clock)
    except (BridgeHealthError, OSError):
        result = {
            "target": "skyblock",
            "state": "unknown",
            "target_mapping": "unavailable",
            "service_active": False,
            "session_markers": {},
            "failure_marker_at": None,
            "silent_seconds": None,
            "service_generation": None,
            "recovery": "failed-alert-required",
            "alert_required": True,
        }
    print_result(result)
    return 1 if result["state"] != "healthy" or result["recovery"] == "failed-alert-required" else 0


if __name__ == "__main__":
    raise SystemExit(main())

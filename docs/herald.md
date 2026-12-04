# Skyblock Herald (optional)

[← Docs index](README.md) · [Project README](../README.md)

The Skyblock Herald posts Skyblock activity to a Discord channel:

- 🟢 joins and 🔴 leaves (with play time),
- 💀 deaths, and ☠️ the end of Hardcore runs,
- 🏆 milestones,
- ⛏️ ore generators reaching the top tier,
- ☠️ players going Hardcore, and new Hardcore runs.

It is **not part of the add-on** and the game does not need it. The add-on only
writes [report lines](server-operations.md#report-lines) to the server log. The
herald is a separate program that reads that log and posts to Discord. It never
touches the world or the server console.

A player who drops and rejoins within two minutes is not announced at all, so a
shaky connection does not flood the channel.

## Requirements

- Linux with systemd: the server runs as a systemd service, and the herald reads
  its journal (`journalctl`).
- Python 3.9 or newer. There are no other dependencies.
- A Discord bot that can post in your channel, and the channel ID (in Discord,
  turn on Developer Mode, right-click the channel, and choose **Copy Channel ID**).

## Settings

| Variable | Meaning | Default |
|---|---|---|
| `DISCORD_BOT_TOKEN` | The bot's token | required |
| `SKYBLOCK_HERALD_CHANNEL_ID` | Channel for announcements | required |
| `SKYBLOCK_HERALD_UNIT` | The server's systemd unit | `skyblock.service` |
| `SKYBLOCK_HERALD_GRACE_SECONDS` | Quiet-reconnect window | `120` |
| `SKYBLOCK_HERALD_DRY_RUN` | `1` prints announcements instead of posting | `0` |

Keep the token in a root-only file (mode `0600`). Never commit it.

## Example service

Copy `infrastructure/server/herald/skyblock_herald.py` to the server, put the
settings in an environment file, and run it as a service. For example:

```ini
[Unit]
Description=Skyblock Herald (Discord announcements)
After=network-online.target skyblock.service
Wants=network-online.target

[Service]
Type=simple
EnvironmentFile=/path/to/skyblock-herald.env
ExecStart=/usr/bin/python3 -B /path/to/skyblock_herald.py
Restart=always
RestartSec=10
DynamicUser=yes
SupplementaryGroups=systemd-journal
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
```

Start with `SKYBLOCK_HERALD_DRY_RUN=1`, watch the service's own log while someone
joins, then set it to `0` and restart.

## Tests

```bash
python3 -m unittest discover -s infrastructure/server/herald -p 'test_*.py'
```

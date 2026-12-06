# Skyblock Herald (optional)

[← Docs index](README.md) · [Project README](../README.md)

The Skyblock Herald posts Skyblock activity to a Discord channel:

- 🟢 joins and 🔴 leaves (with play time),
- 💀 deaths, with what killed the player ("was slain by a Zombie", "was shot by a
  Skeleton"), and ☠️ the end of Hardcore runs,
- 🏆 milestones,
- 🥇 Gold achievements (Bronze and Silver stay in the game),
- ⛏️ ore generators reaching the top tier,
- ☠️ players going Hardcore, and new Hardcore runs.

It is **not part of the add-on** and the game does not need it. The add-on only
writes [report lines](server-operations.md#report-lines) to the server log. The
herald is a separate program that reads that log and posts to Discord. It never
touches the world or the server console.

A player who drops and rejoins within two minutes is not announced at all, so a
shaky connection does not flood the channel.

## Live status for a website (optional)

The herald can also keep a small file that says who is on the server right now,
for a website to show. It is rewritten whenever someone joins or leaves, and at
least every 30 seconds:

```json
{"schema_version":"skyblock-live-v1","generated_at":"2026-12-05T18:00:00Z",
 "server_online":true,"observer_complete":true,
 "players":[{"name":"Pat","online_since":"2026-12-05T17:42:10Z"}]}
```

- Times are UTC. A file whose `generated_at` is a few minutes old means the
  herald stopped; treat the status as unknown.
- `observer_complete` is `true` only once the herald has read the whole current
  server run and the server is up. Until then `players` is empty and must not be
  read as "nobody is online".
- Leaves show at once here; the two-minute quiet window only applies to Discord.

When the herald starts while the server is already running, it re-reads the
server's log from the start of that run, so it knows who is already online.
Anything it re-reads is never announced again.

## Requirements

- Linux with systemd: the server runs as a systemd service, and the herald reads
  its journal (`journalctl`).
- Python 3.9 or newer. There are no other dependencies.
- Either a channel webhook (in Discord: the channel's settings → **Integrations** →
  **Webhooks** → **New Webhook**, then **Copy Webhook URL**), which posts under a name
  of your choice, or a Discord bot that can post in your channel and the channel ID
  (turn on Developer Mode, right-click the channel, and choose **Copy Channel ID**).

## Settings

| Variable | Meaning | Default |
|---|---|---|
| `SKYBLOCK_HERALD_WEBHOOK_URL` | A channel webhook to post through; when set, the bot token and channel are not used | none |
| `SKYBLOCK_HERALD_NAME` | The name webhook posts appear under | `Herald` |
| `DISCORD_BOT_TOKEN` | The bot's token | required without a webhook |
| `SKYBLOCK_HERALD_CHANNEL_ID` | Channel for announcements | required without a webhook |
| `SKYBLOCK_HERALD_UNIT` | The server's systemd unit | `skyblock.service` |
| `SKYBLOCK_HERALD_GRACE_SECONDS` | Quiet-reconnect window | `120` |
| `SKYBLOCK_HERALD_DRY_RUN` | `1` prints announcements instead of posting | `0` |
| `SKYBLOCK_HERALD_LIVE_FILE` | Where to write the live-status file | `$STATE_DIRECTORY/live.json` when the service sets `StateDirectory=`, else no file |

Keep the token and the webhook URL in a root-only file (mode `0600`). Never commit
them: anyone with the webhook URL can post in the channel.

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
# A fixed system user (create it once with useradd --system), so the live file's
# folder is readable by a local website. DynamicUser= would hide it under
# /var/lib/private.
User=skyblock-herald
Group=skyblock-herald
SupplementaryGroups=systemd-journal
StateDirectory=skyblock-herald
StateDirectoryMode=0755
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

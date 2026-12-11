# Installing

[← Docs index](README.md) · [Project README](../README.md)

Gumdum Skyblock needs Minecraft Bedrock **1.26.60 or newer** (tested on 1.26.66.1).
It uses only stable script APIs, so no experimental toggles are needed.

Gumdum Skyblock is a set of add-ons. Every feature is its own add-on, and they all
share the one Realm Book:

| Add-on | What it adds |
|---|---|
| `gumdum_skyblock_main` | The game mode: your own islands, Survival and Hardcore, the Realm Book, milestones. Required by the others. |
| `gumdum_skyblock_achievements` | 106 achievements with XP rewards and the Achievements page (uses facts from main, protection, challenges, generators, and expeditions) |
| `gumdum_skyblock_challenges` | Challenges, daily rewards, and the starter kit |
| `gumdum_skyblock_generators` | Ore generators with five upgrade tiers |
| `gumdum_skyblock_protection` | Island protection, your team, invites, and roles |
| `gumdum_skyblock_teams` | Visiting: warps, open or closed islands, kick and ban, team chat (uses protection's teams) |
| `gumdum_skyblock_expeditions` | Expedition Island and private structure instances, opened by challenges (uses challenges and protection's teams) |
| `gumdum_skyblock_economy` | The Trading Hall: coins, the Exchange counter, plots, and chest shops |
| `gumdum_skyblock_lumberjack` | One axe chop fells a whole tree (crouch for one log); the axe wears per log |
| `gumdum_skyblock_waypoints` | Private waypoints with an on-screen tracker |
| `gumdum_skyblock_hardcore_hearts` | Hardcore hearts for Hardcore players |
| `gumdum_skyblock_visuals` | Skyblock's own Vibrant Visuals look (resource pack only) |

The downloads below carry the whole set. To leave a feature out, remove its packs
from the world (see the manual steps).

| Section | Pick this if | Needs |
|---|---|---|
| [Quick Install](#quick-install) | You want to start playing now, alone or on a new server | Nothing but the download |
| [Full Install](#full-install) | You have a server already, or you are upgrading | Python 3.9 or newer |
| [Developers](#developers) | You want to build or change the add-on | Git, Node.js 22, Python 3.9 or newer |

## Downloads

| File | What it is |
|---|---|
| `gumdum_skyblock-<version>.mcworld` | A ready void world with every add-on inside: **Quick Install** |
| `gumdum_skyblock-<version>-server-kit.zip` | The installer, the void-world tool, and every pack: **Full Install** |
| `gumdum_skyblock-<version>.mcaddon` | Just the packs, for manual installs |
| `gumdum_skyblock-<version>-SHA256SUMS.txt` | Checksums of the three files above |

Get them from the [Releases](https://github.com/gumdum/skyblock/releases) page. The
current version is **0.1.13**:
[`.mcworld`](https://github.com/gumdum/skyblock/releases/download/v0.1.13/gumdum_skyblock-0.1.13.mcworld) ·
[server kit](https://github.com/gumdum/skyblock/releases/download/v0.1.13/gumdum_skyblock-0.1.13-server-kit.zip) ·
[`.mcaddon`](https://github.com/gumdum/skyblock/releases/download/v0.1.13/gumdum_skyblock-0.1.13.mcaddon) ·
[checksums](https://github.com/gumdum/skyblock/releases/download/v0.1.13/gumdum_skyblock-0.1.13-SHA256SUMS.txt).
You can also build them yourself (see [Developers](#developers)).

---

## Quick Install

### Single player

1. Download `gumdum_skyblock-<version>.mcworld`.
2. Open it. Minecraft imports a world called **Gumdum Skyblock**, packs included.
3. Play it from your worlds list.

### Bedrock Dedicated Server

1. Download `gumdum_skyblock-<version>.mcworld`. It is a ZIP file: unzip it into
   your server's `worlds` folder as `worlds/Gumdum Skyblock/`.
2. In `server.properties`, set:

   ```properties
   level-name=Gumdum Skyblock
   texturepack-required=true
   ```

3. Start the server and join.

The packs live inside the world folder, and the server loads them from there. On
its first start the add-on builds the lobby pad, sets the world spawn, and sets the
`spawnradius` game rule to 0 so new players always land on the pad.

> Hosting panels: if your host lets you upload a world (`.mcworld` or a ZIP), upload
> this file, select it as the server's world, and turn on **Require resource packs**
> (`texturepack-required`).

---

## Full Install

Use this to add Skyblock to an existing server, or to upgrade.

1. **Start your Bedrock Dedicated Server once** so it creates its world, then stop it.
2. **Unzip the server kit** anywhere and run its installer, pointing at your server folder:

   ```bash
   python3 install.py /path/to/bedrock-server
   ```

   On Windows: `py install.py C:\path\to\bedrock-server`.
3. **Start the server** and join.

The installer:

- backs up the world folder and `server.properties` to `backups/skyblock-install-<time>/`;
- turns the world into an empty void world if it is not one yet. It asks first, and
  the old terrain is moved into the backup, never deleted;
- installs the packs, moving any older Skyblock packs into the backup;
- binds the packs to the world, keeping any other packs already bound;
- sets `texturepack-required=true`.

Options: `--dry-run` shows what it would do and changes nothing; `--world NAME`
picks a world other than `level-name`; `--yes` agrees to the void conversion
without a prompt.

**Upgrading:** stop the server, run the newer kit's `install.py` the same way, and
start the server. Player progress, islands, and settings live in the world,
so upgrades keep them.

### Running more than one server

Each server process needs its own ports. Set `server-port`, `server-portv6`, and
(with `transport=nethernet`) `server-udp-ports` to free ports, and open them in your
firewall.

### Seeing the add-on's log lines

To see lines like `Gumdum Skyblock 0.1.13 ready.` in the server console, set
`content-log-console-output-enabled=true` in `server.properties`. The game works
without it.

### Sleeping

The main add-on sets `playerssleepingpercentage` to 100 at every start, so each
player sleeps for themselves (see [Sleeping](playing.md#sleeping)). Changing the rule
from the console lasts only until the next start. The main resource pack replaces the
vanilla `chat.type.sleeping` and `multiplayer.playersSleeping` lines (`texts/`, English
only) so they no longer ask everyone to sleep at once. The bed screen's caption is the
game's live `#wake_up_label_panel` text, not a text line, so `ui/in_bed_screen.json`
points it at the pack's own `gumdum.bed.sleeping` line (main 0.1.21).
Since the Deep Freeze drop (1.26.70) the bed screen is the game's new screen, which reads
its "Night will be skipped when N more players sleep" caption from the
`hbui.Bedtime.messageWaitingForOthers*` lines; the pack replaces those too (main 0.1.30).

### Manual install (no Python)

<details>
<summary>Show the manual steps</summary>

1. Make the world void: with the server stopped, run
   `python3 void_world.py "worlds/<level-name>/level.dat"` from the server kit, then
   move the world's `db` folder somewhere safe. Or skip this by using the
   [Quick Install](#quick-install) world.
2. Unzip the `.mcaddon`. Copy every `*_bp-<version>` folder into `behavior_packs/`
   and every `*_rp-<version>` folder into `resource_packs/`. Leave out the folders of
   any feature you do not want, but always keep `gumdum_skyblock_main`. Some
   add-ons have only one kind: `gumdum_skyblock_visuals` is only a resource pack,
   and several others are only behavior packs.
3. In `worlds/<level-name>/`, create `world_behavior_packs.json` with one entry per
   behavior pack, `gumdum_skyblock_main` first:

   ```json
   [{ "pack_id": "12e12705-ef9d-422c-be89-ed1a4e2fc0f0", "version": [0, 1, 4] }]
   ```

   and `world_resource_packs.json` with one entry per resource pack:

   ```json
   [{ "pack_id": "54f5becb-a85b-418d-b4af-8cd8cfdc5a54", "version": [0, 1, 4] }]
   ```

   taking each `pack_id` and `version` from the pack's `manifest.json` header.
4. Set `texturepack-required=true` in `server.properties` and start the server.
   With it on, every player gets the resource packs, but Minecraft ignores their
   own Global Resources packs on your server. With `false`, players choose: those
   who accept get everything and can keep their own packs; those who decline get
   normal hearts and a Realm Book without its picture. Gumdum's server uses
   `false`.

</details>

### Realms

Realms are not supported: a Realm's world cannot be made void.

---

## Developers

```bash
git clone https://github.com/gumdum/skyblock.git
cd skyblock
bash infrastructure/validation/doctor.sh            # syntax, all tests, pack check
python3 infrastructure/packaging/build_pack.py      # every download, in infrastructure/packaging/out/
```

To try a change, run the build and use the `.mcworld` from `out/` with the
[Quick Install](#quick-install) steps, or point the [Full Install](#full-install)
installer at a test server: `python3 infrastructure/packaging/install_server.py /path/to/test-server`
finds the packs in `out/`.

How the code is organised, how add-ons are added, and what the tests cover are in
[Architecture](architecture.md).

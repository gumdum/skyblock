# Skyblock

Skyblock is a Minecraft Bedrock Edition game mode where every player starts on a
small island floating in an endless void. With only a few blocks, a tree, and
whatever you can make from them, you grow your island into something worth
visiting. Every player gets their own island, and all islands share one world.

- Website: [gumdum.com](https://gumdum.com)
- Discord: [discord.gumdum.com](https://discord.gumdum.com)

## Setup

Skyblock runs on a Minecraft Bedrock Dedicated Server. Right now the repository
contains the tool that turns a new server world into an empty void world. Island
generation and the other gameplay features below are still being built, so for
now a world set up this way is just empty sky.

### What you need

- [Bedrock Dedicated Server](https://www.minecraft.net/en-us/download/server/bedrock) for Windows or Linux
- [Python](https://www.python.org/downloads/) 3.9 or newer
- [Git](https://git-scm.com/downloads), or download this repository as a ZIP from GitHub

### 1. Download this repository

```bash
git clone https://github.com/gumdum/skyblock.git
```

### 2. Create the world

1. Unzip Bedrock Dedicated Server into its own folder.
2. Start the server once so it creates a world:
   - Windows: double-click `bedrock_server.exe`
   - Linux: run `LD_LIBRARY_PATH=. ./bedrock_server` from the server folder
3. When the console shows `Server started.`, type `stop` and press Enter.

The world is saved in `worlds/<level-name>/`, where `<level-name>` is the
`level-name` value in `server.properties`. The default is `Bedrock level`.

### 3. Turn it into a void world

Run these steps only while the server is stopped. Make a copy of the world
folder first so you can undo the change.

Preview the change without writing anything:

```bash
python3 skyblock/infrastructure/world/level-dat/void_world.py "path/to/server/worlds/Bedrock level/level.dat" --dry-run
```

If the preview looks right, run it again without `--dry-run` to save it:

```bash
python3 skyblock/infrastructure/world/level-dat/void_world.py "path/to/server/worlds/Bedrock level/level.dat"
```

The tool sets the world to generate only air and moves the spawn point to
`0 64 0`. Choose a different spawn point with `--spawn X Y Z`. On Windows, use
`py` in place of `python3` if `python3` is not found.

The land generated during the first start stays in the world. To make the
whole world empty, delete the world's `db` folder before you start the server
again. Only do this for a brand-new world: the `db` folder holds every built
block and all player data.

### 4. Start the server

Start the server the same way as in step 2, then join it from Minecraft
(Bedrock Edition) at your server's address. The default port is `19132`.
Until islands are added, you will spawn in empty sky and fall. To look around
safely, set `gamemode=creative` in `server.properties` before starting the
server so you can fly.

### Running the tests

```bash
python3 skyblock/infrastructure/world/level-dat/test_void_world.py
```

## Planned features

Skyblock is in early development. These are the features we plan to build:

### Your island

- **Personal island**: every player receives their own starter island in a shared void world.
- **Island home**: set where you spawn and return to it with a single command.
- **Island protection**: only you and the people you trust can build, break, or open containers on your island.
- **Island settings**: control what visitors can do, such as opening doors, using buttons, or picking up items.
- **Island reset**: start over with a fresh island when you want a clean slate.
- **Biome selection**: change your island's biome to unlock different mobs, plants, and looks.

### Playing together

- **Island teams**: invite friends to share your island, with owner, co-owner, and member roles.
- **Visiting**: open your island to visitors or keep it private, and kick or ban unwanted guests.
- **Island warps**: publish a warp so other players can find and tour your island.
- **Chat channels**: talk privately with your island team.

### Growth and progression

- **Cobblestone generator upgrades**: upgrade your generator to produce ores such as coal, iron, gold, diamond, and emerald.
- **Island upgrades**: buy larger island borders, more team slots, faster crop growth, and better mob spawning.
- **Island level**: earn points for valuable blocks placed on your island and climb the island leaderboard.
- **Challenges and quests**: complete tasks for rewards and to unlock new content.
- **Starter kits and daily rewards**: get a boost when you begin and something extra each day you play.

### Economy and trading

- **Island coins**: an in-game currency earned by playing.
- **Shop**: buy blocks and items you cannot easily make, and sell your farm and mob drops.
- **Player trading and auction house**: trade safely with other players or list items for sale.
- **Leaderboards**: compete for the top island level and richest player.

## Status

The project is under active development, and no public server is open yet.
Watch the Discord for announcements.

## License

This project is released under the [MIT License](LICENSE).

Minecraft is a trademark of Mojang Synergies AB. This project is not affiliated
with, endorsed by, or associated with Mojang or Microsoft.

# Island downloads

[← Docs index](README.md) · [Project README](../README.md)

A player can take their islands home as a `.mcworld` and play them on their own. This guide
covers the part that exists today: the **world builder**, which an operator runs on a copy of the
world. The Realm Book button, the daily snapshots, and the gumdum.com download page come next.

## What a download holds

The rules live in `domain/island-export/export-plan.js`. A download holds whole chunks of:

- **The player's square:** the team owner's whole 1024-block square, where it is, with its
  islands, builds, chests, and mobs.
- **Their Nether:** the 128-block patch under the square (a portal maps the overworld to the
  Nether at 1/8 scale, so the square's portals lead there), plus everything explored that joins
  onto it, up to 32 chunks beyond. It stops at another square's patch that has a Nether portal
  of its own.
- **Their expedition copies:** the team owner's finished copies from their current life, one per
  expedition. Each moves, unchanged, into rows just north of the square, because the download has
  no gates and the copies would otherwise be 200,000 blocks away.
- **The player's own record:** inventory, armour, and ender chest, where they stood. If they stood
  outside every copied area (the lobby, say), they start on the home island.

Never copied: other players, the add-ons' saved data (ranks, challenges, coins), the End,
villages and points of interest (villagers find their beds and workstations again), maps,
ticking areas, and portal links.

The new world:

- is void like the server's, with a **seed of its own**, never the server's, so the rest of the
  Nether and the End generate fresh, dragon included;
- plays as **Survival or Hardcore**, whichever the player picks, whatever mode they play on the
  server;
- has no add-ons and no experiments. The Realm Book and Treasure Map are add-on items, so they
  are not in it.

## Building one by hand

Work on a copy of the world, never on the world the server has open. A backup from
`/opt/skyblock/backups/<stamp>/world-and-bindings.tar` unpacks to `worlds/Skyblock/`.

1. Read the player's saved records from the copy:

   ```bash
   cd infrastructure/world/island-export
   python3 island_export.py facts WORLD "skyblock:arch:<slot>"
   python3 island_export.py facts WORLD "gsb_expeditions:instance:"
   python3 island_export.py facts WORLD "gsb_expeditions:explorer:<player id>"
   python3 island_export.py nether WORLD
   ```

   The explorer record gives the owner's `life`. `domain/island-export/export-plan.js` `runAt`
   picks which run a dated copy holds, if a player has had more than one.

2. Make the plan with the game's own rules. Put the archipelago record, the instance records, the
   owner id, the life, the mode, and the Nether facts in one JSON object, then run:

   ```bash
   node make-plan.mjs < input.json > plan.json
   ```

3. Build the world:

   ```bash
   python3 island_export.py build WORLD plan.json "Pat-Skyblock.mcworld" --name "Pat's Skyblock" --player-id=<player id>
   ```

   It prints what it copied: chunks, records, mobs, where the player starts, the mode, and the new
   seed. Use `--player-id=` with the equals sign, because player ids are negative numbers.

Building takes a second or two and needs only Python 3.9+ and Node.

## How it works

`bedrock_db.py` reads Bedrock's world database (Mojang's LevelDB: tables compressed with zlib or
raw deflate, plus the write-ahead log) with the standard library alone. It follows the MANIFEST,
so a table left over from compaction never brings back something deleted. It writes the new
world's database as a MANIFEST and one log, which Bedrock turns into tables the first time it
opens the world, the same recovery it runs after any crash.

Moves are by whole chunks, so a chunk's blocks are never touched. Only the positions written
inside a moved chunk change: block entities (`x`, `z`, and a double chest's `pairx` and `pairz`),
block ticks, and each mob's `Pos`. Absolute spawn volumes (`0x39`, `0x77`) are left out of moved
chunks rather than half-moved.

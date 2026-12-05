# Server operations

[← Docs index](README.md) · [Project README](../README.md)

## How islands are built

- Each player run gets a **slot** on a square spiral around the lobby, 1,024 blocks
  apart. Slot 0 is the lobby. Slots are never reused.
- A background worker builds one island at a time: home islands first (someone is
  waiting in the lobby), then each player's islands outward from home.
- Before writing, the worker loads the island's area with a temporary ticking area
  named `skyblock_build`. It writes only once every chunk is loaded, and pauses if
  a chunk unloads. It never writes into an unloaded chunk.
- Progress is saved as it goes. After a restart, building resumes where it
  stopped, and animals are never spawned twice.
- A player's whole set of islands takes about a minute on a quiet server.

## How retired islands are cleared

- A set of islands is **retired** when its owner dies in Hardcore or chooses
  **Start Over**. Retired islands are locked for everyone, owner included.
- Seven days (real time) after it was retired, a background worker clears the
  slot: a rectangle around all its islands with a 2-chunk margin, plus every chunk
  where a player placed a block or stood on the ground, with a 1-chunk ring.
  Everything is clamped to the slot's own 1,024-block square, so neighbours and the
  lobby are never touched.
- Each chunk is filled with air from the bottom of the world to the top, and
  creatures and dropped items in it are removed. One chunk is cleared every 4 ticks,
  and only while no island is being built.
- Before clearing, the worker loads an 8 by 8 chunk tile with the ticking area
  `skyblock_purge`, and it never writes into an unloaded chunk. It waits while any
  player is inside the slot's square. Progress is saved, so a restart resumes.
- Sets retired before 0.1.7 had no retirement time; their seven days start the
  first time 0.1.7 runs. A cleared slot is never reused.

## How expeditions are built and cleared

- Each expedition gets a **square** of its own: 144 by 144 blocks (9 by 9 chunks),
  in a row along z = -200,000, 512 blocks apart, far from every island slot. Up to 16
  are in use at once.
- One background builder does one job at a time, in this order: Expedition Island,
  then expeditions being built, then expeditions being cleared.
- A job works one tile at a time. It loads the tile with the ticking area
  `skyblock_expedition` and writes only once every chunk is loaded, never into an
  unloaded chunk.
- Bedrock removes a ticking area at the end of the tick, so the builder lets go of
  one tile's area and asks for the next a tick later. A tile that has not loaded
  after 5 seconds is asked for again (now and then Bedrock leaves a fresh area's
  chunks unloaded until it is added again); one that stays unloaded for 30 seconds,
  three times over, fails the job.
- Clearing removes creatures and items, then fills each 48-block tile with air. It
  covers the square plus anything a Bedrock structure placed past its edge. A clearing
  that fails is queued again by the next upkeep, and one cut short by a restart is
  queued again at start.
- Expedition Island is rebuilt only when its layout or the set of open gates changes.
- On a quiet server, builds take 2 to 9 seconds and clearings 3 to 22 seconds.

## World settings

Gumdum's server sets `playerssleepingpercentage` to 1 (one sleeping player skips the
night), from the console on 2026-12-04. The world keeps it; the add-ons do not set it.

## Ticking areas

The add-ons use up to four of the world's ticking areas (the default limit is 10):

| Name | Purpose |
|---|---|
| `skyblock_spawn` | Keeps the lobby loaded; permanent |
| `skyblock_purge` | The tile of a retired slot currently being cleared; removed when done and at every start |
| `skyblock_build` | The island currently being built; removed when done and at every start |
| `skyblock_expedition` | The tile of Expedition Island or an expedition currently being built or cleared (expeditions add-on); removed when done |

## Console tools

Run these from the server console (not in chat; anything other than the console
is ignored):

| Command | What it does |
|---|---|
| `scriptevent skyblock:status` | Logs how many island sets exist, how many are still building, how many retired sets wait to be cleared, and the current build and clearing jobs |
| `scriptevent skyblock:islands <slot>` | Logs every island in a slot with its status, spawn point, and bounds |
| `scriptevent skyblock:pause` | Pauses island building and clearing (progress is saved) |
| `scriptevent skyblock:resume` | Resumes island building and clearing |
| `scriptevent skyblock:debug-build` | Builds a test set of islands in the next free slot, owned by "Build Test"; never announced |
| `scriptevent skyblock:debug-retire <slot>` | Retires a test set of islands (only test slots) |
| `scriptevent skyblock:debug-purge <slot>` | Ends the seven days of a retired test set so it is cleared next (only test slots) |
| `scriptevent skyblock_expeditions:test <id>` | Builds a test expedition owned by "Operator" (ids: `ruined_portal`, `dungeon`, `amethyst_geode`, `camp`, `trail_ruins`, `trial_chamber`, `stronghold`); the log says when it is ready |
| `scriptevent skyblock_expeditions:end` | Clears the Operator's test expedition |

To look at an island from the console without a player nearby, load it first:

```text
tickingarea add <minX> 0 <minZ> <maxX> 0 <maxZ> inspect
testforblock <x> <y> <z> <block>
tickingarea remove inspect
```

## Report lines

The add-on writes one line to the server log for each notable event:

```text
[Scripting] GUMDUM_SKYBLOCK_REPORT v=1 {"event":"death","name":"Pat","cause":"void","mode":"hardcore","islandDay":9,"hardcoreDays":8,"outcome":"retire_and_restart"}
```

| `event` | Fields |
|---|---|
| `run_start` | `name`, `mode`, `run` |
| `mode` | `name`, `mode` (always `hardcore`), `islandDay` |
| `death` | `name`, `cause`, `mode`, `islandDay`, `hardcoreDays`, `outcome` (`respawn_home` or `retire_and_restart`) |
| `start_over` | `name`, `mode`, `islandDay` |
| `milestone` | `name`, `mode`, `id`, `title` |

The add-on never contacts the network. Anything that wants these events, such as
the [Skyblock Herald](herald.md), reads them from the log.

## Saved data

Everything is stored in the world's dynamic properties: one record per player
(`skyblock:player:<id>`), one per player's island set (`skyblock:arch:<slot>`), the
chunks players changed in each slot (`skyblock:touched:<slot>`), and the slot counter
(`skyblock:next_slot`). The companion add-ons keep their own records under their own
prefixes; Expeditions, for example, keeps each expedition (`gsb_expeditions:instance:<n>`),
each player's way back (`gsb_expeditions:trip:<id>`), and the island's last built layout
(`gsb_expeditions:island`). Back up the world folder and you have backed up everything.

## Backups

Stop the server (or use `save hold` / `save query` / `save resume`) and copy the
world folder. Keep a copy before every upgrade.

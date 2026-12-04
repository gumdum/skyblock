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

## Ticking areas

The add-on uses two of the world's ticking areas (the default limit is 10):

| Name | Purpose |
|---|---|
| `skyblock_spawn` | Keeps the lobby loaded; permanent |
| `skyblock_build` | The island currently being built; removed when done and at every start |

## Console tools

Run these from the server console (not in chat; anything other than the console
is ignored):

| Command | What it does |
|---|---|
| `scriptevent skyblock:status` | Logs how many island sets exist, how many are still building, and the current job |
| `scriptevent skyblock:islands <slot>` | Logs every island in a slot with its status, spawn point, and bounds |
| `scriptevent skyblock:pause` | Pauses island building (progress is saved) |
| `scriptevent skyblock:resume` | Resumes island building |
| `scriptevent skyblock:debug-build` | Builds a test set of islands in the next free slot, owned by "Build Test"; never announced |
| `scriptevent skyblock:debug-retire <slot>` | Retires a test set of islands (only test slots) |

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
| `milestone` | `name`, `mode`, `id`, `title` |

The add-on never contacts the network. Anything that wants these events, such as
the [Skyblock Herald](herald.md), reads them from the log.

## Saved data

Everything is stored in the world's dynamic properties: one record per player
(`skyblock:player:<id>`), one per player's island set (`skyblock:arch:<slot>`), and the
slot counter (`skyblock:next_slot`). Back up the world folder and you have
backed up everything.

## Backups

Stop the server (or use `save hold` / `save query` / `save resume`) and copy the
world folder. Keep a copy before every upgrade.

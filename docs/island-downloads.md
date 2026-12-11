# Island downloads

[← Docs index](README.md) · [Project README](../README.md)

A player can take their islands home as a `.mcworld` and play them on their own. This guide
covers the **Download My Islands** page in the Realm Book, which gives a player a code; the
**daily snapshot job** the downloads are built from; the **exporter**, which builds each code's
file and tells gumdum.com which codes are good; and the **world builder** underneath it, which an
operator can also run by hand. The gumdum.com page where a code is entered is built in the website
repository (gumdum/gumdum). Downloads open once both sides pass a test on the server and Gumdum
switches them on.

## Download My Islands (the Realm Book page)

The `gumdum_skyblock_downloads` add-on adds a **Download My Islands** page to the Realm Book. Its
rules live in `domain/island-export/download-request.js`.

- **Whose islands:** the player's own, or a team's where they are a **co-owner**. A plain team
  member can download only their own islands, not the owner's.
- **Survival or Hardcore:** both are offered whatever the player plays; the choice starts on the
  mode they play.
- **Which copy:** the newest night's copy or one of the six before it (copies are taken at
  09:00 UTC, 3 AM Central, and offered from 15 minutes later).
- **The code:** eight letters and digits, such as `K7QF-M2XP`, without the look-alikes 0, O, 1,
  and I. It is shown on the page and sent in chat, and it lasts **24 hours**. A new code replaces
  the last one, a code can be withdrawn, and a player can make **3 codes a day**.

The add-on never talks to the network. Each code goes to the server log as a report line, which
the exporter reads. Since add-on 0.1.1 the line carries only the code's SHA-256 (`codeSha256`, of
the code upper-cased without its dash, as the website's contract defines it), never the code
itself, so nobody who can read the server log can use a code:

```text
GUMDUM_SKYBLOCK_REPORT v=1 {"event":"island_download","codeSha256":"7582970af838ce39cbed99213975fda3c3f1b719b6375a3b6b13a3003ace7d50","requesterId":"...","requesterName":"Pat","ownerId":"...","ownerName":"Pat","mode":"hardcore","day":"2026-12-09","createdAt":1796950000000,"expiresAt":1797036400000}
GUMDUM_SKYBLOCK_REPORT v=1 {"event":"island_download_cancel","codeSha256":"7582970af838ce39cbed99213975fda3c3f1b719b6375a3b6b13a3003ace7d50","requesterId":"...","at":1796953600000}
```

`day` is the UTC date of the snapshot to build from (its folder name starts with it). A code is
good until `expiresAt`, unless a later cancel line names it. The Herald never posts either line.
The add-on is left out of the whole-set public downloads (`"suite": false`), because it needs this
server's snapshots and exporter.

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

## Daily snapshots

Players will pick the day their download comes from, back to a week ago.
`skyblock_snapshot.py` takes one snapshot a day while the server keeps running:

1. It tells the server to hold saving (`save hold`), then asks (`save query`) until the server
   says the world's files are ready to copy.
2. It copies each file only up to the length the server lists, so nothing written after the
   hold gets in.
3. It always lets saving go on again (`save resume`), even when something failed.
4. It reads the copy back with the download builder's own database reader, and throws away a
   copy that does not read.

Each snapshot is a folder `<snapshot folder>/<UTC stamp>/` holding `snapshot.json`
(`{id, takenAt}`) and the world folder, ready for `island_export.py`. Snapshots older than
seven days are deleted by the game's own rule (`snapshotsExpired`, through
`expired-snapshots.mjs`). Only folders the job made itself (a stamp name and a `snapshot.json`)
are ever deleted.

Snapshots are root's alone (folders 0700, files 0600) unless `SKYBLOCK_SNAPSHOT_READERS` names a
group: then the snapshot folder and everything in it take that group, folders 0750 and files 0640,
so the exporter (whose own group it is) can read them and nobody else can. Every run, including
`--keep-only`, puts the kept snapshots back to these permissions, so a change of the setting reaches
the older copies too. An ACL would not hold: the job's own `chmod` clears an ACL's mask each night.

The job runs as root from a systemd timer, with its settings (container, server unit, worlds
folder, level name, snapshot folder) in an environment file. The example units and every setting
are at the top of the script. `skyblock_snapshot.py --keep-only` deletes old snapshots without
taking one. If the server is stopped, the day's snapshot is skipped and the job says so.

## The exporter

`skyblock_downloads.py` is a long-running service. Every 10 seconds it reads the server log's new
`island_download` and `island_download_cancel` lines, builds each new code's file from the night's
copy the player picked, and publishes the list gumdum.com reads. The format is the website's
contract `skyblock-island-downloads-v1` (in gumdum/gumdum: `shared/data/contracts/`), and its rules
are the game's own (`domain/island-export/download-registry.js`):

- **Codes travel only as hashes.** The add-on hashes each code (SHA-256 of the code without its
  dash) before it reaches the log, and the exporter takes only lines carrying that hash; any
  plain `code` field is dropped unread. The plain code is written nowhere: not in the log, the
  published list, or the exporter's own state.
- **One code per player.** A new code replaces the player's last one, and a withdrawn code goes
  at once, with its file.
- **The night's copy** is the last snapshot taken on the code's UTC day. If it is gone, the code
  is listed as failed (`snapshot_missing`); if the copy holds no islands of the owner,
  `owner_not_found`; anything else, `build_failed`. A failed code stays listed so the website can
  tell the player why.
- **The player's own record** (inventory, armour, ender chest) comes with the file. A player who
  is not in that night's copy (they joined after it) gets the islands without it, starting at the
  home island's spawn.
- **Kept an hour after expiry:** a code and its file are deleted 1 hour after the code expires (24
  hours after it was made), so a download already started can finish. Files are at most 1 GiB.
- **Published atomically,** within seconds of every change and at least every 4 minutes:

  ```text
  <published folder>/downloads.json        the list: code hashes, states, owner, mode, night, file facts
  <published folder>/files/<random>.mcworld
  ```

  A file is written inside `files/` under a hidden temporary name and renamed when complete; it
  is never changed afterwards. Its name is random: never a gamertag, a code, or a hash.

The exporter keeps its list and its place in the log in a private `state.json` (0600), so a
restart neither loses codes nor builds them twice; on starting it deletes any file no code names.
It never reads the live world, only snapshots.

### Running it

It runs as its own system user, with an environment file. The unit and every setting are at the
top of the script. The setup:

- user `gumdum-skyblock-downloads`, in the `systemd-journal` group to read the server's log;
- read access to the snapshots for that user only: the snapshot job's
  `SKYBLOCK_SNAPSHOT_READERS=gumdum-skyblock-downloads` (the user's own group; see Daily snapshots);
- the published folder `/var/lib/gumdum-skyblock-downloads/` and its `files/`, owned by that user
  with the website's group and the setgid bit (2750), so every file is the website's to read
  (0640) and nobody else's; the website never writes there. On an SELinux host the folder is
  labeled `httpd_sys_content_t` (`semanage fcontext` and `restorecon`), which the web server may
  read but not write; new files take the label from the folder;
- a private state folder (0700) for that user alone.

`skyblock_downloads.py --once` reads, builds, and publishes once, then stops.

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

# Architecture

[← Docs index](README.md) · [Project README](../README.md)

## Four layers

All source lives in four top-level folders, following strict domain-driven design.
Dependencies only point inward: presentation → application → domain, and
infrastructure → application → domain.

| Layer | Holds | Knows about Minecraft? |
|---|---|---|
| `domain/` | The rules: archipelago slots, island themes, shapes, layout, blueprints, resource guarantees, modes, deaths, milestones, the lobby | No |
| `application/` | Use cases (joining, starting a run, building islands, modes, settings, milestones) and the **ports** they need | No |
| `infrastructure/` | Adapters behind the ports: block writer, ticking-area loader, saved data, player gateway, report lines; packaging, validation, the herald, the void-world tool | Yes |
| `presentation/` | Events, Realm Book forms, slash commands, on-screen text, and the composition root `presentation/composition/main.js` | Yes |

The domain is pure JavaScript and fully tested under Node. Island geometry is never
stored: an archipelago saves only its slot, seed, and build progress, and every
island is recomputed from the seed when needed.

## Add-ons

Every Skyblock feature is its own add-on, named `gumdum_skyblock_<name>`, with its own
pack UUIDs and version. Each is a folder in `infrastructure/packaging/addons/`:

```text
infrastructure/packaging/addons/
  gumdum_skyblock_main/              the game mode; required by the others
    addon.json          name, title, script entry, version file
    behavior-pack/      manifest, items, icon (scripts are added by the build)
    resource-pack/      manifest, textures
    world-template/     void level.dat and levelname.txt for the .mcworld
  gumdum_skyblock_achievements/      behavior pack only
  gumdum_skyblock_challenges/        behavior pack only
  gumdum_skyblock_generators/        behavior pack only
  gumdum_skyblock_protection/        behavior pack only
  gumdum_skyblock_teams/             behavior pack only
  gumdum_skyblock_expeditions/       behavior pack only (with the Treasure Map item)
  gumdum_skyblock_economy/           behavior pack only: the Trading Hall
  gumdum_skyblock_lumberjack/        behavior pack only: one axe chop fells a tree
  gumdum_skyblock_waypoints/         behavior pack only
  gumdum_skyblock_hardcore_hearts/   behavior pack and a HUD resource pack
  gumdum_skyblock_visuals/           resource pack only (no script): Vibrant Visuals settings
```

Each add-on's entry point is its own composition root: `presentation/composition/main.js`
for main and `presentation/composition/<name>/main.js` (with a `version.js` beside it)
for the others. The build follows the imports from each entry point and ships exactly
those modules, so the add-ons share the layered source without shipping each other's
code. `gumdum_skyblock_economy` shows the shape of a new add-on: its rules under
`domain/economy/`, its use cases under `application/use-cases/economy/`, its forms under
`presentation/forms/`, a composition root at `presentation/composition/economy/main.js`,
and a folder here.

### The Trading Hall (`gumdum_skyblock_economy`)

The hall sits south of the lobby pad, joined to it by a bridge, inside the lobby slot.
`domain/economy/trading-hall.js` holds its geometry: 32 plots of 11 x 11 with streets,
the plaza, and the Exchange counter. Its frame blueprint never writes inside a plot's
build space and never fills its area with air first, so a rebuild (a new layout
revision) cannot touch a player's shop; a test enforces both. The frame is built in two
tiles (the bridge, then the hall) through the expeditions' instance builder, which waits
for the spawn chunks, so it never holds the lobby's chunks loaded.

Coins, the Shop Till, and plots are kept per player id for life (they ignore runs). A
purchase follows the generators' order: count, decide in the domain, take the payment,
move the bundle out of the chest (removing from the chest before giving, and refunding
if the chest ran short), credit the owner, save, report. The domain never touches an
inventory. The guards use `beforeEvents.playerBreakBlock` and `playerInteractWithBlock`
(stable Bedrock has no cancellable place event, so placing is checked through the block
in front of the clicked face). Scripts cannot read an item frame's item, so the frame on
a shop chest is saved as a one-block structure whenever its owner changes it and put
back, with the dropped copy removed, when anyone else knocks it out. Idle reclaim counts
the plain items in a plot's containers into the owner's Till (once, guarded by the
plot's `drained` flag) before the builder clears it.

The build turns each add-on into packs and an `.mcaddon`, then makes the downloads
for the whole set: `gumdum_skyblock-<version>.mcworld`, `-server-kit.zip`, `.mcaddon`,
and `-SHA256SUMS.txt`, versioned by main. The server kit carries
`infrastructure/packaging/install_server.py` as `install.py`, which installs and binds
every add-on it finds.

### The lumberjack (`gumdum_skyblock_lumberjack`)

One axe chop fells a tree. `domain/lumberjack/tree-felling.js` decides whether a chop may
fell (`mayFell`: an axe, not crouching, not in the lobby square) and which logs belong to
the tree (`findTree`): logs of the chopped type joined corner to corner, never below the
chop, within 8 blocks sideways and 40 up, inside the chopped log's claim square, nearest
first up to 128, and only with natural leaves (no `persistent_bit`) touching them.
`axe-wear.js` charges the axe a point a log with Unbreaking's usual chance and stops one use
short of breaking. It needs no companion facts: it listens to
`afterEvents.playerBreakBlock`, which only fires for a chop protection (and the other
guards) allowed, and staying in that claim square keeps every log under the same answer.
Its ports are in `application/ports/lumberjack-ports.js` and its adapters in
`infrastructure/bedrock/world/lumberjack-gateways.js` (logs fall with
`setblock ... air destroy`).

## The companion contract

Bedrock keeps each pack's saved data private, so companions never read main's data.
Main publishes a few public facts over script events
(`application/ports/skyblock-companion-contract.js`), and companions keep their own
read-only copies:

| Route | From → to | Carries |
|---|---|---|
| `gumdum_skyblock:player_fact` | main → companions | a player's id, name, whether they have a run, mode, slot, and run number (since contract 1.1.0) |
| `gumdum_skyblock:archipelago_fact` | main → companions | an archipelago's slot, owner, and whether it is retired; since main 0.1.36 also `home`, its home pad, which teams reads (`application/ports/home-pad-fact.js`, kept apart so the other add-ons ship unchanged) |
| `gumdum_skyblock:team_fact` | protection → companions | an owner's team: each member's id, name, and role (member or co-owner), since contract 1.2.0 |
| `gumdum_skyblock:challenge_fact` | challenges → companions | the challenges a player finished on their current run, since contract 1.3.0 |
| `gumdum_skyblock:milestone_fact` | main → companions | the milestones on a player's current run, since contract 1.5.0 |
| `gumdum_skyblock:generator_fact` | generators → companions | an owner's generator: its first block and first ore since startup, and its tier, since contract 1.5.0 |
| `gumdum_skyblock:expedition_fact` | expeditions → companions | a player entered an expedition, opened the shipwreck's buried chest, or took villagers home, since contract 1.5.0 |
| `gumdum_skyblock:facts_request` | companion → main, protection, challenges, and generators | "send everything again" (sent at companion start) |
| `gumdum_skyblock:hud_segment` | companion → main | one line for main's on-screen display, kept 3 seconds unless refreshed |
| `gumdum_skyblock:book_open` | player → main | reopen the Realm Book hub (a companion page's Back button) |

Facts and display lines are only accepted from script, never from a player, command
block, or NPC running `/scriptevent`. Main owns the action bar, so companions never
write it directly; the hardcore hearts add-on uses the title channel instead.

Island protection claims each archipelago's whole slot square (1024 blocks a side,
`domain/protection/island-claims.js`); the lobby square, the Nether, and the End are
open, and a retired archipelago is locked for everyone, its old owner included.
The owner's team (`domain/protection/team-roster.js`, invites in `team-invites.js`)
decides who else may build; protection owns it and publishes every change as a
`team_fact`. The teams add-on keeps its own rules in `domain/teams/`: who may stand
where (open, closed, banned), warps and their warm-up, and team chat. Its
once-a-second visitor check is arithmetic on positions, with no block reads.

Every home island has a home pad, one bedrock block under its spawn
(`domain/islands/home-pad.js`), where My Island, respawns, and warps land. Nobody is
moved onto it blind: `application/services/landing-queue.js` reads the blocks round
the pad first (loading them with a ticking area of its own when nobody is near) and
the domain picks the pad or the nearest safe spot, never beside lava or fire. Main
(`application/use-cases/home-pad/home-landing.js`) also places the pad on islands
built before pads and records it on the archipelago; teams lands warps the same way.

Expeditions (`domain/expeditions/`) builds each team a permanent copy of each
structure, in squares of their own along z = -200 000, 512 blocks apart, each 9 x 9
chunks so one ticking area (`skyblock_expedition`) loads it. Its blueprints are pure
build steps like the islands', plus more kinds: Bedrock jigsaw structures (trial
chambers, trail ruins), loot tables for chests, the add-on's own items in chests
(`item`, for the shipwreck's Treasure Map), chest minecarts filled from a loot table
(`cart`, for the mineshaft; a plain chest takes the cart's place if Bedrock will not
fill it), blocks with states, filtered fills
(`replace`, which turns a buried expedition's ground under its top layer to bedrock and
digs stairways only through ground), and the add-on's own one-block structure files
(`structure` for the dungeon's and the mineshaft's configured spawners, `sign` for the gates' signs, plain since 0.8.0, glowing from a structure file when asked;
generated by `infrastructure/packaging/generators/expedition_structures.py`). A
blueprint takes the copy's seed, so every mineshaft digs its own tunnels
(`tunnels`), and the shipwreck's buried chest
(`treasureSpot`) is in a different place in every copy; `treasure-map.js` turns it
into blocks north or south and east or west for the map. The application's
instance builder writes them a tile at a time through the same never-write-unloaded
rule. Players' copies are never cleared; `expedition-bindings.js` decides who may use
which copy (the first one entered, for good, until a Hardcore death), and only the
operator's test copies and failed builds are cleared, in 48-block tiles. Gates open
from the challenges add-on's `challenge_fact`, matched to the player's current run.
Achievements (`domain/achievements/`) turns everything into plain evidence: a kind
(`look`, `kill`, `place`, `generator`, ...) and a few fields. Each achievement's rule
says which kind it reads and what the evidence must show (`on`, `count`, or `distinct`,
with conditions such as `min`, `allOf`, and `oneSetOf`), and `evidence-facts.js` adds
the Minecraft knowledge an adapter should not hold (a crop at full growth, a mob's own
head). The player's record is for life and pays each achievement's XP once. Its
adapter (`infrastructure/bedrock/achievements/achievement-senses.js`) only reports what
Bedrock saw, plus a once-a-second look at each player's inventory, armour, effects,
and water; the use case adds whether a place is the player's own islands, from
`archipelago_fact` and `team_fact`.

The domain also decides which spawned mobs are wild (`removesSpawnedMob`: only the
add-on's own tagged monsters, trial spawner monsters, bred animals, and anything not a
living mob stay), where the locked exit arch stands (`exitArchBounds`), and which
blocks are ground nobody may break or blow up (`isLockedGround` in
`expedition-ground.js`: grass, dirt, sand, farmland, paths, and mud anywhere in a copy,
except a layout's `digSpots`); the composition root only reads Bedrock's spawn,
block-break, and explosion events and asks.

Retired archipelagos are cleared as soon as the worker reaches them (`domain/island-reset/`): the
domain decides which chunks to clear (`purge-plan.js`, `touched-area.js`) and when
(`ARCHIVE_MS` in `domain/ownership/archipelago.js`); the application's island purger
loads, clears, and saves progress through the `purgeLoader`, `blockWriter`,
`creatures`, `presence`, `touchedAreas`, and `time` ports. Start Over is a
profile rule, with no limit on how often (`startOver` in `domain/players/player-profile.js`);
`infrastructure/bedrock/players/fresh-start.js` then empties the player (inventory,
armour, experience, ender chest) and gives them full health and hunger with no status
effects.

After a Hardcore death a player may look round their old islands as a spectator
(`domain/players/hardcore-viewing.js`, `application/use-cases/hardcore-viewing/`): the
domain says where they may fly (their own old slot) and where they are shown; the
composition root switches the game mode, opens the Realm Book on a double crouch, and
brings them back if they fly away. The record is kept under `skyblock:viewer:`.

Island wildlife (`domain/islands/island-wildlife.js`, `application/use-cases/island-wildlife/`)
tops up each island's own biome animals: the domain holds Mojang's per-biome spawn lists
and decides which island a spot belongs to and what herd fits; the use case picks spots
near players through the `wildlifeWorld` port (`infrastructure/bedrock/world/wildlife-gateway.js`).

Challenges keep their own record per player (`domain/challenges/`): the challenges
done this run (a new run number starts them over), the daily streak, and whether the
starter kit was given. Rewards go into the inventory through the `inventories` port,
and build challenges count placed blocks through the `surroundings` port.

Ore generators (`domain/generators/`) keep each island owner's tier per run. Stable
scripts have no "block formed" event, so when a player mines cobblestone or stone
that touches lava and water, the add-on watches that spot for up to 100 ticks and
rolls the owner's odds when a block forms there by itself (in an expedition copy,
which no archipelago claims, the miner's own tier on their current run) (on BDS 1.26.66.1 it
formed 23 to 30 ticks after mining). A block that appears sooner than 10 ticks,
or one a player places, is left alone. Its extra ports live in
`application/ports/generator-ports.js`, so adding them did not change what the
other add-ons ship.

Score sheets for gumdum.com (`domain/player-sheets/`) are each add-on's part of a player's
page on the website: main's profile, challenges' rank and streak, achievements and the
expeditions cleared, the generator tier, and the team. Each is a pure function of that
add-on's own record, so each pack ships only its own (`main-sheet.js`,
`challenges-sheet.js`, ...); `gear.js` turns the six equipment slots into standard names
and never reads a custom name. `application/use-cases/player-sheets/` reports a part as a
`sheet` report line, and `presentation/events/sheet-schedule.js` decides when (join,
leave, every 5 minutes, and a startup sweep, a player every 2 ticks). The add-ons never
write a file: `infrastructure/server/herald/skyblock_players.py`, run by the herald,
joins the parts and writes the website's players file, checked against its contract.

Hardcore hearts are a resource-pack HUD override, generated by
`infrastructure/packaging/generators/hardcore_hearts_ui.py`: the script sends each
Hardcore player a hidden title such as `§s§b§h§0§n§1§n…§9§e`, and the pack hides
the title and vanilla's heart renderer and draws ten hearts from vanilla's
`textures/ui/hardcore/*` textures. Survival players never get the title. The title
is made only of formatting codes (`§` and one character), which Minecraft never
draws, so a player who declined the resource pack sees nothing, not raw text, and
keeps vanilla hearts.

`gumdum_skyblock_visuals` is a resource-only add-on: its `addon.json` names no entry
point, and its resource pack manifest carries the version. It ships Vibrant Visuals
settings in our own `gumdum:` namespace (`atmospherics/`, `lighting/`,
`color_grading/`, `water/`, and a fog with volumetric haze in `fogs/`) and a
`biomes/plains.client_biome.json` that points plains, the only overworld biome in
the void world, at them. Vanilla's per-biome settings win over a pack's global
files, so the biome file is what makes ours apply. It adds no distance fog, so
players without Vibrant Visuals see no change. `test_visuals_pack.py` checks that
every setting plains asks for exists, keyframes run from noon (0.0) back to noon
(1.0), and values stay in Mojang's documented ranges.

## The Realm Book contract

The book follows the shared Gumdum Realm Book contract
(`application/ports/gumdum-shell-contract.js`):

- The book's owner sends a `gumdum:discover_modules` script event.
- Each add-on answers, and keeps re-announcing about every 30 seconds, with
  `gumdum:module_registration` and a JSON descriptor: `id`, `title`, `buttonLabel`,
  `version`, `availability`, and `route.scriptEventId`.
- Choosing the add-on in the book runs `scriptevent <route.scriptEventId> open` as
  the player, and the add-on opens its own page.

Any add-on that speaks this contract appears in the book automatically.

## Tests and the doctor

```bash
bash infrastructure/validation/doctor.sh
```

The doctor syntax-checks every module and runs:

- **domain tests:** layout gaps over hundreds of seeds, sealed pools, resource
  guarantees, safe home spawn, mode rules, milestones, slot squares, protection, teams
  and invites, visiting rules, warps, team chat, waypoints and the tracker arrow, hardcore heart rows, challenges, tiers,
  the daily streak, the starter kit, generator tiers, odds, upgrade paths, and
  generator spots;
- **application tests:** use cases against fake ports, including resuming after a
  restart without respawning animals, and recovering when a chunk unloads mid-build;
- **a full-runtime scenario:** the real composition root against a fake Bedrock,
  from first join through Hardcore death and restart;
- **a whole-set scenario:** main and every companion add-on running together:
  protection, an invite accepted, a warp, a kick, a ban, team chat, a waypoint tracker and its switch, the starter kit, a daily
  reward and a completed challenge, a generator making ore (and ignoring a placed
  block) and an upgrade, and hardcore hearts from Hardcore to death;
- **a docs check** that the challenge, generator, and achievement pages list exactly
  what the game has;
- **a hearts check** that the script's hidden title and the resource pack agree on
  every heart, kind, and fill;
- **the Python tests** for the void-world tool, the herald and its players file, the
  installer, and the hearts UI generator;
- **the pack check:** versions, UUIDs, entry points, and imports.

## Building

```bash
python3 infrastructure/packaging/build_pack.py              # every add-on
python3 infrastructure/packaging/build_pack.py --check      # validate only
python3 infrastructure/packaging/build_pack.py --addon gumdum_skyblock_main   # one add-on, no set downloads
python3 infrastructure/packaging/generators/hardcore_hearts_ui.py           # after changing the hearts UI
```

Output goes to `infrastructure/packaging/out/`, which is not committed. Builds are
reproducible: the same commit produces byte-identical packs.

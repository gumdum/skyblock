# Phase 2

Everything Gumdum has asked for that is not finished yet, in the order to do it.
Phase 1 ended at `gumdum_skyblock_main` 0.1.3 (see [Roadmap](docs/roadmap.md) for
what is done).

## Before starting any item

- Run `bash infrastructure/validation/doctor.sh`; it must pass.
- Follow the four-layer rule: rules in `domain/`, use cases and ports in
  `application/`, Minecraft and server code in `infrastructure/`, events, forms,
  and commands in `presentation/`. Nothing else at the top level except `docs/`.
- Bump the version in both pack manifests and `presentation/composition/version.js`
  together, build from a clean `main`, and deploy with a backup first.

---

## 1. Gumdum's in-game check of 0.1.3 (do first)

Nothing below should start until this passes. Report anything that looks wrong.

- [ ] Join by adding **GumdumSkyBlock** as a friend, and once by
  `skyblock.gumdum.com` port `19136`.
- [ ] You land on the lobby pad (not in the void), the welcome screen asks
  Survival or Hardcore, and you are sent home when your island is ready.
- [ ] The 21 biome islands appear around you over a few minutes.
- [ ] The Realm Book shows its icon, opens, and the Skyblock page works: Display
  Settings save, Game Mode, Go Home, Milestones, How to Play.
- [ ] `/skyblock:book`, `/skyblock:home`, and `/skyblock:hardcore` work.
- [ ] A Survival death respawns you at home.
- [ ] A Hardcore death ends the run and the welcome screen returns for a new one.
- [ ] Discord #skyblock shows the join, leave, death, and milestone posts.
- [ ] Single player: opening the `.mcworld` on a device imports a playable world.

## 2. Hardcore hearts for Hardcore players

Asked for: Hardcore players see hardcore hearts; Survival players see normal hearts.

Bedrock only shows hardcore hearts for a whole world in hardcore mode, so this is a
resource-pack HUD override:

- [ ] The script sends each Hardcore player a hidden token through the title or
  action-bar channel, carrying their health, refreshed whenever it changes.
  Survival players never get the token.
- [ ] `resource-pack/ui/hud_screen.json` uses visibility bindings on that text to
  hide the normal hearts and draw hardcore hearts from vanilla's own
  `textures/ui/hardcore/heart`, `heart_half`, and `heart_flash`, filled to match.
- [ ] Keep the ☠ name mark and on-screen streak as the fallback.
- [ ] Gumdum checks it on a phone or console and on a PC. If it is unreliable,
  remove the override and keep the fallback.
- [ ] Known gaps to decide: absorption, poison, and wither hearts, and the
  low-health shake.

## 3. Publish the downloads

Asked for: distribution of the add-on. Needs Gumdum's go-ahead to publish.

- [ ] Create a GitHub Release for the current version with the `.mcworld`, the
  server kit, and the `.mcaddon` from `infrastructure/packaging/out/`, and the
  SHA-256 of each.
- [ ] Point the README's Quick Install and Full Install links at it.

## 4. Waypoints in the Realm Book

Asked for: the Realm Book settings should also handle waypoints.

- [ ] Design first: how many per player, shared or private, shown how
  (on-screen direction and distance, chat, or particles), and whether
  Hardcore players get them.
- [ ] Add a Waypoints page under Skyblock in the Realm Book.

## 5. More add-ons in the Realm Book

Asked for: separate add-ons named `gumdum_skyblock_<name>` that appear in the same
Realm Book.

- [ ] `gumdum_skyblock_achievements`: achievements across Gumdum servers. It can
  read the report lines the games already write. Decide whether Skyblock's
  milestones move into it.
- [ ] `gumdum_skyblock_economy`: island coins, a shop, player trading, an auction
  house, and leaderboards.
- [ ] Each gets its own folder in `infrastructure/packaging/addons/`, its own
  pack UUIDs, and registers with the Realm Book through the shared module contract
  (see [Architecture](docs/architecture.md)).

## 6. Planned Skyblock features (from Gumdum's README list)

Each needs a short design Gumdum approves before building.

- [ ] Island protection: only you and people you trust can build, break, or open
  containers on your islands.
- [ ] Visitor settings, island teams (owner, co-owner, member), visiting with kick
  and ban, island warps, team chat.
- [ ] Cobblestone generator upgrades that produce ores.
- [ ] Island upgrades, island level, and a leaderboard.
- [ ] Challenges and quests, starter kits, and daily rewards.
- [ ] A Skyblock-style Nether (the Nether and End are vanilla for now).

## 7. Server housekeeping

- [ ] Decide whether Skyblock joins the shared Bedrock health check, the friend
  bridge health check, and the website's server status (owned outside this
  repository).
- [ ] Watch the first real Discord posts and tune the wording if needed.

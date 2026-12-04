# Architecture

[← Back to the README](../README.md)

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

Each add-on is a folder in `infrastructure/packaging/addons/`:

```text
infrastructure/packaging/addons/
  gumdum_skyblock_main/
    addon.json          name, title, script entry, version file
    behavior-pack/      manifest, items, icon (scripts are added by the build)
    resource-pack/      manifest, textures
    world-template/     void level.dat and levelname.txt for the .mcworld (optional)
```

The build turns each add-on into packs, an `.mcaddon`, and (with a world template)
a `.mcworld` and a server kit. The server kit carries
`infrastructure/packaging/install_server.py` as `install.py`.

The build follows the imports from each add-on's entry point and ships exactly
those modules, so several add-ons can share the layered source. A future
`gumdum_skyblock_economy` would add its rules under `domain/economy/`, its use
cases under `application/use-cases/economy/`, its forms under `presentation/`, a
composition root as its entry point, and a folder here with its own pack UUIDs.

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
  guarantees, safe home spawn, mode rules, milestones;
- **application tests:** use cases against fake ports, including resuming after a
  restart without respawning animals, and recovering when a chunk unloads mid-build;
- **a full-runtime scenario:** the real composition root against a fake Bedrock,
  from first join through Hardcore death and restart;
- **the Python tests** for the void-world tool, the herald, and the installer;
- **the pack check:** versions, UUIDs, entry points, and imports.

## Building

```bash
python3 infrastructure/packaging/build_pack.py              # every add-on
python3 infrastructure/packaging/build_pack.py --check      # validate only
python3 infrastructure/packaging/build_pack.py --addon gumdum_skyblock_main
```

Output goes to `infrastructure/packaging/out/`, which is not committed. Builds are
reproducible: the same commit produces byte-identical packs.

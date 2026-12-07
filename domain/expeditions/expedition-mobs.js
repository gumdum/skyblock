// Monsters for the expeditions that Bedrock does not fill itself. Trial chambers bring their own
// trial spawners and the dungeon has a real monster spawner (placed from a structure file, since a
// script cannot set what a spawner spawns); the stronghold, the pillager outpost, and the monument
// get this rule instead, and so does the mineshaft, where no monsters turned up on their own
// (Gumdum, 2026-12-06): its come from the far ends of its tunnels, only where it is dark and no
// one is near. Monsters only appear while someone is inside, up to a cap, one at a time.
// The outpost's cap counts its captain while the captain lives (it is a pillager too).

export const MOB_CHECK_TICKS = 200;

// The game's rules for a monster appearing on its own: in complete darkness (no light from torches,
// lanterns, or anything else at the spot where it would stand) and at least 24 blocks from every
// player. A rule keeps to a light limit with `maxLight` and to a distance with `playerClearance`.
export const MONSTER_DARKNESS = 0;
export const MONSTER_PLAYER_CLEARANCE = 24;

export const MOB_RULES = Object.freeze({
  // A real stronghold's silverfish come from the spawner in its portal room: one every 10 to 40
  // seconds while a player is near. These come at that pace now, about one every 20 seconds, not
  // one every 10 (Gumdum, 2026-12-07: "check the other expedition spawns too"). No light rule:
  // the stronghold is lit with glowstone and lava, and a spawner's silverfish come in the light.
  stronghold: Object.freeze({ types: Object.freeze(['minecraft:silverfish']), cap: 3, radius: 16, chance: 1 / 2 }),
  // Pillagers keep coming round the tower as they do at a real outpost, but not as a constant
  // fight (Gumdum, 2026-12-07: "spawning way too much/too fast it was a constant fight for me"):
  // about one a minute, up to three with the captain, and none within 10 blocks of a player. The
  // game's own 24 blocks would stop them altogether: the whole hill is within 24 blocks of the
  // tower. No light rule: the light read here includes daylight, and an outpost's pillagers
  // spawn by day.
  pillager_outpost: Object.freeze({
    types: Object.freeze(['minecraft:pillager']),
    cap: 3,
    radius: 32,
    chance: 1 / 6,
    playerClearance: 10,
  }),
  // Guardians keep coming in the monument's water, as they do round a real one; its three elder
  // guardians are its own mobs and never come back. As in the game, never within 24 blocks of a
  // player (the monument is big enough that the far water still fills), and about one every 20
  // seconds, not one every 10 (Gumdum, 2026-12-07). Any light, as at a real monument.
  monument: Object.freeze({ types: Object.freeze(['minecraft:guardian']), cap: 6, radius: 48, chance: 1 / 2, playerClearance: MONSTER_PLAYER_CLEARANCE }),
  // The monsters of any dark cave; the cave spiders are the spawner's. They follow the game's own
  // rules for monsters in a cave (Gumdum, 2026-12-07: "monsters appearing too much, also they
  // shouldn't appear if there is light source nearby like normal"): only where it is completely
  // dark and never close to a player, and fewer, more slowly: about one every half minute, up to four.
  mineshaft: Object.freeze({
    types: Object.freeze(['minecraft:zombie', 'minecraft:skeleton', 'minecraft:spider', 'minecraft:creeper']),
    cap: 4,
    radius: 48,
    chance: 1 / 3,
    maxLight: MONSTER_DARKNESS,
    playerClearance: MONSTER_PLAYER_CLEARANCE,
  }),
});


export function mobRuleFor(expeditionId) {
  return MOB_RULES[expeditionId] ?? null;
}

// Sea life that keeps coming back (Gumdum, 2026-12-06): the monument reef's fish and dolphins, so
// a reef emptied with buckets fills again while someone is there. Each rule counts only its own
// types and uses the layout's `anchors` list it names (the reef's are over the coral).
export const SEA_LIFE_RULES = Object.freeze({
  monument: Object.freeze([
    Object.freeze({
      types: Object.freeze(['minecraft:tropicalfish', 'minecraft:tropicalfish', 'minecraft:tropicalfish', 'minecraft:pufferfish']),
      cap: 12,
      radius: 48,
      anchors: 'reefAnchors',
    }),
    Object.freeze({ types: Object.freeze(['minecraft:dolphin']), cap: 2, radius: 48, anchors: 'reefAnchors' }),
  ]),
});

// Every rule for an expedition: its monsters first, then its sea life.
export function mobRulesFor(expeditionId) {
  return [mobRuleFor(expeditionId), ...(SEA_LIFE_RULES[expeditionId] ?? [])].filter(Boolean);
}

// The spots a rule may use now: with `maxLight`, only those no brighter; with `playerClearance`,
// only those at least that far from every player. `lightAt(spot)` gives the light there, or null
// where it cannot be read (then not there).
export function openSpots(rule, anchors, { players = [], lightAt = () => null } = {}) {
  const clearance = rule?.playerClearance ?? 0;
  return (anchors ?? []).filter(at => {
    if (rule?.maxLight !== undefined) {
      const light = lightAt(at);
      if (light === null || light > rule.maxLight) {
        return false;
      }
    }
    return players.every(player => Math.hypot(player.x - (at.x + 0.5), player.y - at.y, player.z - (at.z + 0.5)) >= clearance);
  });
}

// The next monster to add, or null at the cap (or, for a rule with a `chance`, when this check's
// roll misses). `count` is how many of the rule's types are near.
export function nextMob(rule, anchors, count, random) {
  if (!rule || !anchors?.length || count >= rule.cap) {
    return null;
  }
  if (rule.chance !== undefined && !random.chance(rule.chance)) {
    return null;
  }
  const at = random.pick(anchors);
  return { type: random.pick(rule.types), at: { x: at.x + 0.5, y: at.y, z: at.z + 0.5 } };
}

// Monsters for the expeditions that Bedrock does not fill itself. Trial chambers bring their own
// trial spawners and the dungeon has a real monster spawner (placed from a structure file, since a
// script cannot set what a spawner spawns); the stronghold, the pillager outpost, and the monument
// get this rule instead, and so does the mineshaft, where no monsters turned up on their own
// (Gumdum, 2026-12-06): its come from the far ends of its tunnels. Monsters only appear while
// someone is inside, up to a cap, one at a time.
// The outpost's cap counts its captain while the captain lives (it is a pillager too).

export const MOB_CHECK_TICKS = 200;

export const MOB_RULES = Object.freeze({
  stronghold: Object.freeze({ types: Object.freeze(['minecraft:silverfish']), cap: 3, radius: 16 }),
  pillager_outpost: Object.freeze({ types: Object.freeze(['minecraft:pillager']), cap: 5, radius: 32 }),
  // Guardians keep coming in the monument's water, as they do round a real one; its three elder
  // guardians are its own mobs and never come back.
  monument: Object.freeze({ types: Object.freeze(['minecraft:guardian']), cap: 6, radius: 48 }),
  // The monsters of any dark cave; the cave spiders are the spawner's.
  mineshaft: Object.freeze({
    types: Object.freeze(['minecraft:zombie', 'minecraft:skeleton', 'minecraft:spider', 'minecraft:creeper']),
    cap: 6,
    radius: 48,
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

// The next monster to add, or null at the cap. `count` is how many of the rule's types are near.
export function nextMob(rule, anchors, count, random) {
  if (!rule || !anchors?.length || count >= rule.cap) {
    return null;
  }
  const at = random.pick(anchors);
  return { type: random.pick(rule.types), at: { x: at.x + 0.5, y: at.y, z: at.z + 0.5 } };
}

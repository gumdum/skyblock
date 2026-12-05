// Monsters for the expeditions that Bedrock does not fill itself. Trial chambers bring their own
// trial spawners and the dungeon has a real monster spawner (placed from a structure file, since a
// script cannot set what a spawner spawns); the stronghold and the pillager outpost get this rule
// instead. Monsters only appear while someone is inside, up to a cap, one at a time. The
// outpost's cap counts its captain while the captain lives (it is a pillager too).

export const MOB_CHECK_TICKS = 200;

export const MOB_RULES = Object.freeze({
  stronghold: Object.freeze({ types: Object.freeze(['minecraft:silverfish']), cap: 3, radius: 16 }),
  pillager_outpost: Object.freeze({ types: Object.freeze(['minecraft:pillager']), cap: 5, radius: 32 }),
});

export function mobRuleFor(expeditionId) {
  return MOB_RULES[expeditionId] ?? null;
}

// The next monster to add, or null at the cap. `count` is how many of the rule's types are near.
export function nextMob(rule, anchors, count, random) {
  if (!rule || !anchors?.length || count >= rule.cap) {
    return null;
  }
  const at = random.pick(anchors);
  return { type: random.pick(rule.types), at: { x: at.x + 0.5, y: at.y, z: at.z + 0.5 } };
}

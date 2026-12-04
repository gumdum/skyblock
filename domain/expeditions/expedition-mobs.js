// Monsters for the expeditions that Bedrock does not fill itself. Trial chambers bring their own
// trial spawners; the dungeon and the stronghold get these rules instead, because a script cannot
// set what a monster spawner spawns. Monsters only appear while the party is inside, up to a cap,
// one at a time.

export const MOB_CHECK_TICKS = 200;

export const MOB_RULES = Object.freeze({
  dungeon: Object.freeze({ types: Object.freeze(['minecraft:zombie', 'minecraft:skeleton', 'minecraft:spider']), cap: 4, radius: 12 }),
  stronghold: Object.freeze({ types: Object.freeze(['minecraft:silverfish']), cap: 3, radius: 16 }),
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

// What earns an achievement. Bedrock events, inventory looks, and the other add-ons' facts all
// arrive here as plain evidence (a kind and a few fields); each achievement's rule says which
// kind of evidence it reads and what that evidence must show. No Minecraft code: the adapters in
// infrastructure turn game events into evidence, and the use cases add the Skyblock context
// (whether a block is on the player's own islands, for one).

export const Medal = Object.freeze({ BRONZE: 'bronze', SILVER: 'silver', GOLD: 'gold' });

// Experience points (not levels) paid once, the first time an achievement is earned
// (Gumdum, 2026-12-06).
export const MEDAL_XP = Object.freeze({ bronze: 10, silver: 25, gold: 50 });
export const MEDAL_NAMES = Object.freeze({ bronze: 'Bronze', silver: 'Silver', gold: 'Gold' });

export const Evidence = Object.freeze({
  FIRST_VISIT: 'first_visit', // {} the first time the add-on sees the player
  // A look at the player every second: what they carry (worn armour included), what they wear,
  // the items they renamed, the potions they carry (by effect), their effects, and whether they
  // stand in lava.
  LOOK: 'look', // { items: [id], armor: [id], named: [id], potions: [effectId], effects: [id], inLava }
  PLAYED: 'played', // {} one more minute online
  KILL: 'kill', // { type, monster, projectile, distance, headgear }  projectile: its type, or null
  HIT: 'hit', // { type, damage, weapon } one hit the player dealt
  PLACE: 'place', // { block, states, y, dimension, waterlogged, axisNeighbours: [id], own }
  BREAK: 'break', // { block, states, own }  own: on islands the player belongs to
  EAT: 'eat', // { item } an item finished being eaten or drunk
  DIMENSION: 'dimension', // { to }
  BORN: 'born', // { type, own } a baby animal bred near the player
  MADE: 'made', // { type } a golem or the wither built near the player
  TAME: 'tame', // { type } a mob the player tamed or befriended
  INTERACT: 'interact', // { type, item, targetEffects: [id] } the player used an item on a mob
  USE_ON: 'use_on', // { block, item } the player used an item on a block
  EFFECT: 'effect', // { effect, cause }  cause: what gave it, when known
  OPEN: 'open', // { block, counts: { [item]: count } } a container the player opened
  UNDERWATER: 'underwater', // { seconds } seconds in a row with the player's head under water
  DEATH: 'death', // { cause }
  SAPLING_DROP: 'sapling_drop', // {} a sapling dropped on islands the player belongs to
  GENERATOR: 'generator', // { event: 'formed' | 'ore' | 'tier', tier }
  CHALLENGES: 'challenges', // { completed, ranks: [tierId], mode }
  EXPEDITION: 'expedition', // { event: 'entered' | 'treasure' | 'villager', expeditionId }
  MILESTONES: 'milestones', // { islands } biome islands reached this run
  TEAM: 'team', // {} on a team, as owner with members or as a member
  RUN: 'run', // { run } the player's run number
});

const KNOWN_EVIDENCE = new Set(Object.values(Evidence));

export const RuleType = Object.freeze({
  ON: 'on', // the first matching evidence
  COUNT: 'count', // `need` matching pieces of evidence, counted over time
  DISTINCT: 'distinct', // `need` different values of one field, gathered over time
});

// A field condition: a list (the value, or any of an array's values, is in it), { min },
// { all } (an array holding one of each group), { oneSet } (an array holding every id of at
// least one set), { every } (a non-empty array whose values are all in the list), { atLeast }
// (a counts object with enough of one id), or a plain value to equal.
const frozenGroups = groups => Object.freeze(groups.map(group => Object.freeze([...group])));
export const min = value => Object.freeze({ min: value });
export const allOf = (...groups) => Object.freeze({ all: frozenGroups(groups) });
export const oneSetOf = (...sets) => Object.freeze({ oneSet: frozenGroups(sets) });
export const everyIn = ids => Object.freeze({ every: Object.freeze([...ids]) });
export const atLeast = (id, amount) => Object.freeze({ atLeast: Object.freeze({ id, amount }) });

export const on = (kind, match = {}) => Object.freeze({ type: RuleType.ON, kind, match: Object.freeze(match) });
export const count = (kind, match, need) => Object.freeze({ type: RuleType.COUNT, kind, match: Object.freeze(match), need });
// `values`: the values that count; `need` defaults to all of them.
export const distinct = (kind, match, field, values, need = values.length) =>
  Object.freeze({ type: RuleType.DISTINCT, kind, match: Object.freeze(match), field, values: Object.freeze([...values]), need });

function fieldMatches(condition, value) {
  if (Array.isArray(condition)) {
    const allowed = new Set(condition);
    return Array.isArray(value) ? value.some(entry => allowed.has(entry)) : allowed.has(value);
  }
  if (condition && typeof condition === 'object') {
    if ('min' in condition) {
      return Number.isFinite(value) && value >= condition.min;
    }
    const have = new Set(Array.isArray(value) ? value : []);
    if ('all' in condition) {
      return condition.all.every(group => group.some(id => have.has(id)));
    }
    if ('oneSet' in condition) {
      return condition.oneSet.some(set => set.every(id => have.has(id)));
    }
    if ('every' in condition) {
      const allowed = new Set(condition.every);
      return Array.isArray(value) && value.length > 0 && value.every(id => allowed.has(id));
    }
    if ('atLeast' in condition) {
      const amount = value && typeof value === 'object' ? value[condition.atLeast.id] : 0;
      return Number.isFinite(amount) && amount >= condition.atLeast.amount;
    }
    return false;
  }
  return value === condition;
}

export function matches(rule, evidence) {
  return evidence?.kind === rule.kind && Object.entries(rule.match).every(([field, condition]) => fieldMatches(condition, evidence[field]));
}

// Plain evidence from anywhere: a known kind, or null.
export function normalizeEvidence(source) {
  if (!source || typeof source !== 'object' || !KNOWN_EVIDENCE.has(source.kind)) {
    return null;
  }
  return Object.freeze({ ...source });
}

// Where a rule stands after one more piece of evidence: { progress, met }. `progress` is what the
// record keeps between pieces (a number for COUNT, the values seen for DISTINCT, null for ON).
export function advance(rule, progress, evidence) {
  if (rule.type === RuleType.ON) {
    return { progress: null, met: matches(rule, evidence) };
  }
  if (rule.type === RuleType.COUNT) {
    const before = Number.isInteger(progress) && progress > 0 ? progress : 0;
    const after = matches(rule, evidence) ? before + 1 : before;
    return { progress: after, met: after >= rule.need };
  }
  const seen = new Set(Array.isArray(progress) ? progress : []);
  if (matches(rule, evidence)) {
    const raw = evidence[rule.field];
    const allowed = new Set(rule.values);
    for (const value of Array.isArray(raw) ? raw : [raw]) {
      if (allowed.has(value)) {
        seen.add(value);
      }
    }
  }
  const kept = rule.values.filter(value => seen.has(value));
  return { progress: kept, met: kept.length >= rule.need };
}

// How far along a rule is, for the page: { have, need } for COUNT and DISTINCT, null for ON.
export function progressOf(rule, progress) {
  if (rule.type === RuleType.COUNT) {
    return { have: Math.min(Number.isInteger(progress) ? progress : 0, rule.need), need: rule.need };
  }
  if (rule.type === RuleType.DISTINCT) {
    const seen = new Set(Array.isArray(progress) ? progress : []);
    return { have: Math.min(rule.values.filter(value => seen.has(value)).length, rule.need), need: rule.need };
  }
  return null;
}

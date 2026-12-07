// The Gumdum Skyblock companion contract: how gumdum_skyblock_main and the companion add-ons
// (gumdum_skyblock_<name>) talk. Bedrock keeps each pack's saved data private, so main publishes
// a few public facts over script events and companions keep their own read-only copies.
//
//   main -> companions   PLAYER_FACT        { playerId, name, active, mode, slot, run }
//                                           (run: the player's run number, 1 for their first; since 1.1.0)
//   main -> companions   ARCHIPELAGO_FACT   { slot, ownerId, ownerName, retired }
//   protection -> others TEAM_FACT          { ownerId, ownerName, members: [{ playerId, name, role }] }
//                                           (role 'member' or 'co_owner'; since 1.2.0)
//   challenges -> others CHALLENGE_FACT     { playerId, run, completed: [challengeId], ranks: [tierId] }
//                                           (the challenges finished on that run, since 1.3.0, and
//                                           the tiers ranked up on it, since 1.4.0)
//   main -> companions   MILESTONE_FACT     { playerId, run, milestones: [milestoneId] }
//                                           (the milestones on the player's run; since 1.5.0)
//   generators -> others GENERATOR_FACT     { playerId, run, event, tier }  (event 'formed': the
//                                           owner's generator made its first block since the
//                                           add-on started, 'ore': its first ore, 'tier': its
//                                           tier now; since 1.5.0)
//   expeditions -> others EXPEDITION_FACT   { playerId, event, expeditionId }  (event 'entered',
//                                           'treasure': dug up the buried chest, 'villager': took
//                                           a villager home; since 1.5.0)
//   companion -> main    FACTS_REQUEST      'refresh'   (main republishes every fact,
//                                           protection every team with anyone on it,
//                                           challenges every player's challenge fact, and
//                                           generators every owner's tier)
//   companion -> main    HUD_SEGMENT        { playerId, source, text }  (one line on main's
//                                           on-screen display; dropped after HUD_SEGMENT_MAX_AGE_TICKS)
//   player -> main       BOOK_OPEN          'open'      (a companion page's Back button)
//   player -> main       GO_HOME            'home'      (Visit Islands' My Island button: main sends
//                                           the player home by its own Survival-only rule, as
//                                           /skyblock:home does; since 1.6.0)
//
// Facts and segments are only trusted from script (source type Server, no source entity), never
// from a player running /scriptevent.

export const COMPANION_CONTRACT_REVISION = '1.6.0';
export const PLAYER_FACT_ROUTE = 'gumdum_skyblock:player_fact';
export const ARCHIPELAGO_FACT_ROUTE = 'gumdum_skyblock:archipelago_fact';
export const TEAM_FACT_ROUTE = 'gumdum_skyblock:team_fact';
export const CHALLENGE_FACT_ROUTE = 'gumdum_skyblock:challenge_fact';
export const MILESTONE_FACT_ROUTE = 'gumdum_skyblock:milestone_fact';
export const GENERATOR_FACT_ROUTE = 'gumdum_skyblock:generator_fact';
export const EXPEDITION_FACT_ROUTE = 'gumdum_skyblock:expedition_fact';
export const FACTS_REQUEST_ROUTE = 'gumdum_skyblock:facts_request';
export const HUD_SEGMENT_ROUTE = 'gumdum_skyblock:hud_segment';
export const BOOK_OPEN_ROUTE = 'gumdum_skyblock:book_open';
export const GO_HOME_ROUTE = 'gumdum_skyblock:go_home';
export const HUD_SEGMENT_MAX_AGE_TICKS = 60;
export const HUD_SEGMENT_MAX_LENGTH = 120;

const MODES = new Set(['survival', 'hardcore']);
const TEAM_ROLES = new Set(['member', 'co_owner']);
const CHALLENGE_ID = /^[a-z0-9_]{1,40}$/;
const MAX_CHALLENGE_IDS = 100;
const MAX_TIER_IDS = 16;
const MILESTONE_ID = /^[a-z0-9_:]{1,40}$/;
const MAX_MILESTONE_IDS = 64;
const GENERATOR_EVENTS = new Set(['formed', 'ore', 'tier']);
const EXPEDITION_EVENTS = new Set(['entered', 'treasure', 'villager']);
const EXPEDITION_ID = /^[a-z0-9_]{1,40}$/;

// Players (/scriptevent), command blocks, and NPC dialogue all show up with a source; script and
// the server console do not.
const UNTRUSTED_SOURCES = new Set(['Entity', 'Block', 'NPCDialogue']);

export function isFromScript(event) {
  return Boolean(event) && !event.sourceEntity && !event.sourceBlock && !UNTRUSTED_SOURCES.has(event.sourceType);
}

function parse(message) {
  try {
    const value = JSON.parse(String(message ?? ''));
    return value && typeof value === 'object' ? value : null;
  } catch {
    return null;
  }
}

export function playerFactOf(profile) {
  const active = profile?.state === 'active' && Number.isInteger(profile.slot);
  return {
    playerId: String(profile?.playerId ?? ''),
    name: String(profile?.name ?? ''),
    active,
    mode: active ? profile.mode : null,
    slot: active ? profile.slot : null,
    run: active && Number.isInteger(profile.runs) && profile.runs >= 1 ? profile.runs : null,
  };
}

export function archipelagoFactOf(archipelago) {
  return { slot: archipelago.slot, ownerId: archipelago.ownerId, ownerName: archipelago.ownerName, retired: Boolean(archipelago.retired) };
}

export function parsePlayerFact(message) {
  const fact = parse(message);
  const playerId = String(fact?.playerId ?? '').trim();
  if (!playerId) {
    return null;
  }
  const active = fact.active === true && Number.isInteger(fact.slot);
  return Object.freeze({
    playerId,
    name: String(fact.name ?? '').trim(),
    active,
    mode: active && MODES.has(fact.mode) ? fact.mode : null,
    slot: active ? fact.slot : null,
    // Null when main is older than contract 1.1.0.
    run: active && Number.isInteger(fact.run) && fact.run >= 1 ? fact.run : null,
  });
}

export function parseArchipelagoFact(message) {
  const fact = parse(message);
  if (!fact || !Number.isInteger(fact.slot) || fact.slot < 1) {
    return null;
  }
  return Object.freeze({
    slot: fact.slot,
    ownerId: String(fact.ownerId ?? '').trim(),
    ownerName: String(fact.ownerName ?? '').trim(),
    retired: fact.retired === true,
  });
}

export function parseHudSegment(message) {
  const segment = parse(message);
  const playerId = String(segment?.playerId ?? '').trim();
  const source = String(segment?.source ?? '').trim();
  if (!playerId || !source) {
    return null;
  }
  return Object.freeze({ playerId, source, text: String(segment.text ?? '').replace(/\n/g, ' ').slice(0, HUD_SEGMENT_MAX_LENGTH) });
}

export function teamFactOf(roster) {
  return {
    ownerId: roster.ownerId,
    ownerName: roster.ownerName,
    members: roster.members.map(({ playerId, name, role }) => ({ playerId, name, role })),
  };
}

export function parseTeamFact(message) {
  const fact = parse(message);
  const ownerId = String(fact?.ownerId ?? '').trim();
  if (!ownerId || !Array.isArray(fact.members)) {
    return null;
  }
  const members = fact.members
    .map(entry => ({ playerId: String(entry?.playerId ?? '').trim(), name: String(entry?.name ?? '').trim(), role: entry?.role }))
    .filter(entry => entry.playerId && entry.playerId !== ownerId && TEAM_ROLES.has(entry.role))
    .map(entry => Object.freeze(entry));
  return Object.freeze({ ownerId, ownerName: String(fact.ownerName ?? '').trim(), members: Object.freeze(members) });
}

export function challengeFactOf(record) {
  return { playerId: record.playerId, run: record.run, completed: [...record.completed], ranks: [...(record.ranks ?? [])] };
}

// Ids are only checked for shape here; readers ignore ids their own catalog does not know.
export function parseChallengeFact(message) {
  const fact = parse(message);
  const playerId = String(fact?.playerId ?? '').trim();
  if (!playerId || !Array.isArray(fact.completed)) {
    return null;
  }
  const completed = [...new Set(fact.completed.filter(id => typeof id === 'string' && CHALLENGE_ID.test(id)))].slice(0, MAX_CHALLENGE_IDS);
  // A 1.3.0 fact has no ranks: nothing ranked.
  const ranks = Array.isArray(fact.ranks)
    ? [...new Set(fact.ranks.filter(id => typeof id === 'string' && CHALLENGE_ID.test(id)))].slice(0, MAX_TIER_IDS)
    : [];
  return Object.freeze({
    playerId,
    run: Number.isInteger(fact.run) && fact.run >= 1 ? fact.run : null,
    completed: Object.freeze(completed),
    ranks: Object.freeze(ranks),
  });
}

// Null for a player with no active run: their milestones belong to no run.
export function milestoneFactOf(profile) {
  const fact = playerFactOf(profile);
  if (!fact.active || !fact.playerId) {
    return null;
  }
  return { playerId: fact.playerId, run: fact.run, milestones: [...(profile.milestones ?? [])] };
}

export function parseMilestoneFact(message) {
  const fact = parse(message);
  const playerId = String(fact?.playerId ?? '').trim();
  if (!playerId || !Array.isArray(fact.milestones)) {
    return null;
  }
  const milestones = [...new Set(fact.milestones.filter(id => typeof id === 'string' && MILESTONE_ID.test(id)))].slice(0, MAX_MILESTONE_IDS);
  return Object.freeze({
    playerId,
    run: Number.isInteger(fact.run) && fact.run >= 1 ? fact.run : null,
    milestones: Object.freeze(milestones),
  });
}

export function generatorFactOf({ playerId, run, event, tier }) {
  return { playerId, run: Number.isInteger(run) ? run : null, event, tier };
}

export function parseGeneratorFact(message) {
  const fact = parse(message);
  const playerId = String(fact?.playerId ?? '').trim();
  if (!playerId || !GENERATOR_EVENTS.has(fact.event) || !Number.isInteger(fact.tier) || fact.tier < 1) {
    return null;
  }
  return Object.freeze({
    playerId,
    run: Number.isInteger(fact.run) && fact.run >= 1 ? fact.run : null,
    event: fact.event,
    tier: fact.tier,
  });
}

export function expeditionFactOf({ playerId, event, expeditionId }) {
  return { playerId, event, expeditionId };
}

export function parseExpeditionFact(message) {
  const fact = parse(message);
  const playerId = String(fact?.playerId ?? '').trim();
  const expeditionId = String(fact?.expeditionId ?? '').trim();
  if (!playerId || !EXPEDITION_EVENTS.has(fact.event) || !EXPEDITION_ID.test(expeditionId)) {
    return null;
  }
  return Object.freeze({ playerId, event: fact.event, expeditionId });
}

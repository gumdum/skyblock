// A player's challenge record: which challenges they finished this run, their daily-reward
// streak, and the run they last had the starter kit for. Challenges and the kit belong to the
// run, like milestones; the daily streak belongs to the player.
import { DomainError } from '../shared/errors/domain-error.js';
import {
  CHALLENGES, ChallengeKind, UNLOCK_AFTER, TIERS, findChallenge, challengesIn, previousTier, tierOf,
} from './challenge-catalog.js';

export const STARTER_KIT = Object.freeze([
  Object.freeze({ item: 'minecraft:bread', count: 6 }),
  Object.freeze({ item: 'minecraft:bucket', count: 1 }),
  Object.freeze({ item: 'minecraft:torch', count: 4 }),
]);

const isPositiveInteger = value => Number.isInteger(value) && value >= 1;

// The run the kit was last given for. Records from 0.1.0 only said kitGiven, which was only ever
// true on a first run.
function kitRunOf(input) {
  if (isPositiveInteger(input.kitRun)) {
    return input.kitRun;
  }
  return input.kitGiven === true ? 1 : null;
}

export function emptyChallengeRecord(playerId) {
  return normalizeChallengeRecord({ playerId });
}

export function normalizeChallengeRecord(source) {
  const input = source && typeof source === 'object' ? source : {};
  const playerId = String(input.playerId ?? '').trim();
  if (!playerId) {
    throw new DomainError('missing_player_id', 'A challenge record needs a player id.');
  }
  const known = new Set(CHALLENGES.map(entry => entry.id));
  const completed = Array.isArray(input.completed) ? [...new Set(input.completed.map(String))].filter(id => known.has(id)) : [];
  const daily = input.daily && typeof input.daily === 'object' ? input.daily : {};
  const hasDaily = Number.isInteger(daily.lastDay) && isPositiveInteger(daily.streak);
  return Object.freeze({
    playerId,
    run: isPositiveInteger(input.run) ? input.run : null,
    slot: Number.isInteger(input.slot) ? input.slot : null,
    completed: Object.freeze(completed),
    kitRun: kitRunOf(input),
    daily: Object.freeze(hasDaily ? { lastDay: daily.lastDay, streak: daily.streak } : { lastDay: null, streak: 0 }),
  });
}

// Lines the record up with the player's current run. A new run (a new run number, or a new
// archipelago when the run number is unknown) starts the challenges over.
export function forRun(record, { run, slot }) {
  const knownRun = isPositiveInteger(run) ? run : null;
  const restarted = knownRun !== null && record.run !== null
    ? knownRun !== record.run
    : record.slot !== null && slot !== record.slot;
  const nextRun = knownRun ?? record.run;
  if (!restarted && nextRun === record.run && slot === record.slot) {
    return { record, restarted: false };
  }
  return {
    record: normalizeChallengeRecord({ ...record, run: nextRun, slot, completed: restarted ? [] : record.completed }),
    restarted,
  };
}

export function isDone(record, challengeId) {
  return record.completed.includes(challengeId);
}

export function doneIn(record, tierId) {
  return challengesIn(tierId).filter(entry => isDone(record, entry.id)).length;
}

export function isTierOpen(record, tierId) {
  const before = previousTier(tierId);
  return !before || doneIn(record, before.id) >= Math.min(UNLOCK_AFTER, challengesIn(before.id).length);
}

// How far the evidence goes towards a challenge. Build challenges count only on the player's own
// archipelago. Evidence: { items: {id: count}, blocks: {id: count} | null, onOwnIsland }.
export function progressOf(challenge, evidence) {
  const counts = challenge.kind === ChallengeKind.BUILD ? evidence?.blocks : evidence?.items;
  if (!counts || (challenge.kind === ChallengeKind.BUILD && !evidence?.onOwnIsland)) {
    return { have: null, need: challenge.requirement.count, met: false };
  }
  const have = challenge.requirement.ids.reduce((sum, id) => sum + (Number(counts[id]) || 0), 0);
  return { have, need: challenge.requirement.count, met: have >= challenge.requirement.count };
}

export function completeChallenge(record, challengeId, evidence) {
  const challenge = findChallenge(challengeId);
  if (!challenge) {
    throw new DomainError('unknown_challenge', 'That challenge does not exist.');
  }
  if (isDone(record, challengeId)) {
    throw new DomainError('already_done', `You already finished ${challenge.title}.`);
  }
  if (!isTierOpen(record, challenge.tier)) {
    const before = previousTier(challenge.tier);
    throw new DomainError('tier_locked', `Finish ${UNLOCK_AFTER} ${before.name} challenges to open ${tierOf(challenge.tier).name}.`);
  }
  if (challenge.kind === ChallengeKind.BUILD && !evidence?.onOwnIsland) {
    throw new DomainError('off_island', 'Stand on your own islands, next to what you built.');
  }
  const progress = progressOf(challenge, evidence);
  if (!progress.met) {
    const where = challenge.kind === ChallengeKind.BUILD ? ' placed near you' : ' in your inventory';
    throw new DomainError('not_ready', `You need ${challenge.what}${where} (you have ${progress.have ?? 0}/${progress.need}).`);
  }
  return {
    record: normalizeChallengeRecord({ ...record, completed: [...record.completed, challengeId] }),
    challenge,
    rewards: challenge.rewards,
  };
}

// The starter kit, once per run: a first run and every fresh start after a Hardcore death.
export function takeStarterKit(record, { run }) {
  if (!isPositiveInteger(run) || (record.kitRun !== null && run <= record.kitRun)) {
    return null;
  }
  return { record: normalizeChallengeRecord({ ...record, kitRun: run }), items: STARTER_KIT };
}

export const totalDone = record => record.completed.length;
export const TOTAL_CHALLENGES = CHALLENGES.length;
export { TIERS };

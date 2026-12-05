// Which expedition gates a player has opened, from the challenges they finished on their current
// run. Unlocks belong to the run, like challenges: a Hardcore restart closes them again.
import { CHALLENGES, TIERS, UNLOCK_AFTER, challengesIn, previousTier } from '../challenges/challenge-catalog.js';
import { UnlockRule } from './expedition-catalog.js';

const known = new Set(CHALLENGES.map(entry => entry.id));

function doneIn(completed, tierId) {
  return challengesIn(tierId).filter(entry => completed.has(entry.id)).length;
}

function tierName(tierId) {
  return TIERS.find(tier => tier.id === tierId)?.name ?? tierId;
}

function isTierOpen(completed, tierId) {
  const before = previousTier(tierId);
  return !before || doneIn(completed, before.id) >= Math.min(UNLOCK_AFTER, challengesIn(before.id).length);
}

// completed: the challenge ids of the player's current run (unknown ids are ignored).
export function isUnlocked(expedition, completedIds) {
  const completed = new Set([...(completedIds ?? [])].filter(id => known.has(id)));
  const { rule, tier, count } = expedition.unlock;
  switch (rule) {
    case UnlockRule.TIER_OPEN:
      return isTierOpen(completed, tier);
    case UnlockRule.TIER_COUNT:
      return doneIn(completed, tier) >= count;
    case UnlockRule.TIER_ALL:
      return doneIn(completed, tier) >= challengesIn(tier).length;
    default:
      return false;
  }
}

// What a locked gate says it needs, in player words.
export function unlockText(expedition) {
  const { rule, tier, count } = expedition.unlock;
  switch (rule) {
    case UnlockRule.TIER_OPEN: {
      const before = previousTier(tier);
      return before ? `Opens when the ${tierName(tier)} challenges open (finish ${UNLOCK_AFTER} ${tierName(before.id)} challenges).` : 'Always open.';
    }
    case UnlockRule.TIER_COUNT:
      return `Opens after ${count} ${tierName(tier)} challenges.`;
    case UnlockRule.TIER_ALL:
      return `Opens when you finish every ${tierName(tier)} challenge.`;
    default:
      return 'Not open yet.';
  }
}

// A player's challenge fact counts only for the run it belongs to.
export function completedForRun(challengeFact, playerFact) {
  if (!challengeFact || !playerFact?.active) {
    return [];
  }
  if (challengeFact.run !== null && playerFact.run !== null && challengeFact.run !== playerFact.run) {
    return [];
  }
  return [...challengeFact.completed];
}

// The short line under a gate's name on its sign.
export function signLine(expedition) {
  const { rule, tier, count } = expedition.unlock;
  switch (rule) {
    case UnlockRule.TIER_OPEN:
      return `${tierName(tier)} tier`;
    case UnlockRule.TIER_COUNT:
      return `${count} ${tierName(tier)}`;
    case UnlockRule.TIER_ALL:
      return `All ${tierName(tier)}`;
    default:
      return '';
  }
}

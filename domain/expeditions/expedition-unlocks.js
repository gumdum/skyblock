// Which expedition gates a player has opened, from their challenge progress on their current
// run: the challenges they finished and the tiers they ranked up. Unlocks belong to the run, like
// challenges: a Hardcore restart closes them again.
import { CHALLENGES, TIERS, RANK_LEVELS, challengesIn, previousTier } from '../challenges/challenge-catalog.js';
import { UnlockRule } from './expedition-catalog.js';

const known = new Set(CHALLENGES.map(entry => entry.id));
const tierIds = new Set(TIERS.map(tier => tier.id));
const NOTHING = Object.freeze({ completed: Object.freeze([]), ranks: Object.freeze([]) });

function doneIn(completed, tierId) {
  return challengesIn(tierId).filter(entry => completed.has(entry.id)).length;
}

function tierName(tierId) {
  return TIERS.find(tier => tier.id === tierId)?.name ?? tierId;
}

// progress: { completed: [challengeId], ranks: [tierId] } for the player's current run (unknown
// ids are ignored).
export function isUnlocked(expedition, progress) {
  const completed = new Set([...(progress?.completed ?? [])].filter(id => known.has(id)));
  const ranks = new Set([...(progress?.ranks ?? [])].filter(id => tierIds.has(id)));
  const { rule, tier, count } = expedition.unlock;
  switch (rule) {
    case UnlockRule.TIER_OPEN: {
      const before = previousTier(tier);
      return !before || ranks.has(before.id);
    }
    case UnlockRule.TIER_COUNT:
      return doneIn(completed, tier) >= count;
    case UnlockRule.TIER_RANK:
      return ranks.has(tier);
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
      return before ? `Opens when the ${tierName(tier)} challenges open (rank up ${tierName(before.id)}).` : 'Always open.';
    }
    case UnlockRule.TIER_COUNT:
      return `Opens after ${count} ${tierName(tier)} challenges.`;
    case UnlockRule.TIER_RANK:
      return `Opens when you rank up ${tierName(tier)}: finish every ${tierName(tier)} challenge, then press Rank Up on its Challenges page (${RANK_LEVELS[tier]} levels).`;
    default:
      return 'Not open yet.';
  }
}

// A player's challenge fact counts only for the run it belongs to.
export function progressForRun(challengeFact, playerFact) {
  if (!challengeFact || !playerFact?.active) {
    return NOTHING;
  }
  if (challengeFact.run !== null && playerFact.run !== null && challengeFact.run !== playerFact.run) {
    return NOTHING;
  }
  return Object.freeze({ completed: [...challengeFact.completed], ranks: [...(challengeFact.ranks ?? [])] });
}

// The short line under a gate's name on its sign.
export function signLine(expedition) {
  const { rule, tier, count } = expedition.unlock;
  switch (rule) {
    case UnlockRule.TIER_OPEN:
      return `${tierName(tier)} tier`;
    case UnlockRule.TIER_COUNT:
      return `${count} ${tierName(tier)}`;
    case UnlockRule.TIER_RANK:
      return `${tierName(tier)} rank`;
    default:
      return '';
  }
}

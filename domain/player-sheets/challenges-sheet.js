// The challenges add-on's part of a player's score sheet: rank, challenges done this run, and the
// daily reward streak as it stands today (a streak whose last claim was before yesterday is over).
import { CHALLENGES, TIERS } from '../challenges/challenge-catalog.js';
import { dailyStatus } from '../challenges/daily-reward.js';

export const CHALLENGES_TOTAL = CHALLENGES.length;

export function rankOf(record) {
  const held = TIERS.filter(tier => record?.ranks?.includes(tier.id));
  const top = held[held.length - 1];
  return top ? { tier: top.number, title: top.name } : { tier: 0, title: null };
}

export function challengesSheet(record, today) {
  if (!record?.playerId) {
    return null;
  }
  const streak = Number.isInteger(today) ? dailyStatus(record, today).streak : record.daily.streak;
  return {
    rank: rankOf(record),
    challenges: { completed: Math.min(record.completed.length, CHALLENGES_TOTAL), total: CHALLENGES_TOTAL },
    daily_streak: Math.max(0, streak ?? 0),
  };
}

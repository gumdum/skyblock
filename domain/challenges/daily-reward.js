// The daily reward: one claim per day, with a streak that grows each day in a row and starts over
// after a missed day. Days turn over at midnight US Eastern Standard Time (05:00 UTC).
import { DomainError } from '../shared/errors/domain-error.js';
import { normalizeChallengeRecord } from './challenge-record.js';

export const DAY_STARTS_AT_UTC_HOUR = 5;
const DAY_MS = 24 * 60 * 60 * 1000;

const give = (item, count) => Object.freeze({ item: `minecraft:${item}`, count });

// Index = streak day - 1; day 7 and every day after it pays the last entry.
export const DAILY_REWARDS = Object.freeze([
  Object.freeze([give('bread', 4)]),
  Object.freeze([give('bone_meal', 8)]),
  Object.freeze([give('iron_ingot', 2)]),
  Object.freeze([give('dirt', 16)]),
  Object.freeze([give('experience_bottle', 4)]),
  Object.freeze([give('cooked_beef', 8)]),
  Object.freeze([give('golden_apple', 1), give('bone_meal', 8)]),
]);

export function dayNumberAt(epochMs) {
  return Math.floor((epochMs - DAY_STARTS_AT_UTC_HOUR * 60 * 60 * 1000) / DAY_MS);
}

export function rewardsForStreak(streak) {
  return DAILY_REWARDS[Math.min(Math.max(1, streak), DAILY_REWARDS.length) - 1];
}

// What the daily reward looks like today: whether it can be claimed and the streak it would make.
export function dailyStatus(record, today) {
  const { lastDay, streak } = record.daily;
  if (lastDay === today) {
    return { available: false, streak, nextStreak: streak, rewards: rewardsForStreak(streak + 1) };
  }
  const nextStreak = lastDay === today - 1 ? streak + 1 : 1;
  return { available: true, streak: lastDay === today - 1 ? streak : 0, nextStreak, rewards: rewardsForStreak(nextStreak) };
}

export function claimDaily(record, today) {
  const status = dailyStatus(record, today);
  if (!status.available) {
    throw new DomainError('daily_claimed', 'You already claimed today\'s reward. Come back tomorrow!');
  }
  return {
    record: normalizeChallengeRecord({ ...record, daily: { lastDay: today, streak: status.nextStreak } }),
    streak: status.nextStreak,
    rewards: status.rewards,
  };
}

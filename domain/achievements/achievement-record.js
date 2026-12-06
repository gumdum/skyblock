// A player's achievements for life (Gumdum, 2026-12-06): what they earned and when, how far along
// the counted ones are, and the experience still owed. Unlike milestones and challenges, nothing
// here belongs to a run: a Hardcore death or Start Over keeps every achievement, and each one's
// XP is paid once, ever, so starting over cannot farm XP.
import { DomainError } from '../shared/errors/domain-error.js';
import { ACHIEVEMENTS, findAchievement, xpOf } from './achievement-catalog.js';
import { RuleType, advance, progressOf } from './achievement-rules.js';
import { describeEvidence } from './evidence-facts.js';

const isCount = value => Number.isInteger(value) && value >= 0;

function normalizeProgress(achievement, value) {
  if (achievement.rule.type === RuleType.COUNT) {
    return isCount(value) && value > 0 ? value : null;
  }
  if (achievement.rule.type === RuleType.DISTINCT && Array.isArray(value)) {
    const seen = new Set(value);
    const kept = achievement.rule.values.filter(entry => seen.has(entry));
    return kept.length ? Object.freeze(kept) : null;
  }
  return null;
}

export function emptyAchievementRecord(playerId) {
  return normalizeAchievementRecord({ playerId });
}

// Ids the catalog no longer knows are dropped; a time that is not a number becomes 0 (earned, time unknown).
export function normalizeAchievementRecord(source) {
  const input = source && typeof source === 'object' ? source : {};
  const playerId = String(input.playerId ?? '').trim();
  if (!playerId) {
    throw new DomainError('missing_player_id', 'An achievement record needs a player id.');
  }
  const earnedIn = input.earned && typeof input.earned === 'object' ? input.earned : {};
  const progressIn = input.progress && typeof input.progress === 'object' ? input.progress : {};
  const earned = {};
  const progress = {};
  for (const achievement of ACHIEVEMENTS) {
    if (Object.hasOwn(earnedIn, achievement.id)) {
      earned[achievement.id] = Number.isFinite(earnedIn[achievement.id]) ? earnedIn[achievement.id] : 0;
      continue;
    }
    const kept = normalizeProgress(achievement, progressIn[achievement.id]);
    if (kept !== null) {
      progress[achievement.id] = kept;
    }
  }
  return Object.freeze({
    playerId,
    earned: Object.freeze(earned),
    progress: Object.freeze(progress),
    xpOwed: isCount(input.xpOwed) ? input.xpOwed : 0,
    xpPaid: isCount(input.xpPaid) ? input.xpPaid : 0,
  });
}

export function hasEarned(record, achievementId) {
  return Object.hasOwn(record.earned, achievementId);
}

// Records one piece of evidence. Returns the record (the same object when nothing changed) and
// the achievements it earned, whose XP is now owed.
export function recordEvidence(record, source, now) {
  const evidence = describeEvidence(source);
  if (!evidence) {
    return { record, earned: [] };
  }
  const earned = { ...record.earned };
  const progress = { ...record.progress };
  const newlyEarned = [];
  let changed = false;
  for (const achievement of ACHIEVEMENTS) {
    if (achievement.rule.kind !== evidence.kind || Object.hasOwn(earned, achievement.id)) {
      continue;
    }
    const before = progress[achievement.id] ?? null;
    const step = advance(achievement.rule, before, evidence);
    if (step.met) {
      earned[achievement.id] = Number.isFinite(now) ? now : 0;
      delete progress[achievement.id];
      newlyEarned.push(achievement);
      changed = true;
    } else if (normalizeProgress(achievement, step.progress) !== null && JSON.stringify(step.progress) !== JSON.stringify(before)) {
      progress[achievement.id] = step.progress;
      changed = true;
    }
  }
  if (!changed) {
    return { record, earned: [] };
  }
  const owed = newlyEarned.reduce((sum, achievement) => sum + xpOf(achievement), 0);
  return {
    record: normalizeAchievementRecord({ ...record, earned, progress, xpOwed: record.xpOwed + owed }),
    earned: newlyEarned,
  };
}

// Takes the XP owed for paying out: the record with nothing owed, and the amount to give.
export function takeOwedXp(record) {
  if (record.xpOwed <= 0) {
    return { record, xp: 0 };
  }
  return { record: normalizeAchievementRecord({ ...record, xpOwed: 0, xpPaid: record.xpPaid + record.xpOwed }), xp: record.xpOwed };
}

// One achievement as the page shows it. Secret ones keep their name and goal hidden until earned.
export function entryOf(record, achievement) {
  const earned = hasEarned(record, achievement.id);
  const hidden = achievement.secret && !earned;
  return Object.freeze({
    id: achievement.id,
    name: hidden ? '???' : achievement.name,
    what: hidden ? 'A secret achievement' : achievement.how ?? achievement.what,
    medal: achievement.medal,
    xp: xpOf(achievement),
    earned,
    earnedAt: earned ? record.earned[achievement.id] : null,
    progress: earned ? null : progressOf(achievement.rule, record.progress[achievement.id]),
  });
}

export function earnedCount(record, achievements = ACHIEVEMENTS) {
  return achievements.filter(achievement => hasEarned(record, achievement.id)).length;
}

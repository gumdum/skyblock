// Every achievement the add-on keeps, Skyblock's first, and how the page groups them.
import { MEDAL_XP } from './achievement-rules.js';
import { MINECRAFT_ACHIEVEMENTS } from './minecraft-achievements.js';
import { SKYBLOCK_ACHIEVEMENTS } from './skyblock-achievements.js';

export const ACHIEVEMENTS = Object.freeze([...SKYBLOCK_ACHIEVEMENTS, ...MINECRAFT_ACHIEVEMENTS]);

export const ACHIEVEMENT_GROUPS = Object.freeze([
  Object.freeze({ id: 'skyblock', name: 'Skyblock' }),
  Object.freeze({ id: 'minecraft', name: 'Minecraft' }),
]);

const BY_ID = new Map(ACHIEVEMENTS.map(entry => [entry.id, entry]));

export function findAchievement(id) {
  return BY_ID.get(id) ?? null;
}

export function achievementsIn(groupId) {
  return ACHIEVEMENTS.filter(entry => entry.group === groupId);
}

// The kinds of evidence some achievement reads: the adapters can skip the rest.
export function evidenceKindsInUse() {
  return [...new Set(ACHIEVEMENTS.map(entry => entry.rule.kind))];
}

export function xpOf(achievement) {
  return MEDAL_XP[achievement.medal] ?? 0;
}

export function totalXp() {
  return ACHIEVEMENTS.reduce((sum, entry) => sum + xpOf(entry), 0);
}

// The mob or block types the achievements of this kind look for: the adapters
// only need to report these.
export function typesWatched(kind, field = 'type') {
  const types = new Set();
  for (const entry of ACHIEVEMENTS) {
    if (entry.rule.kind === kind && Array.isArray(entry.rule.match[field])) {
      entry.rule.match[field].forEach(type => types.add(type));
    }
  }
  return [...types];
}

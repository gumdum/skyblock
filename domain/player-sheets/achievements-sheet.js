// The achievements add-on's part of a player's score sheet: achievements earned this run (Skyblock's
// and Minecraft's), the latest five, and expeditions cleared. An expedition is cleared once the
// player has earned every achievement that belongs to it this run (Gumdum, 2026-12-09), for
// example Ahoy and Me Gold for the Shipwreck.
import { ACHIEVEMENTS } from '../achievements/achievement-catalog.js';
import { EXPEDITION_ACHIEVEMENTS } from '../achievements/skyblock-achievements.js';
import { EXPEDITIONS } from '../expeditions/expedition-catalog.js';

export const LATEST_COUNT = 5;
export const EXPEDITIONS_TOTAL = EXPEDITIONS.length;
const GROUPS = ['skyblock', 'minecraft'];

export function expeditionsCleared(record) {
  const earned = record?.earned ?? {};
  return EXPEDITIONS.filter(expedition => {
    const ids = EXPEDITION_ACHIEVEMENTS[expedition.id] ?? [];
    return ids.length > 0 && ids.every(id => Object.hasOwn(earned, id));
  }).length;
}

export function achievementsSheet(record) {
  if (!record?.playerId) {
    return null;
  }
  const earned = record.earned ?? {};
  const split = {};
  for (const group of GROUPS) {
    const all = ACHIEVEMENTS.filter(entry => entry.group === group);
    split[group] = { earned: all.filter(entry => Object.hasOwn(earned, entry.id)).length, total: all.length };
  }
  // Newest first; an achievement earned before times were kept (time 0) is left out of the list.
  const latest = ACHIEVEMENTS
    .filter(entry => Object.hasOwn(earned, entry.id) && earned[entry.id] > 0)
    .sort((a, b) => earned[b.id] - earned[a.id] || a.name.localeCompare(b.name))
    .slice(0, LATEST_COUNT)
    .map(entry => ({ name: entry.name, category: entry.group, medal: entry.medal, earned_at: earned[entry.id] }));
  return {
    achievements: {
      earned: split.skyblock.earned + split.minecraft.earned,
      total: split.skyblock.total + split.minecraft.total,
      skyblock: split.skyblock,
      minecraft: split.minecraft,
      latest,
    },
    expeditions: { cleared: expeditionsCleared(record), total: EXPEDITIONS_TOTAL },
  };
}

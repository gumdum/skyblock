// Hardcore hearts: Hardcore players see hardcore hearts, Survival players never do. Bedrock only
// draws hardcore hearts for a whole hardcore world, so the resource pack draws its own row. When
// the row could not match what vanilla would draw (absorption, extra max health), the rule is to
// fall back to the normal vanilla hearts rather than show something wrong.
import { PlayMode } from '../players/play-mode.js';

export const HEART_SLOTS = 10;
export const STANDARD_MAX_HEALTH = 20;

export const HeartKind = Object.freeze({ NORMAL: 'normal', POISON: 'poison', WITHER: 'wither' });
export const HeartFill = Object.freeze({ FULL: 'full', HALF: 'half', EMPTY: 'empty' });

// vitals: { health, maxHealth, poisoned, withered, absorbing }. Returns null for vanilla hearts.
export function heartRow({ mode, vitals }) {
  if (mode !== PlayMode.HARDCORE || !vitals) {
    return null;
  }
  const { health, maxHealth, poisoned, withered, absorbing } = vitals;
  if (absorbing || Math.round(Number(maxHealth)) !== STANDARD_MAX_HEALTH || !Number.isFinite(Number(health))) {
    return null;
  }
  const points = Math.max(0, Math.min(STANDARD_MAX_HEALTH, Math.ceil(Number(health))));
  const slots = [];
  for (let slot = 0; slot < HEART_SLOTS; slot += 1) {
    const full = (slot + 1) * 2;
    slots.push(points >= full ? HeartFill.FULL : points === full - 1 ? HeartFill.HALF : HeartFill.EMPTY);
  }
  // Vanilla shows poison over wither when both apply.
  const kind = poisoned ? HeartKind.POISON : withered ? HeartKind.WITHER : HeartKind.NORMAL;
  return Object.freeze({ kind, slots: Object.freeze(slots) });
}

// What felling costs the axe (Gumdum, 2026-12-10): the same as chopping each log by hand. Every
// extra log costs 1 durability, and Unbreaking level N spends that point only 1 time in N + 1,
// as Minecraft does for tools. The axe pays log by log, nearest first, and the felling stops one
// use short of breaking it, so a chop never destroys an axe by surprise.

// Whether one use spends a point of durability, for a roll in [0, 1).
export function useSpendsDurability(unbreakingLevel, roll) {
  const level = Number.isFinite(unbreakingLevel) && unbreakingLevel > 0 ? Math.floor(unbreakingLevel) : 0;
  return roll < 1 / (level + 1);
}

// budget: points the axe can still spend and keep one use (max - damage - 1), or Infinity for an
// axe that never wears (Creative, or no durability). random.next() -> [0, 1).
// Returns how many of the `logs` come down and the durability they cost.
export function payForLogs({ logs, budget, unbreaking = 0, random }) {
  if (!(budget < Infinity)) {
    return { felled: logs, damage: 0 };
  }
  let damage = 0;
  let felled = 0;
  for (; felled < logs; felled += 1) {
    if (useSpendsDurability(unbreaking, random.next())) {
      if (damage >= budget) {
        break;
      }
      damage += 1;
    }
  }
  return { felled, damage };
}

// The budget for an axe with `damage` taken out of `max`; never below zero.
export function durabilityBudget({ damage, max }) {
  if (!Number.isFinite(max) || max <= 0) {
    return Infinity;
  }
  return Math.max(0, max - Math.max(0, damage || 0) - 1);
}

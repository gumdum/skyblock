// Taking villagers home from the Village (Gumdum, 2026-12-05): stand on the exit pad with up to
// two villagers on it (two in a boat works), pay for each, and they are sent to your spawn point.
// Each villager costs 64 emeralds, 1 diamond, and 10 levels. Two villagers breed at home, so the
// price is paid about once per island; the emeralds are earned in the village itself, by trading
// or with an iron farm there.
import { DomainError } from '../shared/errors/domain-error.js';

export const VILLAGER_TYPES = Object.freeze(['minecraft:villager_v2', 'minecraft:villager']);
export const MAX_VILLAGERS_PER_TRIP = 2;
export const VILLAGER_FARE = Object.freeze({
  items: Object.freeze([
    Object.freeze({ item: 'minecraft:emerald', count: 64 }),
    Object.freeze({ item: 'minecraft:diamond', count: 1 }),
  ]),
  levels: 10,
});

export const isVillager = typeId => VILLAGER_TYPES.includes(typeId);

// What `count` villagers cost: { items: [{ item, count }], levels }.
export function fareFor(count) {
  return Object.freeze({
    items: Object.freeze(VILLAGER_FARE.items.map(({ item, count: each }) => Object.freeze({ item, count: each * count }))),
    levels: VILLAGER_FARE.levels * count,
  });
}

const itemName = item => item.replace('minecraft:', '').replace(/_/g, ' ');
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

// "128 emeralds, 2 diamonds, and 20 levels".
export function fareText(fare) {
  const parts = [...fare.items.map(({ item, count }) => plural(count, itemName(item))), plural(fare.levels, 'level')];
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')}, and ${parts.at(-1)}` : parts[0];
}

// What is still missing to pay `fare`: [{ item, count }] and levels, or null when it can be paid.
export function shortOf(fare, { counts, level }) {
  const items = fare.items
    .map(({ item, count }) => ({ item, count: count - (counts[item] ?? 0) }))
    .filter(line => line.count > 0);
  const levels = Math.max(0, fare.levels - (Number.isInteger(level) ? level : 0));
  return items.length || levels ? Object.freeze({ items: Object.freeze(items), levels }) : null;
}

export function checkVillagerCount(count) {
  if (count < 1) {
    throw new DomainError('no_villagers', 'There are no villagers on the exit pad.');
  }
  if (count > MAX_VILLAGERS_PER_TRIP) {
    throw new DomainError('too_many_villagers', `Two villagers at a time: there are ${count} on the exit pad.`);
  }
}

export function checkCanPay(fare, wallet) {
  const short = shortOf(fare, wallet);
  if (short) {
    const lines = [...short.items.map(({ item, count }) => plural(count, itemName(item))), ...(short.levels ? [plural(short.levels, 'level')] : [])];
    throw new DomainError('cannot_pay', `You need ${lines.join(' and ')} more.`);
  }
}

// Where the villagers land: the player's spawn point (their island home, or the bed they last
// slept in), if it is in the overworld and not in the lobby, on Expedition Island, or in an
// expedition. `isNoPlace(location)` says whether a spot is one of those.
export function villagerLanding(spawn, isNoPlace) {
  const at = spawn?.location;
  if (!at || !['x', 'y', 'z'].every(axis => Number.isFinite(at[axis]))) {
    throw new DomainError('no_spawn', 'You have no spawn point. Go home with the Realm Book once, or sleep in a bed on your island.');
  }
  if (spawn.dimensionId !== 'minecraft:overworld' || isNoPlace(at)) {
    throw new DomainError('bad_spawn', 'Your spawn point is not on an island. Sleep in a bed on your island, or go home with the Realm Book, then come back.');
  }
  return Object.freeze({ x: Math.floor(at.x) + 0.5, y: Math.floor(at.y) + 0.6, z: Math.floor(at.z) + 0.5 });
}

// The space where villagers count as "on the exit pad": the pads and one block either side, from
// the pads' top up to the arch. A boat on the pads is in it.
export function villagerPadBox(exitPad) {
  const xs = exitPad.map(cell => cell.x);
  const zs = exitPad.map(cell => cell.z);
  const y = exitPad[0].y;
  return Object.freeze({
    min: Object.freeze({ x: Math.min(...xs) - 1, y: y + 1, z: Math.min(...zs) - 1 }),
    max: Object.freeze({ x: Math.max(...xs) + 1, y: y + 3, z: Math.max(...zs) + 1 }),
  });
}

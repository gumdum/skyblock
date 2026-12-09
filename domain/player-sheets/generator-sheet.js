// The ore generators add-on's part of a player's score sheet: their generator's tier this run and
// its name, and the first tier's name for players the add-on has no record of yet.
import { tierInfo } from '../generators/generator-tiers.js';

export function generatorSheet(record) {
  if (!record?.playerId) {
    return null;
  }
  const tier = Number.isInteger(record.tier) && record.tier >= 1 ? record.tier : 1;
  return { generator: { tier, name: tierInfo(tier).name }, base: { tier: 1, name: tierInfo(1).name } };
}

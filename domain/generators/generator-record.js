// An island owner's ore generator: its tier on their current run. Like challenges, the tier
// belongs to the run, so a Hardcore restart starts again at tier 1.
import { DomainError } from '../shared/errors/domain-error.js';
import { MAX_TIER, nextUpgrade } from './generator-tiers.js';

const isPositiveInteger = value => Number.isInteger(value) && value >= 1;

export function emptyGeneratorRecord(playerId) {
  return normalizeGeneratorRecord({ playerId });
}

export function normalizeGeneratorRecord(source) {
  const input = source && typeof source === 'object' ? source : {};
  const playerId = String(input.playerId ?? '').trim();
  if (!playerId) {
    throw new DomainError('missing_player_id', 'A generator record needs a player id.');
  }
  return Object.freeze({
    playerId,
    run: isPositiveInteger(input.run) ? input.run : null,
    slot: Number.isInteger(input.slot) ? input.slot : null,
    tier: Number.isInteger(input.tier) && input.tier >= 1 && input.tier <= MAX_TIER ? input.tier : 1,
  });
}

// Lines the record up with the owner's current run; a new run goes back to tier 1.
export function forRun(record, { run, slot }) {
  const knownRun = isPositiveInteger(run) ? run : null;
  const restarted = knownRun !== null && record.run !== null
    ? knownRun !== record.run
    : record.slot !== null && slot !== record.slot;
  const nextRun = knownRun ?? record.run;
  if (!restarted && nextRun === record.run && slot === record.slot) {
    return { record, restarted: false };
  }
  return { record: normalizeGeneratorRecord({ ...record, run: nextRun, slot, tier: restarted ? 1 : record.tier }), restarted };
}

// The tier that applies to a generator inside `slot`: the owner's tier on that archipelago.
export function tierForSlot(record, slot) {
  return record && record.slot === slot ? record.tier : 1;
}

// Each cost line with how much the player carries.
export function upgradeProgress(record, carried) {
  const next = nextUpgrade(record.tier);
  if (!next) {
    return null;
  }
  const lines = next.cost.map(({ item, count }) => ({ item, need: count, have: Math.min(count, Number(carried?.[item]) || 0) }));
  return { next, lines, ready: lines.every(line => line.have >= line.need) };
}

// Upgrades one tier. Returns the new record and the items to take from the player.
export function upgradeGenerator(record, carried) {
  const progress = upgradeProgress(record, carried);
  if (!progress) {
    throw new DomainError('max_tier', `Your generator is already at the top tier (${MAX_TIER}).`);
  }
  if (!progress.ready) {
    const missing = progress.lines.filter(line => line.have < line.need).map(line => `${line.need - line.have} more ${line.item.replace('minecraft:', '').replace(/_/g, ' ')}`);
    throw new DomainError('not_enough', `You need ${missing.join(', ')}.`);
  }
  return {
    record: normalizeGeneratorRecord({ ...record, tier: progress.next.tier }),
    take: progress.next.cost,
    tier: progress.next,
  };
}

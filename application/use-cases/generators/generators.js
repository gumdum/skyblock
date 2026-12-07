// Ore generator use cases: the Generators page's view, upgrading, and deciding what a freshly
// formed generator block becomes, on islands and in expedition copies. Owners and runs come from gumdum_skyblock_main's facts. A
// GENERATOR_FACT tells the other companion add-ons about an owner's first block and first ore
// since startup, and every tier change.
import { emptyGeneratorRecord, forRun, tierForSlot, upgradeProgress, upgradeGenerator } from '../../../domain/generators/generator-record.js';
import { MAX_TIER, tierInfo, rollGeneratorBlock, nextUpgrade } from '../../../domain/generators/generator-tiers.js';
import { isGeneratorSpot } from '../../../domain/generators/generator-spot.js';
import { claimSlotAt } from '../../../domain/protection/island-claims.js';
import { instanceIndexAt } from '../../../domain/expeditions/instance-pool.js';
import { DomainError } from '../../../domain/shared/errors/domain-error.js';
import { requireGeneratorPorts } from '../../ports/generator-ports.js';
import { GENERATOR_FACT_ROUTE, generatorFactOf } from '../../ports/skyblock-companion-contract.js';

export function createGenerators(ports) {
  requireGeneratorPorts(ports);
  const { generatorRecords, playerFacts, claims, carried, random, reporter } = ports;
  const companionBus = ports.companionBus ?? null;
  // The first-block and first-ore facts already sent for each owner since startup.
  const announced = new Map();

  function publish(record, event) {
    companionBus?.publish(GENERATOR_FACT_ROUTE, generatorFactOf({ playerId: record.playerId, run: record.run, event, tier: record.tier }));
  }

  function announceOnce(record, event) {
    const sent = announced.get(record.playerId) ?? new Set();
    if (!sent.has(event)) {
      sent.add(event);
      announced.set(record.playerId, sent);
      publish(record, event);
    }
  }

  const activeFact = playerId => {
    const fact = playerFacts.get(playerId);
    return fact?.active ? fact : null;
  };

  function recordOf(playerId) {
    const stored = generatorRecords.get(playerId) ?? emptyGeneratorRecord(playerId);
    const fact = activeFact(playerId);
    if (!fact) {
      return stored;
    }
    const { record } = forRun(stored, { run: fact.run, slot: fact.slot });
    if (record !== stored) {
      generatorRecords.save(record);
    }
    return record;
  }

  // The live archipelago claiming a position, or null.
  function activeClaimAt(position, dimensionId) {
    const slot = claimSlotAt(position, dimensionId);
    const claim = slot === null ? null : claims.get(slot);
    return claim && claim.ownerId && !claim.retired ? claim : null;
  }

  // Generators in an expedition copy (Gumdum, 2026-12-07: two ore generators beside his iron farm
  // in the Village never made ore) roll at the tier of the player who mined the block, on their
  // current run: your generator upgrades go with you into your team's copies. A miner with no
  // island gets nothing, the same as anywhere else without a live archipelago.
  function copyMinerAt(position, dimensionId, minerId) {
    if (!minerId || instanceIndexAt(position, dimensionId) === null) {
      return null;
    }
    return activeFact(minerId) ? minerId : null;
  }

  return Object.freeze({
    recordPlayer(fact) {
      playerFacts.save(fact);
      if (fact.active) {
        recordOf(fact.playerId);
      }
    },
    recordIsland: fact => claims.save(fact),

    overview(playerId) {
      const fact = activeFact(playerId);
      const record = recordOf(playerId);
      const next = nextUpgrade(record.tier);
      const progress = next ? upgradeProgress(record, carried.counts(playerId, next.cost.map(line => line.item))) : null;
      return { hasIsland: Boolean(fact), tier: tierInfo(record.tier), maxTier: MAX_TIER, progress };
    },

    upgrade(playerId) {
      const fact = activeFact(playerId);
      if (!fact) {
        throw new DomainError('no_island', 'Start your island first: open the Realm Book and pick Survival or Hardcore.');
      }
      const record = recordOf(playerId);
      const next = nextUpgrade(record.tier);
      const counts = next ? carried.counts(playerId, next.cost.map(line => line.item)) : {};
      const result = upgradeGenerator(record, counts);
      carried.take(playerId, result.take);
      generatorRecords.save(result.record);
      publish(result.record, 'tier');
      reporter.report({ event: 'generator_tier', name: fact.name, mode: fact.mode, tier: result.tier.tier, tierName: result.tier.name });
      return result.tier;
    },

    // Whether a broken block is worth watching: a generator spot on a live archipelago, or in an
    // expedition copy mined by a player with an island.
    shouldWatch({ brokenTypeId, neighbourTypes, position, dimensionId, minerId = null }) {
      return isGeneratorSpot(brokenTypeId, neighbourTypes)
        && Boolean(activeClaimAt(position, dimensionId) || copyMinerAt(position, dimensionId, minerId));
    },

    // For the operator console: every saved record with the island its owner holds now and the
    // tier a generator there would use, plus how many facts this add-on has heard.
    describe() {
      const all = repository => (typeof repository.all === 'function' ? repository.all() : []);
      const liveClaims = all(claims).filter(claim => claim.ownerId && !claim.retired);
      const owners = all(generatorRecords).map(record => {
        const fact = playerFacts.get(record.playerId);
        const owned = liveClaims.filter(claim => claim.ownerId === record.playerId).map(claim => claim.slot);
        return Object.freeze({
          playerId: record.playerId,
          name: fact?.name ?? '',
          tier: record.tier,
          run: record.run,
          slot: record.slot,
          factRun: fact?.run ?? null,
          factSlot: fact?.slot ?? null,
          ownedSlots: owned,
          appliedTiers: owned.map(slot => tierForSlot(record, slot)),
        });
      });
      return Object.freeze({ claims: all(claims).length, liveClaims: liveClaims.length, playerFacts: all(playerFacts).length, owners });
    },

    // What a block that just formed at a watched spot becomes: an ore id, or null to keep it. On an
    // island the island owner's tier counts, whoever mined it; in an expedition copy, the miner's.
    formed({ position, dimensionId, minerId = null }) {
      const claim = activeClaimAt(position, dimensionId);
      const miner = claim ? null : copyMinerAt(position, dimensionId, minerId);
      if (!claim && !miner) {
        return null;
      }
      const record = claim ? generatorRecords.get(claim.ownerId) : recordOf(miner);
      const tier = claim ? tierForSlot(record, claim.slot) : record.tier;
      const ore = rollGeneratorBlock(tier, random.next());
      const owner = record ?? emptyGeneratorRecord(claim.ownerId);
      announceOnce(owner, 'formed');
      if (ore) {
        announceOnce(owner, 'ore');
      }
      return ore;
    },

    // Every owner's tier, for a companion that asked for every fact.
    publishTiers() {
      for (const record of generatorRecords.all?.() ?? []) {
        publish(record, 'tier');
      }
    },
  });
}

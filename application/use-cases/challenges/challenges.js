// Challenge use cases: the Challenges page's view of a player's progress, completing a challenge,
// claiming the daily reward, and handing out the one-time starter kit. Every reward needs an
// active island, which comes from gumdum_skyblock_main's player facts.
import {
  emptyChallengeRecord, forRun, isDone, isTierOpen, doneIn, progressOf, completeChallenge, takeStarterKit,
} from '../../../domain/challenges/challenge-record.js';
import { ChallengeKind, TIERS, challengesIn, findChallenge, itemIdsToCount, blockIdsToCount } from '../../../domain/challenges/challenge-catalog.js';
import { dailyStatus, claimDaily } from '../../../domain/challenges/daily-reward.js';
import { claimSlotAt } from '../../../domain/protection/island-claims.js';
import { DomainError } from '../../../domain/shared/errors/domain-error.js';
import { requirePorts } from '../../ports/ports.js';

export function createChallenges(ports) {
  requirePorts(ports, ['challengeRecords', 'playerFacts', 'calendar', 'inventories', 'surroundings']);
  const { challengeRecords, playerFacts, calendar, inventories, surroundings } = ports;

  const activeFact = playerId => {
    const fact = playerFacts.get(playerId);
    return fact?.active ? fact : null;
  };

  // The stored record lined up with the current run, saved when that changed it.
  function recordOf(playerId) {
    const stored = challengeRecords.get(playerId) ?? emptyChallengeRecord(playerId);
    const fact = activeFact(playerId);
    if (!fact) {
      return stored;
    }
    const { record } = forRun(stored, { run: fact.run, slot: fact.slot });
    if (record !== stored) {
      challengeRecords.save(record);
    }
    return record;
  }

  function requireIsland(playerId) {
    const fact = activeFact(playerId);
    if (!fact) {
      throw new DomainError('no_island', 'Start your island first: open the Realm Book and pick Survival or Hardcore.');
    }
    return fact;
  }

  function evidenceFor(playerId, fact, withBlocks) {
    const items = inventories.counts(playerId, itemIdsToCount());
    if (!withBlocks) {
      return { items, blocks: null, onOwnIsland: false };
    }
    const around = surroundings.blockCounts(playerId, blockIdsToCount());
    const onOwnIsland = Boolean(around) && claimSlotAt(around.position, around.dimensionId) === fact.slot;
    return { items, blocks: around?.counts ?? null, onOwnIsland };
  }

  function deliver(playerId, items) {
    inventories.give(playerId, items);
    return items;
  }

  return Object.freeze({
    recordPlayer(fact) {
      playerFacts.save(fact);
      if (fact.active) {
        recordOf(fact.playerId);
      }
    },
    hasIsland: playerId => Boolean(activeFact(playerId)),

    overview(playerId) {
      const record = recordOf(playerId);
      return {
        hasIsland: Boolean(activeFact(playerId)),
        done: record.completed.length,
        total: TIERS.reduce((sum, tier) => sum + challengesIn(tier.id).length, 0),
        daily: dailyStatus(record, calendar.today()),
        tiers: TIERS.map(tier => ({ tier, open: isTierOpen(record, tier.id), done: doneIn(record, tier.id), total: challengesIn(tier.id).length })),
      };
    },

    // Progress for one tier. Build challenges show their count only when checked.
    tierView(playerId, tierId) {
      const record = recordOf(playerId);
      const fact = activeFact(playerId);
      const evidence = fact ? evidenceFor(playerId, fact, false) : null;
      return {
        open: isTierOpen(record, tierId),
        challenges: challengesIn(tierId).map(challenge => ({
          challenge,
          done: isDone(record, challenge.id),
          progress: progressOf(challenge, evidence),
        })),
      };
    },

    complete(playerId, challengeId) {
      const fact = requireIsland(playerId);
      const challenge = findChallenge(challengeId);
      const evidence = evidenceFor(playerId, fact, challenge?.kind === ChallengeKind.BUILD);
      const result = completeChallenge(recordOf(playerId), challengeId, evidence);
      challengeRecords.save(result.record);
      return { challenge: result.challenge, rewards: deliver(playerId, result.rewards) };
    },

    claimDaily(playerId) {
      requireIsland(playerId);
      const result = claimDaily(recordOf(playerId), calendar.today());
      challengeRecords.save(result.record);
      return { streak: result.streak, rewards: deliver(playerId, result.rewards) };
    },

    dailyAvailable(playerId) {
      return Boolean(activeFact(playerId)) && dailyStatus(recordOf(playerId), calendar.today()).available;
    },

    // Null unless this is the player's first run and they never had the kit.
    giveStarterKitIfDue(playerId) {
      const fact = activeFact(playerId);
      if (!fact) {
        return null;
      }
      const result = takeStarterKit(recordOf(playerId), { run: fact.run });
      if (!result) {
        return null;
      }
      challengeRecords.save(result.record);
      return deliver(playerId, result.items);
    },
  });
}

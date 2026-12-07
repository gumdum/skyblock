// Challenge use cases: the Challenges page's view of a player's progress, completing a challenge,
// ranking up a finished tier with experience levels, claiming the daily reward, and handing out
// the starter kit once per run. Every reward needs an
// active island, which comes from gumdum_skyblock_main's player facts. Whenever the challenges a
// player finished or ranked up on their run change, a CHALLENGE_FACT goes out to the other companion add-ons.
import {
  emptyChallengeRecord, forRun, isDone, isTierOpen, doneIn, progressOf, completeChallenge, takeStarterKit,
  rankStatus, rankUp, titleOf, withEverythingDone,
} from '../../../domain/challenges/challenge-record.js';
import { ChallengeKind, TIERS, challengesIn, findChallenge, itemIdsToCount, blockIdsToCount } from '../../../domain/challenges/challenge-catalog.js';
import { dailyStatus, claimDaily } from '../../../domain/challenges/daily-reward.js';
import { claimSlotAt } from '../../../domain/protection/island-claims.js';
import { DomainError } from '../../../domain/shared/errors/domain-error.js';
import { requirePorts } from '../../ports/ports.js';
import { CHALLENGE_FACT_ROUTE, challengeFactOf } from '../../ports/skyblock-companion-contract.js';

export function createChallenges(ports) {
  requirePorts(ports, ['challengeRecords', 'playerFacts', 'calendar', 'inventories', 'surroundings', 'experience']);
  const { challengeRecords, playerFacts, calendar, inventories, surroundings, experience } = ports;
  const companionBus = ports.companionBus ?? null;

  function publish(record) {
    companionBus?.publish(CHALLENGE_FACT_ROUTE, challengeFactOf(record));
  }

  function save(record) {
    challengeRecords.save(record);
    publish(record);
  }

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
      save(record);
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

    // Every stored record's fact, for companions that ask (and at startup).
    // Operator, server console only: finishes every challenge and ranks up every tier on the
    // current run of the islander with this name. No items, levels, or other rewards are given.
    completeEverything(name) {
      const wanted = String(name ?? '').trim().toLowerCase();
      const facts = (playerFacts.all?.() ?? []).filter(fact => fact.active && String(fact.name ?? '').toLowerCase() === wanted);
      if (facts.length !== 1) {
        throw new DomainError('unknown_player', `No single active islander named ${name}.`);
      }
      const record = withEverythingDone(recordOf(facts[0].playerId));
      save(record);
      return { name: facts[0].name, completed: record.completed.length, ranks: [...record.ranks] };
    },

    publishAll() {
      for (const record of challengeRecords.all?.() ?? []) {
        publish(record);
      }
    },

    overview(playerId) {
      const record = recordOf(playerId);
      return {
        hasIsland: Boolean(activeFact(playerId)),
        done: record.completed.length,
        total: TIERS.reduce((sum, tier) => sum + challengesIn(tier.id).length, 0),
        daily: dailyStatus(record, calendar.today()),
        title: titleOf(record),
        tiers: TIERS.map(tier => ({ tier, open: isTierOpen(record, tier.id), ...rankStatus(record, tier.id) })),
      };
    },

    // Progress for one tier. A tier with build challenges counts the blocks round the player once,
    // here, so its build challenges show their count and Ready (only on the player's own islands).
    tierView(playerId, tierId) {
      const record = recordOf(playerId);
      const fact = activeFact(playerId);
      const open = isTierOpen(record, tierId);
      const hasBuild = challengesIn(tierId).some(challenge => challenge.kind === ChallengeKind.BUILD && !isDone(record, challenge.id));
      const evidence = fact ? evidenceFor(playerId, fact, open && hasBuild) : null;
      return {
        open,
        // null when the tier has no build challenge left to check.
        build: open && hasBuild ? { onOwnIsland: Boolean(evidence?.onOwnIsland) } : null,
        rank: rankStatus(record, tierId, fact ? experience.levelOf(playerId) : null),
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
      save(result.record);
      return { challenge: result.challenge, rewards: deliver(playerId, result.rewards) };
    },

    // Spends the tier's levels and earns its title. Nothing is spent unless the rank is earned.
    rankUp(playerId, tierId) {
      requireIsland(playerId);
      const result = rankUp(recordOf(playerId), tierId, experience.levelOf(playerId));
      experience.spendLevels(playerId, result.cost);
      save(result.record);
      return { tier: result.tier, cost: result.cost, next: TIERS.find(tier => tier.number === result.tier.number + 1) ?? null };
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

    // Null unless the player has not had the kit on this run yet.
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

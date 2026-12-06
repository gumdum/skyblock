// Achievement use cases: recording evidence for a player, paying each achievement's XP once,
// telling the player (and everyone, for Gold), and the Achievements page's view. Evidence comes
// from the game through the adapter and from the other add-ons' facts; whether a block or a birth
// is on a player's own islands comes from main's archipelago facts and protection's team facts.
import { ACHIEVEMENT_GROUPS, achievementsIn, typesWatched } from '../../../domain/achievements/achievement-catalog.js';
import { ITEM_GROUPS } from '../../../domain/challenges/challenge-catalog.js';
import { emptyAchievementRecord, forRun, recordEvidence, takeOwedXp, entryOf, earnedCount } from '../../../domain/achievements/achievement-record.js';
import { Evidence, Medal } from '../../../domain/achievements/achievement-rules.js';
import { islandsReached, milestoneTitle } from '../../../domain/players/milestones.js';
import { claimSlotAt } from '../../../domain/protection/island-claims.js';
import { requireAchievementPorts } from '../../ports/achievement-ports.js';

// Evidence that happens at a place, and is about the player's own islands there.
const PLACED_KINDS = new Set([Evidence.PLACE, Evidence.BREAK, Evidence.BORN]);
const SAPLINGS = new Set(ITEM_GROUPS.saplings);
// Mobs players make (an iron golem, the wither): everyone near counts as having made it.
const MADE_MOBS = new Set(typesWatched(Evidence.MADE));
const BORN = 'Born';
const MADE_CAUSES = new Set(['Spawned', 'Event']);

export function createAchievements(ports) {
  requireAchievementPorts(ports);
  const { achievementRecords, playerFacts, claims, rosters, milestoneFacts, time, experience, announcements, reporter } = ports;

  // The live archipelago claiming a position, or null.
  function claimAt(position, dimensionId) {
    const slot = claimSlotAt(position, dimensionId);
    const claim = slot === null ? null : claims.get(slot);
    return claim && claim.ownerId && !claim.retired ? claim : null;
  }

  // The owner and team of the archipelago at a position: the players it is "your islands" for.
  function islandersAt(position, dimensionId) {
    const claim = claimAt(position, dimensionId);
    if (!claim) {
      return [];
    }
    const members = rosters.get(claim.ownerId)?.members ?? [];
    return [claim.ownerId, ...members.map(member => member.playerId)];
  }

  function nameOf(playerId) {
    return playerFacts.get(playerId)?.name ?? '';
  }

  // The player's record for their current run: a new run (Start Over, or a fresh start after a
  // Hardcore death) is a blank slate. Not saved here.
  function currentRecord(playerId) {
    const stored = achievementRecords.get(playerId);
    return { stored, current: forRun(stored ?? emptyAchievementRecord(playerId), playerFacts.get(playerId)?.run ?? null) };
  }

  // Gives the XP owed, when the player is here to take it.
  function pay(record) {
    const { record: paid, xp } = takeOwedXp(record);
    if (xp > 0 && experience.give(record.playerId, xp)) {
      achievementRecords.save(paid);
      return paid;
    }
    return record;
  }

  // Records one piece of evidence. Returns the achievements it earned.
  function record(playerId, evidence) {
    if (!playerId || !evidence) {
      return [];
    }
    let fields = evidence;
    if (PLACED_KINDS.has(evidence.kind)) {
      const { position, dimensionId, ...rest } = evidence;
      fields = { ...rest, own: Boolean(position) && islandersAt(position, dimensionId).includes(playerId) };
    }
    const { stored, current } = currentRecord(playerId);
    const result = recordEvidence(current, fields, time.now());
    // Nothing to save: no change at all, or no change for a player with no record yet.
    if (result.record === stored || (result.record === current && !stored)) {
      return [];
    }
    achievementRecords.save(result.record);
    if (result.earned.length) {
      const name = nameOf(playerId);
      for (const achievement of result.earned) {
        reporter.report({ event: 'achievement', name, id: achievement.id, title: achievement.name, medal: achievement.medal });
      }
      announcements.earned(playerId, result.earned);
      pay(result.record);
    }
    return result.earned;
  }

  return Object.freeze({
    record,

    // A player arrived: the first visit earns Taking Inventory; any XP still owed is paid.
    visit(playerId) {
      if (!record(playerId, { kind: Evidence.FIRST_VISIT }).length) {
        const stored = achievementRecords.get(playerId);
        if (stored) {
          pay(stored);
        }
      }
    },

    // An item entity appeared: a sapling counts for the islands it fell on.
    itemDropped({ itemId, position, dimensionId }) {
      if (SAPLINGS.has(itemId)) {
        for (const playerId of islandersAt(position, dimensionId)) {
          record(playerId, { kind: Evidence.SAPLING_DROP });
        }
      }
    },

    // A mob appeared. A baby is the nearest player's breeding; an iron golem or the wither counts
    // for everyone near. nearby() lists the players near it, nearest first.
    mobAppeared({ type, cause, position, dimensionId, nearby }) {
      if (cause === BORN) {
        const [breeder] = nearby();
        record(breeder, { kind: Evidence.BORN, type, position, dimensionId });
      } else if (MADE_CAUSES.has(cause) && MADE_MOBS.has(type)) {
        for (const playerId of nearby()) {
          record(playerId, { kind: Evidence.MADE, type });
        }
      }
    },

    recordPlayer(fact) {
      playerFacts.save(fact);
      if (fact.active && Number.isInteger(fact.run)) {
        record(fact.playerId, { kind: Evidence.RUN, run: fact.run });
      }
    },
    recordIsland: fact => claims.save(fact),
    recordTeam(fact) {
      rosters.save(fact);
      if (fact.members.length) {
        for (const playerId of [fact.ownerId, ...fact.members.map(member => member.playerId)]) {
          record(playerId, { kind: Evidence.TEAM });
        }
      }
    },
    recordChallenges(fact) {
      const mode = playerFacts.get(fact.playerId)?.mode ?? null;
      record(fact.playerId, { kind: Evidence.CHALLENGES, completed: fact.completed.length, ranks: [...fact.ranks], mode });
    },
    recordMilestones(fact) {
      milestoneFacts.save(fact);
      record(fact.playerId, { kind: Evidence.MILESTONES, islands: islandsReached(fact.milestones) });
    },
    recordGenerator: fact => record(fact.playerId, { kind: Evidence.GENERATOR, event: fact.event, tier: fact.tier }),
    recordExpedition: fact => record(fact.playerId, { kind: Evidence.EXPEDITION, event: fact.event, expeditionId: fact.expeditionId }),

    // The Achievements page: each group with its entries, this run's milestones, and the XP.
    overview(playerId) {
      const stored = currentRecord(playerId).current;
      const groups = ACHIEVEMENT_GROUPS.map(group => {
        const achievements = achievementsIn(group.id);
        return Object.freeze({
          id: group.id,
          name: group.name,
          earned: earnedCount(stored, achievements),
          total: achievements.length,
          entries: Object.freeze(achievements.map(achievement => entryOf(stored, achievement))),
        });
      });
      const milestones = (milestoneFacts.get(playerId)?.milestones ?? []).map(id => Object.freeze({ id, title: milestoneTitle(id) }));
      return Object.freeze({
        groups: Object.freeze(groups),
        earned: groups.reduce((sum, group) => sum + group.earned, 0),
        total: groups.reduce((sum, group) => sum + group.total, 0),
        golds: groups.flatMap(group => group.entries).filter(entry => entry.earned && entry.medal === Medal.GOLD).length,
        xpPaid: stored.xpPaid,
        xpOwed: stored.xpOwed,
        milestones: Object.freeze(milestones),
      });
    },
  });
}

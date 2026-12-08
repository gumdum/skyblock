// Saving display settings and awarding milestones.
import { withSettings, withMilestone, ProfileState, hardcoreDaysOf } from '../../../domain/players/player-profile.js';
import { earnedMilestones, islandAt, milestoneTitle } from '../../../domain/players/milestones.js';
import { DomainError } from '../../../domain/shared/errors/domain-error.js';
import { biomeIslandIds } from '../../../domain/ownership/archipelago.js';
import { islandsOf, centreOf } from '../../services/archipelago-geometry.js';
import { requirePorts } from '../../ports/ports.js';
import { MILESTONE_FACT_ROUTE, milestoneFactOf } from '../../ports/skyblock-companion-contract.js';

export function createPlayerSettings(ports) {
  requirePorts(ports, ['profiles']);
  const { profiles } = ports;

  function save(playerId, changes) {
    const profile = profiles.get(playerId);
    if (!profile) {
      throw new DomainError('no_profile', 'Join the server once before changing settings.');
    }
    const updated = withSettings(profile, changes);
    profiles.save(updated);
    return updated.settings;
  }

  return Object.freeze({ save });
}

export function createMilestoneTracker(ports) {
  requirePorts(ports, ['profiles', 'archipelagos', 'reporter']);
  const { profiles, archipelagos, reporter } = ports;
  const companionBus = ports.companionBus ?? null;

  // Returns the milestones newly earned on this check (already saved, reported, and published to
  // the companion add-ons).
  function check({ playerId, position, itemIds }) {
    let profile = profiles.get(playerId);
    if (!profile || profile.state !== ProfileState.ACTIVE) {
      return [];
    }
    const archipelago = archipelagos.get(profile.slot);
    const island = archipelago && position ? islandAt(position, centreOf(archipelago), islandsOf(archipelago)) : null;
    const hardcoreDays = hardcoreDaysOf(profile);
    const earned = earnedMilestones({
      held: profile.milestones,
      standingOnThemeId: island?.themeId ?? null,
      itemIds,
      hardcoreDays,
      ...(archipelago ? { islandThemeIds: biomeIslandIds(archipelago) } : {}),
    });
    if (!earned.length) {
      return [];
    }
    for (const id of earned) {
      profile = withMilestone(profile, id).profile;
    }
    profiles.save(profile);
    const fact = milestoneFactOf(profile);
    if (fact) {
      companionBus?.publish(MILESTONE_FACT_ROUTE, fact);
    }
    const results = earned.map(id => ({ id, title: milestoneTitle(id) }));
    for (const milestone of results) {
      reporter.report({ event: 'milestone', name: profile.name, mode: profile.mode, id: milestone.id, title: milestone.title });
    }
    return results;
  }

  return Object.freeze({ check });
}

// Saving display settings and awarding milestones.
import { withSettings, withMilestone, ProfileState, daysSince } from '../../../domain/players/player-profile.js';
import { earnedMilestones, islandAt, milestoneTitle } from '../../../domain/players/milestones.js';
import { PlayMode } from '../../../domain/players/play-mode.js';
import { DomainError } from '../../../domain/shared/errors/domain-error.js';
import { islandsOf, centreOf } from '../../services/archipelago-geometry.js';
import { requirePorts } from '../../ports/ports.js';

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
  requirePorts(ports, ['profiles', 'archipelagos', 'clock', 'reporter']);
  const { profiles, archipelagos, clock, reporter } = ports;

  // Returns the milestones newly earned on this check (already saved and reported).
  function check({ playerId, position, itemIds }) {
    let profile = profiles.get(playerId);
    if (!profile || profile.state !== ProfileState.ACTIVE) {
      return [];
    }
    const archipelago = archipelagos.get(profile.slot);
    const island = archipelago && position ? islandAt(position, centreOf(archipelago), islandsOf(archipelago)) : null;
    const hardcoreDays = profile.mode === PlayMode.HARDCORE ? daysSince(profile.hardcoreSinceDay, clock.day()) : null;
    const earned = earnedMilestones({ held: profile.milestones, standingOnThemeId: island?.themeId ?? null, itemIds, hardcoreDays });
    if (!earned.length) {
      return [];
    }
    for (const id of earned) {
      profile = withMilestone(profile, id).profile;
    }
    profiles.save(profile);
    const results = earned.map(id => ({ id, title: milestoneTitle(id) }));
    for (const milestone of results) {
      reporter.report({ event: 'milestone', name: profile.name, mode: profile.mode, id: milestone.id, title: milestone.title });
    }
    return results;
  }

  return Object.freeze({ check });
}

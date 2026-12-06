// Mode changes (up only), deaths, and starting over by choice.
import { upgradeMode, islandDayOf, hardcoreDaysOf, ProfileState } from '../../../domain/players/player-profile.js';
import { PlayMode, DeathOutcome } from '../../../domain/players/play-mode.js';
import { resolveDeath, resolveStartOver } from '../../../domain/island-reset/retire-and-restart.js';
import { DomainError } from '../../../domain/shared/errors/domain-error.js';
import { requirePorts } from '../../ports/ports.js';

export function createPlayerMode(ports) {
  requirePorts(ports, ['profiles', 'archipelagos', 'clock', 'time', 'reporter']);
  const { profiles, archipelagos, clock, time, reporter } = ports;

  function goHardcore(playerId) {
    const profile = profiles.get(playerId);
    if (!profile) {
      throw new DomainError('no_active_run', 'You do not have an island yet.');
    }
    const upgraded = upgradeMode(profile, PlayMode.HARDCORE, clock.day());
    profiles.save(upgraded);
    reporter.report({ event: 'mode', name: upgraded.name, mode: PlayMode.HARDCORE, islandDay: islandDayOf(upgraded) });
    return upgraded;
  }

  // killer: who or what killed the player, in words ("a Zombie", or a player's name), if anything did.
  function died({ playerId, name, cause, killer, killerIsPlayer }) {
    const by = typeof killer === 'string' && killer ? { killer, killerIsPlayer: Boolean(killerIsPlayer) } : {};
    const profile = profiles.get(playerId);
    if (!profile || profile.state !== ProfileState.ACTIVE) {
      reporter.report({ event: 'death', name, cause, ...by, mode: null, outcome: DeathOutcome.RESPAWN_HOME });
      return { outcome: DeathOutcome.RESPAWN_HOME, profile };
    }
    const islandDay = islandDayOf(profile);
    const hardcoreDays = hardcoreDaysOf(profile);
    const archipelago = archipelagos.get(profile.slot);
    const result = resolveDeath(profile, archipelago, time.now());
    profiles.save(result.profile);
    if (result.archipelago && result.archipelago !== archipelago) {
      archipelagos.save(result.archipelago);
    }
    reporter.report({ event: 'death', name: profile.name || name, cause, ...by, mode: profile.mode, islandDay, hardcoreDays, outcome: result.outcome });
    return { outcome: result.outcome, profile: result.profile, islandDay, hardcoreDays };
  }

  // Retires the player's islands and sends them back to choose a mode for a brand-new run.
  function startOver(playerId) {
    const profile = profiles.get(playerId);
    if (!profile) {
      throw new DomainError('no_active_run', 'You do not have islands to start over from.');
    }
    const archipelago = profile.slot === null ? null : archipelagos.get(profile.slot);
    const result = resolveStartOver(profile, archipelago, time.now());
    profiles.save(result.profile);
    if (result.archipelago && result.archipelago !== archipelago) {
      archipelagos.save(result.archipelago);
    }
    reporter.report({ event: 'start_over', name: profile.name, mode: profile.mode, islandDay: islandDayOf(profile) });
    return { profile: result.profile, retiredSlot: result.retiredSlot };
  }

  return Object.freeze({ goHardcore, died, startOver });
}

// Counting a run's days by time played (Gumdum, 2026-12-06): every look at the clock adds the
// world time since the last look to each player who was online for both, and nobody else.
import { countedPlay, withPlayed, withEstimatedDays, islandDayOf, hardcoreDaysOf, ProfileState } from '../../../domain/players/player-profile.js';
import { DomainError } from '../../../domain/shared/errors/domain-error.js';
import { requirePorts } from '../../ports/ports.js';

export function createPlayTime(ports) {
  requirePorts(ports, ['profiles', 'archipelagos', 'clock']);
  const { profiles, archipelagos, clock } = ports;
  const lastLook = new Map(); // playerId -> world day at the last look while they were online

  // `onlineIds`: the players on the server now. Returns how many profiles gained time.
  function tick(onlineIds) {
    const day = clock.day();
    const online = new Set(onlineIds);
    for (const playerId of [...lastLook.keys()]) {
      if (!online.has(playerId)) {
        lastLook.delete(playerId);
      }
    }
    let counted = 0;
    for (const playerId of online) {
      const previous = lastLook.get(playerId);
      lastLook.set(playerId, day);
      if (!Number.isFinite(previous) || !(day > previous)) {
        continue;
      }
      const profile = profiles.get(playerId);
      if (profile?.state !== ProfileState.ACTIVE) {
        continue;
      }
      // A night the player already slept through alone is not counted again.
      const played = countedPlay(profile, previous, day);
      if (!(played > 0)) {
        continue;
      }
      profiles.save(withPlayed(profile, played));
      counted += 1;
    }
    return counted;
  }

  // The players with islands now, by their islands' owner records.
  function activeRuns() {
    const runs = [];
    for (const archipelago of archipelagos.all()) {
      const profile = archipelago.retired ? null : profiles.get(archipelago.ownerId);
      if (profile?.state === ProfileState.ACTIVE && profile.slot === archipelago.slot) {
        runs.push({ playerId: profile.playerId, name: profile.name || archipelago.ownerName, mode: profile.mode, playedDays: profile.playedDays, islandDay: islandDayOf(profile), hardcoreDays: hardcoreDaysOf(profile) });
      }
    }
    return runs;
  }

  // Operator: sets one player's run days (and Hardcore days) from an estimate, found by name.
  function setDays({ name, runDays, hardcoreDays }) {
    const matches = activeRuns().filter(run => run.name.toLowerCase() === String(name).trim().toLowerCase());
    if (matches.length !== 1) {
      throw new DomainError('unknown_player', `No single active islander named ${name}.`);
    }
    const updated = withEstimatedDays(profiles.get(matches[0].playerId), { runDays, hardcoreDays });
    profiles.save(updated);
    return { name: matches[0].name, islandDay: islandDayOf(updated), hardcoreDays: hardcoreDaysOf(updated) };
  }

  return Object.freeze({ tick, activeRuns, setDays });
}

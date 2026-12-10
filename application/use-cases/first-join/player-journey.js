// Use cases around a player's arrival and their run: arriving, starting an archipelago,
// going home, and a status summary for the Realm Book.
import { createArchipelago, isHomeBuilt, builtCount, biomeIslandIds } from '../../../domain/ownership/archipelago.js';
import { newProfile, normalizeProfile, ProfileState, startRun, islandDayOf, hardcoreDaysOf } from '../../../domain/players/player-profile.js';
import { PlayMode } from '../../../domain/players/play-mode.js';
import { deriveSeed } from '../../../domain/shared/value-objects/seeded-random.js';
import { DomainError } from '../../../domain/shared/errors/domain-error.js';
import { homeSpawnOf } from '../../services/archipelago-geometry.js';
import { requirePorts } from '../../ports/ports.js';

export const ArrivalAction = Object.freeze({
  CHOOSE_MODE: 'choose_mode',   // no run yet: show the mode choice
  WAIT_FOR_HOME: 'wait_for_home', // run started, home island still being built
  GO_HOME: 'go_home',           // home is ready and the player is still in the lobby
  NONE: 'none',
});

export const LOBBY_RADIUS = 48;

export function createPlayerJourney(ports, { worldSalt = 'gumdum-skyblock' } = {}) {
  requirePorts(ports, ['profiles', 'archipelagos', 'slots', 'clock', 'reporter']);
  const { profiles, archipelagos, slots, clock, reporter } = ports;

  function loadOrCreate(playerId, name) {
    const stored = profiles.get(playerId);
    if (stored) {
      if (name && stored.name !== name) {
        const renamed = normalizeProfile({ ...stored, name });
        profiles.save(renamed);
        return renamed;
      }
      return stored;
    }
    const created = newProfile({ playerId, name });
    profiles.save(created);
    return created;
  }

  function arrive({ playerId, name, position }) {
    const profile = loadOrCreate(playerId, name);
    if (profile.state !== ProfileState.ACTIVE) {
      return { action: ArrivalAction.CHOOSE_MODE, profile };
    }
    const archipelago = archipelagos.get(profile.slot);
    if (!archipelago || !isHomeBuilt(archipelago)) {
      return { action: ArrivalAction.WAIT_FOR_HOME, profile };
    }
    const inLobby = position && Math.hypot(position.x, position.z) <= LOBBY_RADIUS;
    if (inLobby) {
      return { action: ArrivalAction.GO_HOME, profile, slot: archipelago.slot, spawn: homeSpawnOf(archipelago) };
    }
    return { action: ArrivalAction.NONE, profile };
  }

  // `announce: false` is for operator test builds, which must never reach Discord.
  function start({ playerId, name, mode, announce = true }) {
    if (mode !== PlayMode.SURVIVAL && mode !== PlayMode.HARDCORE) {
      throw new DomainError('unknown_mode', `Unknown play mode: ${mode}`);
    }
    const profile = loadOrCreate(playerId, name);
    if (profile.state === ProfileState.ACTIVE) {
      throw new DomainError('run_already_active', 'You already have an island.');
    }
    const day = clock.day();
    const slot = slots.allocate();
    const seed = deriveSeed(worldSalt, slot, playerId, profile.runs + 1);
    const archipelago = createArchipelago({ slot, ownerId: playerId, ownerName: profile.name, seed, createdDay: day });
    archipelagos.save(archipelago);
    const started = startRun(profile, { slot, mode, day });
    profiles.save(started);
    if (announce) {
      reporter.report({ event: 'run_start', name: started.name, mode, run: started.runs });
    }
    return { profile: started, archipelago };
  }

  // Survival players can return home from anywhere; Hardcore players have to walk. Where exactly
  // they land is the home pad's business (application/use-cases/home-pad/home-landing.js).
  function homeFor(playerId) {
    const profile = profiles.get(playerId);
    if (!profile || profile.state !== ProfileState.ACTIVE) {
      throw new DomainError('no_active_run', 'You do not have an island yet. Open the Realm Book to start one.');
    }
    if (profile.mode === PlayMode.HARDCORE) {
      throw new DomainError('hardcore_no_teleport', 'Hardcore islanders find their own way home.');
    }
    const archipelago = archipelagos.get(profile.slot);
    if (!archipelago || !isHomeBuilt(archipelago)) {
      throw new DomainError('home_not_ready', 'Your home island is still being built.');
    }
    return Object.freeze({ slot: archipelago.slot, spawn: homeSpawnOf(archipelago) });
  }

  function status(playerId) {
    const profile = profiles.get(playerId);
    if (!profile || profile.state !== ProfileState.ACTIVE) {
      return { active: false, profile };
    }
    const archipelago = archipelagos.get(profile.slot);
    return {
      active: true,
      profile,
      mode: profile.mode,
      islandDay: islandDayOf(profile),
      hardcoreDays: hardcoreDaysOf(profile),
      built: archipelago ? builtCount(archipelago) : 0,
      total: archipelago ? archipelago.islands.length : 0,
      biomeIslands: archipelago ? biomeIslandIds(archipelago) : [],
      milestones: profile.milestones.length,
    };
  }

  return Object.freeze({ arrive, start, homeFor, status });
}

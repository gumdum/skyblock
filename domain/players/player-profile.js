// A Skyblock player: their current run (archipelago slot and mode), settings, and history.
import { changeMode, deathOutcome, DeathOutcome, isPlayMode, PlayMode } from './play-mode.js';
import { normalizeSettings } from './player-settings.js';
import { DomainError } from '../shared/errors/domain-error.js';

export const ProfileState = Object.freeze({ NEEDS_START: 'needs_start', ACTIVE: 'active' });
// Start Over can be used once per this long (real time), so fresh islands cannot be farmed.
export const START_OVER_COOLDOWN_MS = 24 * 60 * 60 * 1000;

export function newProfile({ playerId, name }) {
  return normalizeProfile({ playerId, name, state: ProfileState.NEEDS_START, runs: 0 });
}

export function normalizeProfile(source) {
  const input = source && typeof source === 'object' ? source : {};
  const playerId = String(input.playerId ?? '').trim();
  if (!playerId) {
    throw new DomainError('missing_player_id', 'A profile needs a player id.');
  }
  const active = input.state === ProfileState.ACTIVE && Number.isInteger(input.slot);
  return Object.freeze({
    playerId,
    name: String(input.name ?? '').trim(),
    state: active ? ProfileState.ACTIVE : ProfileState.NEEDS_START,
    slot: active ? input.slot : null,
    mode: active && isPlayMode(input.mode) ? input.mode : null,
    runStartedDay: active && Number.isFinite(input.runStartedDay) ? input.runStartedDay : null,
    hardcoreSinceDay: active && Number.isFinite(input.hardcoreSinceDay) ? input.hardcoreSinceDay : null,
    runs: Number.isInteger(input.runs) && input.runs >= 0 ? input.runs : 0,
    hardcoreDeaths: Number.isInteger(input.hardcoreDeaths) && input.hardcoreDeaths >= 0 ? input.hardcoreDeaths : 0,
    startOvers: Number.isInteger(input.startOvers) && input.startOvers >= 0 ? input.startOvers : 0,
    lastStartOverAt: Number.isFinite(input.lastStartOverAt) ? input.lastStartOverAt : null,
    milestones: Array.isArray(input.milestones) ? [...new Set(input.milestones.map(String))] : [],
    settings: normalizeSettings(input.settings),
  });
}

export function startRun(profile, { slot, mode, day }) {
  if (profile.state === ProfileState.ACTIVE) {
    throw new DomainError('run_already_active', 'This player already has islands.');
  }
  if (!isPlayMode(mode)) {
    throw new DomainError('unknown_mode', `Unknown play mode: ${mode}`);
  }
  return normalizeProfile({
    ...profile,
    state: ProfileState.ACTIVE,
    slot,
    mode,
    runStartedDay: day,
    hardcoreSinceDay: mode === PlayMode.HARDCORE ? day : null,
    runs: profile.runs + 1,
    // Milestones belong to the run; a fresh archipelago starts a fresh set.
    milestones: [],
  });
}

export function upgradeMode(profile, to, day) {
  if (profile.state !== ProfileState.ACTIVE) {
    throw new DomainError('no_active_run', 'Start an island before choosing a mode.');
  }
  const mode = changeMode(profile.mode, to);
  return normalizeProfile({ ...profile, mode, hardcoreSinceDay: mode === PlayMode.HARDCORE ? day : profile.hardcoreSinceDay });
}

// Applies a death. Hardcore ends the run; Survival keeps it.
export function applyDeath(profile) {
  if (profile.state !== ProfileState.ACTIVE) {
    return { profile, outcome: DeathOutcome.RESPAWN_HOME, retiredSlot: null };
  }
  const outcome = deathOutcome(profile.mode);
  if (outcome === DeathOutcome.RESPAWN_HOME) {
    return { profile, outcome, retiredSlot: null };
  }
  return {
    outcome,
    retiredSlot: profile.slot,
    profile: normalizeProfile({ ...profile, state: ProfileState.NEEDS_START, hardcoreDeaths: profile.hardcoreDeaths + 1 }),
  };
}

// When Start Over is next allowed (real time, ms); null when it is allowed now.
export function startOverAvailableAt(profile, now) {
  if (profile.lastStartOverAt === null) {
    return null;
  }
  const at = profile.lastStartOverAt + START_OVER_COOLDOWN_MS;
  return now >= at ? null : at;
}

// Gives up the current islands by choice, in either mode. The islands are retired like after a
// Hardcore death and the player picks a mode again for a brand-new run.
export function startOver(profile, now) {
  if (profile.state !== ProfileState.ACTIVE) {
    throw new DomainError('no_active_run', 'You do not have islands to start over from.');
  }
  const availableAt = startOverAvailableAt(profile, now);
  if (availableAt !== null) {
    const hours = Math.max(1, Math.ceil((availableAt - now) / (60 * 60 * 1000)));
    throw new DomainError('start_over_cooldown', `You can start over once a day. Try again in about ${hours} hour${hours === 1 ? '' : 's'}.`);
  }
  return {
    retiredSlot: profile.slot,
    profile: normalizeProfile({
      ...profile,
      state: ProfileState.NEEDS_START,
      startOvers: profile.startOvers + 1,
      lastStartOverAt: now,
    }),
  };
}

export function withSettings(profile, settings) {
  return normalizeProfile({ ...profile, settings: { ...profile.settings, ...settings } });
}

export function withMilestone(profile, milestoneId) {
  if (profile.milestones.includes(milestoneId)) {
    return { profile, isNew: false };
  }
  return { profile: normalizeProfile({ ...profile, milestones: [...profile.milestones, milestoneId] }), isNew: true };
}

// Whole in-game days since a start day; day 1 is the day the run began.
export function daysSince(startDay, currentDay) {
  if (!Number.isFinite(startDay) || !Number.isFinite(currentDay)) {
    return null;
  }
  return Math.max(1, Math.floor(currentDay) - Math.floor(startDay) + 1);
}

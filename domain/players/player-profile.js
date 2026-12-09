// A Skyblock player: their current run (archipelago slot and mode), settings, and history.
// A run's days are the in-game days its player has been online for (Gumdum, 2026-12-06: the island
// day kept counting while nobody played): `playedDays` grows only while they are on the server,
// and `hardcoreSincePlayed` is where it stood when Hardcore began. `runStartedDay` and
// `hardcoreSinceDay` keep the world day each began, for the record. `restedUntil` is the world day
// (a morning) up to which a night the player slept is already counted (see withNightSlept).
// For the website's score sheets (Gumdum, 2026-12-09) a profile also keeps the mode and day count of
// the most recent run while the player is between runs (`lastMode`, `lastRunDays`), their longest
// Hardcore run ever (`bestHardcoreDays`, kept across deaths), and when they were last on the server
// (`lastSeenAt`, epoch ms).
import { changeMode, deathOutcome, DeathOutcome, isPlayMode, PlayMode } from './play-mode.js';
import { normalizeSettings } from './player-settings.js';
import { DomainError } from '../shared/errors/domain-error.js';

export const ProfileState = Object.freeze({ NEEDS_START: 'needs_start', ACTIVE: 'active' });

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
  const mode = active && isPlayMode(input.mode) ? input.mode : null;
  const count = value => (Number.isInteger(value) && value >= 0 ? value : 0);
  return Object.freeze({
    playerId,
    name: String(input.name ?? '').trim(),
    state: active ? ProfileState.ACTIVE : ProfileState.NEEDS_START,
    slot: active ? input.slot : null,
    mode,
    lastMode: mode ?? (isPlayMode(input.lastMode) ? input.lastMode : null),
    lastRunDays: count(input.lastRunDays),
    bestHardcoreDays: count(input.bestHardcoreDays),
    lastSeenAt: Number.isFinite(input.lastSeenAt) && input.lastSeenAt > 0 ? input.lastSeenAt : null,
    runStartedDay: active && Number.isFinite(input.runStartedDay) ? input.runStartedDay : null,
    hardcoreSinceDay: active && Number.isFinite(input.hardcoreSinceDay) ? input.hardcoreSinceDay : null,
    playedDays: active && Number.isFinite(input.playedDays) && input.playedDays >= 0 ? input.playedDays : (active ? 0 : null),
    hardcoreSincePlayed: active && Number.isFinite(input.hardcoreSincePlayed) && input.hardcoreSincePlayed >= 0 ? input.hardcoreSincePlayed : null,
    restedUntil: active && Number.isFinite(input.restedUntil) ? input.restedUntil : null,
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
    playedDays: 0,
    hardcoreSincePlayed: mode === PlayMode.HARDCORE ? 0 : null,
    restedUntil: null,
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
  const turned = mode === PlayMode.HARDCORE && profile.mode !== PlayMode.HARDCORE;
  return normalizeProfile({
    ...profile,
    mode,
    hardcoreSinceDay: turned ? day : profile.hardcoreSinceDay,
    hardcoreSincePlayed: turned ? profile.playedDays : profile.hardcoreSincePlayed,
  });
}

// What a run leaves on the profile when it ends: its mode and days, and the best Hardcore run.
function runEnded(profile) {
  return { lastMode: profile.mode, lastRunDays: runDaysOf(profile), bestHardcoreDays: bestHardcoreDaysOf(profile) };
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
    profile: normalizeProfile({ ...profile, ...runEnded(profile), state: ProfileState.NEEDS_START, hardcoreDeaths: profile.hardcoreDeaths + 1 }),
  };
}

// Gives up the current islands by choice, in either mode. The islands are retired like after a
// Hardcore death and the player picks a mode again for a brand-new run. There is no limit on how
// often: Hardcore already lets a player begin again as often as they like (Gumdum, 2026-12-05).
export function startOver(profile, now) {
  if (profile.state !== ProfileState.ACTIVE) {
    throw new DomainError('no_active_run', 'You do not have islands to start over from.');
  }
  return {
    retiredSlot: profile.slot,
    profile: normalizeProfile({
      ...profile,
      ...runEnded(profile),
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

// The most one look at the clock may add to a player's days: a night slept through is a jump of
// about half a day, but a clock moved by a command must not hand out days nobody played.
export const MAX_PLAY_STEP_DAYS = 1;

// How much of the world's time between two looks counts as played (both looks with the player on).
export function playedBetween(fromDay, toDay) {
  if (!Number.isFinite(fromDay) || !Number.isFinite(toDay)) {
    return 0;
  }
  return Math.min(MAX_PLAY_STEP_DAYS, Math.max(0, toDay - fromDay));
}

// The world time between two looks that counts as played for this player: none of the night they
// have already slept through (up to `restedUntil`), so a slept night is never counted twice.
export function countedPlay(profile, fromDay, toDay) {
  const rested = Number.isFinite(profile?.restedUntil) ? profile.restedUntil : -Infinity;
  return playedBetween(Math.max(fromDay, rested), toDay);
}

// A night slept through, for this player alone or with the whole server (Gumdum, 2026-12-07: each
// player sleeps for themselves). Sleeping moves the run on to its next day: the day number at
// bedtime plus one, however much of that day was played. `morningDay` is the world day of the
// morning after that night; the rest of the night up to it is not counted again, and a second
// sleep the same night adds nothing. Returns the profile unchanged when there is nothing to add.
export function withNightSlept(profile, { bedtimePlayed, morningDay }) {
  if (profile?.state !== ProfileState.ACTIVE || !Number.isFinite(morningDay)) {
    return profile;
  }
  if (Number.isFinite(profile.restedUntil) && profile.restedUntil >= morningDay) {
    return profile;
  }
  const atBedtime = Number.isFinite(bedtimePlayed) && bedtimePlayed >= 0 ? bedtimePlayed : profile.playedDays;
  return normalizeProfile({
    ...profile,
    playedDays: Math.max(profile.playedDays, Math.floor(atBedtime) + 1),
    restedUntil: morningDay,
  });
}

export function withPlayed(profile, days) {
  if (profile.state !== ProfileState.ACTIVE || !(days > 0)) {
    return profile;
  }
  return normalizeProfile({ ...profile, playedDays: profile.playedDays + days });
}

// The run's day (day 1 is its first), counting only time played.
export function islandDayOf(profile) {
  return profile?.state === ProfileState.ACTIVE ? Math.floor(profile.playedDays) + 1 : null;
}

// Days played in Hardcore, the same way; null outside Hardcore.
export function hardcoreDaysOf(profile) {
  if (profile?.state !== ProfileState.ACTIVE || profile.mode !== PlayMode.HARDCORE) {
    return null;
  }
  return Math.floor(Math.max(0, profile.playedDays - (profile.hardcoreSincePlayed ?? 0))) + 1;
}

// The run's day count as the score sheet shows it: the island day, or for a Hardcore run the days
// survived. Between runs, the count the most recent run ended on.
export function runDaysOf(profile) {
  if (profile?.state !== ProfileState.ACTIVE) {
    return profile?.lastRunDays ?? 0;
  }
  return profile.mode === PlayMode.HARDCORE ? hardcoreDaysOf(profile) : islandDayOf(profile);
}

// The longest Hardcore run the player has had, the current one included; 0 if never Hardcore.
export function bestHardcoreDaysOf(profile) {
  return Math.max(profile?.bestHardcoreDays ?? 0, hardcoreDaysOf(profile) ?? 0);
}

// An operator entering a known best Hardcore run from before the game kept it.
export function withBestHardcoreDays(profile, days) {
  if (!Number.isInteger(days) || days < 0) {
    throw new DomainError('bad_days', 'Days must be a whole number of days, 0 or more.');
  }
  return normalizeProfile({ ...profile, bestHardcoreDays: days });
}

export function withLastSeen(profile, at) {
  return Number.isFinite(at) && at > 0 ? normalizeProfile({ ...profile, lastSeenAt: at }) : profile;
}

// An operator setting a run's days by hand: the estimate for runs from before days counted play
// (taken from the server's join and leave log). `hardcoreDays` defaults to the whole run.
export function withEstimatedDays(profile, { runDays, hardcoreDays }) {
  if (profile.state !== ProfileState.ACTIVE) {
    throw new DomainError('no_active_run', 'That player has no islands.');
  }
  if (!Number.isFinite(runDays) || runDays < 0) {
    throw new DomainError('bad_days', 'Days must be a number of days, 0 or more.');
  }
  const hardcore = profile.mode === PlayMode.HARDCORE
    ? Math.max(0, runDays - Math.min(runDays, Number.isFinite(hardcoreDays) && hardcoreDays >= 0 ? hardcoreDays : runDays))
    : null;
  return normalizeProfile({ ...profile, playedDays: runDays, hardcoreSincePlayed: hardcore });
}

// Whole in-game days since a start day; day 1 is the day the run began.
export function daysSince(startDay, currentDay) {
  if (!Number.isFinite(startDay) || !Number.isFinite(currentDay)) {
    return null;
  }
  return Math.max(1, Math.floor(currentDay) - Math.floor(startDay) + 1);
}

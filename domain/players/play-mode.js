// Survival or Hardcore. Players may go up (Survival -> Hardcore) but never down.
import { DomainError } from '../shared/errors/domain-error.js';

export const PlayMode = Object.freeze({ SURVIVAL: 'survival', HARDCORE: 'hardcore' });
export const DeathOutcome = Object.freeze({ RESPAWN_HOME: 'respawn_home', RETIRE_AND_RESTART: 'retire_and_restart' });

const RANK = Object.freeze({ [PlayMode.SURVIVAL]: 0, [PlayMode.HARDCORE]: 1 });

export function isPlayMode(value) {
  return Object.prototype.hasOwnProperty.call(RANK, value);
}

export function canChangeMode(from, to) {
  return isPlayMode(from) && isPlayMode(to) && RANK[to] > RANK[from];
}

// Validates a mode change; returns the new mode or throws with a recognisable code.
export function changeMode(from, to) {
  if (!isPlayMode(to)) {
    throw new DomainError('unknown_mode', `Unknown play mode: ${to}`);
  }
  if (from === to) {
    throw new DomainError('mode_unchanged', `Already in ${to}.`);
  }
  if (!canChangeMode(from, to)) {
    throw new DomainError('mode_downgrade_forbidden', 'Hardcore is permanent for this island; there is no way back to Survival.');
  }
  return to;
}

export function deathOutcome(mode) {
  return mode === PlayMode.HARDCORE ? DeathOutcome.RETIRE_AND_RESTART : DeathOutcome.RESPAWN_HOME;
}

// Who may use which expedition copy (Gumdum, 2026-12-04).
//
//   * Each team has one copy of each expedition (see instance-pool.js). Any teammate may go in,
//     alone or together, any time.
//   * A player is bound for good to the first copy of each expedition they enter. Leaving a team
//     or Start Over never frees them; a Hardcore death does, and starts a new life.
//   * A bound player who leaves, or is removed from, the copy's team cannot go back in unless
//     they are invited back, and cannot use any other copy of that expedition.
//   * A player on more than one team chooses which team's copy to use, until they are bound.
//
// An explorer is one player's record: their life, their bindings (expedition id to square
// index), and whether they have turned off the warning shown before a first entry.
import { DomainError } from '../shared/errors/domain-error.js';

export function normalizeExplorer(source) {
  const input = source && typeof source === 'object' ? source : {};
  const playerId = String(input.playerId ?? '').trim();
  if (!playerId) {
    throw new DomainError('bad_explorer', 'An explorer needs a player.');
  }
  const bindings = {};
  if (input.bindings && typeof input.bindings === 'object') {
    for (const [expeditionId, index] of Object.entries(input.bindings)) {
      if (Number.isInteger(index) && index >= 0) {
        bindings[expeditionId] = index;
      }
    }
  }
  return Object.freeze({
    playerId,
    life: Number.isInteger(input.life) && input.life >= 0 ? input.life : 0,
    bindings: Object.freeze(bindings),
    skipWarning: input.skipWarning === true,
  });
}

export function boundIndex(explorer, expeditionId) {
  return Object.prototype.hasOwnProperty.call(explorer.bindings, expeditionId) ? explorer.bindings[expeditionId] : null;
}

export function bind(explorer, expeditionId, index) {
  const current = boundIndex(explorer, expeditionId);
  if (current === index) {
    return explorer;
  }
  if (current !== null) {
    throw new DomainError('bound_elsewhere', 'You are bound to a different copy of this expedition.');
  }
  return normalizeExplorer({ ...explorer, bindings: { ...explorer.bindings, [expeditionId]: index } });
}

// Forgets a binding whose copy no longer exists (only a failed or operator build is ever cleared).
export function unbind(explorer, expeditionId) {
  if (boundIndex(explorer, expeditionId) === null) {
    return explorer;
  }
  const bindings = { ...explorer.bindings };
  delete bindings[expeditionId];
  return normalizeExplorer({ ...explorer, bindings });
}

// Till death do you part: a Hardcore death frees every binding and starts a new life, so the
// player's own team gets fresh copies.
export function releaseOnHardcoreDeath(explorer) {
  return normalizeExplorer({ ...explorer, life: explorer.life + 1, bindings: {} });
}

export function withoutWarning(explorer) {
  return explorer.skipWarning ? explorer : normalizeExplorer({ ...explorer, skipWarning: true });
}

// Whether a player is on the team a copy belongs to: its owner, or a member or co-owner of the
// owner's roster.
export function isOnTeamOf(rosters, playerId, ownerId) {
  if (playerId === ownerId) {
    return true;
  }
  const roster = rosters.find(entry => entry.ownerId === ownerId);
  return Boolean(roster?.members.some(member => member.playerId === playerId));
}

// The teams whose copies a player may choose from: their own first, then every team they are on.
export function teamChoices(rosters, playerId, playerName = '') {
  const own = Object.freeze({ ownerId: playerId, ownerName: playerName, own: true });
  const others = rosters.filter(roster => roster.ownerId !== playerId && roster.members.some(member => member.playerId === playerId))
    .map(roster => Object.freeze({ ownerId: roster.ownerId, ownerName: roster.ownerName, own: false }));
  return [own, ...others];
}

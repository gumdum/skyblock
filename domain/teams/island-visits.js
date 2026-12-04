// Visiting rules: each owner's island is open (anyone may come) or closed (only its team), and an
// owner keeps a ban list. These settings belong to the owner, not to one archipelago, so they carry
// over to a fresh run after a Hardcore death (a warp does not: see island-warp.js).
import { DomainError } from '../shared/errors/domain-error.js';
import { TeamRole, isOnTeam, mayManage, roleOf } from '../protection/team-roster.js';

export const MAX_BANS = 32;

export const EntryDecision = Object.freeze({
  WELCOME: 'welcome', // open island, the team, the lobby, or nobody's square
  CLOSED: 'closed',   // a closed island and the visitor is not on its team
  BANNED: 'banned',   // the owner banned this visitor
});

// Whether keeping someone out (or a kick) may move them. Never a player in Creative or Spectator
// (operators looking around), never one who is falling (the lobby would save them from the void),
// and never a Hardcore player: Hardcore islanders find their own way, so a free trip to the lobby
// (and from there home) is not given. They still cannot build or open anything on the island.
export function mayBeMoved({ mode, onGround, exempt }) {
  return !exempt && onGround === true && mode !== 'hardcore';
}

export function emptyIslandSettings(ownerId) {
  return normalizeIslandSettings({ ownerId });
}

function normalizeWarp(warp) {
  if (!warp || !Number.isInteger(warp.slot) || warp.slot < 1 || !['x', 'y', 'z'].every(axis => Number.isFinite(warp[axis]))) {
    return null;
  }
  return Object.freeze({ slot: warp.slot, x: warp.x, y: warp.y, z: warp.z, yaw: Number.isFinite(warp.yaw) ? warp.yaw : 0 });
}

export function normalizeIslandSettings(source) {
  const input = source && typeof source === 'object' ? source : {};
  const ownerId = String(input.ownerId ?? '').trim();
  if (!ownerId) {
    throw new DomainError('missing_owner', 'Island settings need an owner.');
  }
  const seen = new Set();
  const bans = [];
  for (const entry of Array.isArray(input.bans) ? input.bans : []) {
    const playerId = String(entry?.playerId ?? '').trim();
    if (!playerId || playerId === ownerId || seen.has(playerId) || bans.length >= MAX_BANS) {
      continue;
    }
    seen.add(playerId);
    bans.push(Object.freeze({ playerId, name: String(entry.name ?? '').trim() || 'Unknown' }));
  }
  return Object.freeze({ ownerId, open: input.open !== false, warp: normalizeWarp(input.warp), bans: Object.freeze(bans) });
}

export const isBanned = (settings, playerId) => Boolean(settings?.bans.some(entry => entry.playerId === playerId));

// Where a player may stand. claim is main's archipelago fact for the square (or null), roster the
// owner's team, settings the owner's island settings (or null for defaults).
export function entryDecision({ playerId, claim, roster, settings }) {
  if (!claim || !claim.ownerId || claim.retired || claim.ownerId === playerId || isOnTeam(roster, playerId)) {
    return EntryDecision.WELCOME;
  }
  if (isBanned(settings, playerId)) {
    return EntryDecision.BANNED;
  }
  return settings && !settings.open ? EntryDecision.CLOSED : EntryDecision.WELCOME;
}

function requireManager(roster, actorId) {
  if (!mayManage(roleOf(roster, actorId))) {
    throw new DomainError('not_allowed', 'Only the owner and co-owners can do that.');
  }
}

// Kicking and banning are for visitors; someone on the team has to be removed from it first.
function requireVisitor(roster, playerId, name) {
  if (playerId === roster.ownerId || isOnTeam(roster, playerId)) {
    throw new DomainError('on_team', `${name || 'That player'} is on the team. Remove them from the team first.`);
  }
}

export function checkKick(roster, { actorId, playerId, name }) {
  requireManager(roster, actorId);
  requireVisitor(roster, playerId, name);
}

export function ban(settings, roster, { actorId, playerId, name }) {
  requireManager(roster, actorId);
  requireVisitor(roster, playerId, name);
  if (isBanned(settings, playerId)) {
    throw new DomainError('already_banned', `${name || 'That player'} is already banned.`);
  }
  if (settings.bans.length >= MAX_BANS) {
    throw new DomainError('ban_list_full', `You can ban up to ${MAX_BANS} players. Unban someone first.`);
  }
  return normalizeIslandSettings({ ...settings, bans: [...settings.bans, { playerId, name }] });
}

export function unban(settings, roster, { actorId, playerId }) {
  requireManager(roster, actorId);
  if (!isBanned(settings, playerId)) {
    throw new DomainError('not_banned', 'That player is not banned.');
  }
  return normalizeIslandSettings({ ...settings, bans: settings.bans.filter(entry => entry.playerId !== playerId) });
}

// Only the owner opens or closes their island.
export function setOpen(settings, roster, { actorId, open }) {
  if (roleOf(roster, actorId) !== TeamRole.OWNER) {
    throw new DomainError('not_allowed', 'Only the owner can open or close the island.');
  }
  return normalizeIslandSettings({ ...settings, open: Boolean(open) });
}

// A player the owner later lets onto the team is no longer banned.
export function liftBansForTeam(settings, roster) {
  const kept = settings.bans.filter(entry => !isOnTeam(roster, entry.playerId));
  return kept.length === settings.bans.length ? settings : normalizeIslandSettings({ ...settings, bans: kept });
}

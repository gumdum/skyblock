// The players an island owner trusts with their islands. The list belongs to the owner, not to
// one archipelago, so it carries over to a fresh run after a Hardcore death.
import { DomainError } from '../shared/errors/domain-error.js';

export const MAX_TRUSTED = 16;

export function emptyTrustList(ownerId) {
  return normalizeTrustList({ ownerId, trusted: [] });
}

export function normalizeTrustList(source) {
  const input = source && typeof source === 'object' ? source : {};
  const ownerId = String(input.ownerId ?? '').trim();
  if (!ownerId) {
    throw new DomainError('missing_owner', 'A trust list needs an owner.');
  }
  const seen = new Set();
  const trusted = [];
  for (const entry of Array.isArray(input.trusted) ? input.trusted : []) {
    const playerId = String(entry?.playerId ?? '').trim();
    if (!playerId || playerId === ownerId || seen.has(playerId) || trusted.length >= MAX_TRUSTED) {
      continue;
    }
    seen.add(playerId);
    trusted.push(Object.freeze({ playerId, name: String(entry.name ?? '').trim() || 'Unknown' }));
  }
  return Object.freeze({ ownerId, trusted: Object.freeze(trusted) });
}

export function trustedIds(list) {
  return list.trusted.map(entry => entry.playerId);
}

export function trustPlayer(list, { playerId, name }) {
  const id = String(playerId ?? '').trim();
  if (!id) {
    throw new DomainError('missing_player_id', 'Choose a player to trust.');
  }
  if (id === list.ownerId) {
    throw new DomainError('trust_self', 'You always have access to your own islands.');
  }
  if (list.trusted.some(entry => entry.playerId === id)) {
    throw new DomainError('already_trusted', `${name} is already trusted.`);
  }
  if (list.trusted.length >= MAX_TRUSTED) {
    throw new DomainError('trust_list_full', `You can trust up to ${MAX_TRUSTED} players. Remove someone first.`);
  }
  return normalizeTrustList({ ...list, trusted: [...list.trusted, { playerId: id, name }] });
}

export function untrustPlayer(list, playerId) {
  if (!list.trusted.some(entry => entry.playerId === playerId)) {
    throw new DomainError('not_trusted', 'That player is not on your trusted list.');
  }
  return normalizeTrustList({ ...list, trusted: list.trusted.filter(entry => entry.playerId !== playerId) });
}

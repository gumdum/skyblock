// Expedition instances: private copies of a structure, one per party, built in squares of their
// own far from every island. A square is free, building, open, or clearing. An open instance is
// cleared once nobody has been inside for EMPTY_MS, unless a party member logged out inside it
// within PARKED_MS (they will want to come back to it).
import { DomainError } from '../shared/errors/domain-error.js';

export const InstanceState = Object.freeze({ BUILDING: 'building', OPEN: 'open', CLEARING: 'clearing' });

// Squares sit in a row along z = INSTANCE_Z, INSTANCE_SPACING apart. Every number is a multiple of
// 16, so each square is whole chunks: 9 x 9 chunks, under Bedrock's 100-chunk ticking-area limit.
export const INSTANCE_Z = -200000;
export const INSTANCE_SPACING = 512;
export const INSTANCE_SIZE = 144;
export const INSTANCE_FLOOR_Y = 0;
export const INSTANCE_CEILING_Y = 127;
export const MAX_OPEN = 16;
export const EMPTY_MS = 5 * 60 * 1000;
export const PARKED_MS = 24 * 60 * 60 * 1000;
const MAX_INDEX = 4096;

export function instanceArea(index) {
  const x = index * INSTANCE_SPACING;
  return Object.freeze({
    min: Object.freeze({ x, y: INSTANCE_FLOOR_Y, z: INSTANCE_Z }),
    max: Object.freeze({ x: x + INSTANCE_SIZE - 1, y: INSTANCE_CEILING_Y, z: INSTANCE_Z + INSTANCE_SIZE - 1 }),
  });
}

// The middle of a square at ground level; every blueprint is laid out around it.
export function instanceCentre(index) {
  const { min } = instanceArea(index);
  return Object.freeze({ x: min.x + INSTANCE_SIZE / 2, y: 64, z: min.z + INSTANCE_SIZE / 2 });
}

// The square a position is in, or null. Only the overworld has squares.
export function instanceIndexAt(position, dimensionId) {
  if (dimensionId !== 'minecraft:overworld' || !position) {
    return null;
  }
  const z = Math.floor(position.z) - INSTANCE_Z;
  const x = Math.floor(position.x);
  if (z < 0 || z >= INSTANCE_SIZE || x < 0) {
    return null;
  }
  const index = Math.floor(x / INSTANCE_SPACING);
  return x - index * INSTANCE_SPACING < INSTANCE_SIZE && index < MAX_INDEX ? index : null;
}

export function normalizeInstance(source) {
  const input = source && typeof source === 'object' ? source : {};
  if (!Number.isInteger(input.index) || input.index < 0 || input.index >= MAX_INDEX) {
    throw new DomainError('bad_instance', 'An instance needs a square number.');
  }
  const ownerId = String(input.ownerId ?? '').trim();
  const expeditionId = String(input.expeditionId ?? '').trim();
  if (!ownerId || !expeditionId) {
    throw new DomainError('bad_instance', 'An instance needs an owner and an expedition.');
  }
  const state = Object.values(InstanceState).includes(input.state) ? input.state : InstanceState.CLEARING;
  const parked = Array.isArray(input.parked)
    ? input.parked.filter(entry => entry && String(entry.playerId ?? '').trim() && Number.isFinite(entry.since))
      .map(entry => Object.freeze({ playerId: String(entry.playerId).trim(), since: entry.since }))
    : [];
  const extra = input.extraBounds?.min && input.extraBounds?.max ? input.extraBounds : null;
  return Object.freeze({
    index: input.index,
    expeditionId,
    ownerId,
    ownerName: String(input.ownerName ?? '').trim(),
    seed: Number.isInteger(input.seed) ? input.seed : 0,
    state,
    createdAt: Number.isFinite(input.createdAt) ? input.createdAt : 0,
    emptySince: Number.isFinite(input.emptySince) ? input.emptySince : null,
    parked: Object.freeze(parked),
    // What a placed Bedrock structure reported, when it reached past the square.
    extraBounds: extra ? Object.freeze({ min: Object.freeze({ ...extra.min }), max: Object.freeze({ ...extra.max }) }) : null,
  });
}

const isLive = instance => instance.state !== InstanceState.CLEARING;

export function ownedBy(instances, ownerId) {
  return instances.find(instance => instance.ownerId === ownerId && isLive(instance)) ?? null;
}

// A new instance in the lowest free square. One live instance per owner.
export function openInstance(instances, { expeditionId, ownerId, ownerName, seed, now }) {
  const mine = ownedBy(instances, ownerId);
  if (mine) {
    throw new DomainError('already_open', 'You already have an expedition going. Leave it empty for a few minutes, or end it from the Realm Book.');
  }
  if (instances.filter(isLive).length >= MAX_OPEN) {
    throw new DomainError('pool_full', 'Every expedition space is in use. Try again in a few minutes.');
  }
  const used = new Set(instances.map(instance => instance.index));
  let index = 0;
  while (used.has(index)) {
    index += 1;
  }
  return normalizeInstance({ index, expeditionId, ownerId, ownerName, seed, state: InstanceState.BUILDING, createdAt: now, emptySince: now });
}

export function markOpen(instance, now) {
  return normalizeInstance({ ...instance, state: InstanceState.OPEN, emptySince: now });
}

export function startClearing(instance) {
  return normalizeInstance({ ...instance, state: InstanceState.CLEARING });
}

export function withExtraBounds(instance, bounds) {
  if (!bounds) {
    return instance;
  }
  const area = instanceArea(instance.index);
  const reaches = ['x', 'y', 'z'].some(axis => bounds.min[axis] < area.min[axis] || bounds.max[axis] > area.max[axis]);
  if (!reaches) {
    return instance;
  }
  const previous = instance.extraBounds;
  const min = {};
  const max = {};
  for (const axis of ['x', 'y', 'z']) {
    min[axis] = Math.min(bounds.min[axis], previous?.min[axis] ?? Infinity);
    max[axis] = Math.max(bounds.max[axis], previous?.max[axis] ?? -Infinity);
  }
  return normalizeInstance({ ...instance, extraBounds: { min, max } });
}

// Records whether anyone is inside right now. Unchanged instances come back as the same object.
export function noteOccupancy(instance, { occupied, now }) {
  if (occupied && instance.emptySince !== null) {
    return normalizeInstance({ ...instance, emptySince: null });
  }
  if (!occupied && instance.emptySince === null) {
    return normalizeInstance({ ...instance, emptySince: now });
  }
  return instance;
}

export function park(instance, playerId, now) {
  const parked = instance.parked.filter(entry => entry.playerId !== playerId);
  return normalizeInstance({ ...instance, parked: [...parked, { playerId, since: now }] });
}

export function unpark(instance, playerId) {
  if (!instance.parked.some(entry => entry.playerId === playerId)) {
    return instance;
  }
  return normalizeInstance({ ...instance, parked: instance.parked.filter(entry => entry.playerId !== playerId) });
}

export function isDueForClearing(instance, now) {
  if (instance.state !== InstanceState.OPEN || instance.emptySince === null || now - instance.emptySince < EMPTY_MS) {
    return false;
  }
  return !instance.parked.some(entry => now - entry.since < PARKED_MS);
}

// Teammates in either direction share expeditions: the player is on the owner's team, or the
// owner is on the player's team.
export function mayJoin(instance, playerId, rosters) {
  if (instance.ownerId === playerId) {
    return true;
  }
  const onTeamOf = (ownerId, memberId) => rosters.some(roster => roster.ownerId === ownerId && roster.members.some(member => member.playerId === memberId));
  return onTeamOf(instance.ownerId, playerId) || onTeamOf(playerId, instance.ownerId);
}

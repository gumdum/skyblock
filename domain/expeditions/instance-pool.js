// Expedition copies: private copies of a structure, built in squares of their own far from every
// island. A square is free, building, open, or clearing.
//
// Permanent copies (Gumdum, 2026-12-04): each team has one copy of each expedition, built once and
// never cleared, so it stays exactly as players leave it. A copy belongs to its team owner's
// current life: a Hardcore death starts a new life (see expedition-bindings.js), so the owner's
// next copies are fresh while teammates bound to the old ones keep them. Only the operator's test
// copies are still cleared once nobody has been inside for EMPTY_MS.
import { DomainError } from '../shared/errors/domain-error.js';

export const InstanceState = Object.freeze({ BUILDING: 'building', OPEN: 'open', CLEARING: 'clearing' });

// Squares sit in a row along z = INSTANCE_Z, INSTANCE_SPACING apart. Every number is a multiple of
// 16, so each square is whole chunks: 9 x 9 chunks, under Bedrock's 100-chunk ticking-area limit.
export const INSTANCE_Z = -200000;
export const INSTANCE_SPACING = 512;
export const INSTANCE_SIZE = 144;
export const INSTANCE_FLOOR_Y = 0;
export const INSTANCE_CEILING_Y = 127;
export const EMPTY_MS = 5 * 60 * 1000;
const MAX_INDEX = 4096;
// Which blueprints built a copy. 2 (0.2.0): bedrock ground. A copy from an older revision that
// nobody is bound to is cleared at startup, so no kept copy gives away dirt, grass, or stone.
export const COPY_REVISION = 2;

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
  const extra = input.extraBounds?.min && input.extraBounds?.max ? input.extraBounds : null;
  return Object.freeze({
    index: input.index,
    expeditionId,
    ownerId,
    ownerName: String(input.ownerName ?? '').trim(),
    // The owner's life when it was built (copies from before 0.2.0 have none: life 0).
    life: Number.isInteger(input.life) && input.life >= 0 ? input.life : 0,
    // Who started it: told when it is ready.
    startedBy: String(input.startedBy ?? '').trim() || ownerId,
    revision: Number.isInteger(input.revision) && input.revision >= 1 ? input.revision : 1,
    // Which design of its expedition built it (the catalog's `design`; copies from before designs
    // were counted are design 1).
    design: Number.isInteger(input.design) && input.design >= 1 ? input.design : 1,
    seed: Number.isInteger(input.seed) ? input.seed : 0,
    state,
    createdAt: Number.isFinite(input.createdAt) ? input.createdAt : 0,
    emptySince: Number.isFinite(input.emptySince) ? input.emptySince : null,
    // What a placed Bedrock structure reported, when it reached past the square.
    extraBounds: extra ? Object.freeze({ min: Object.freeze({ ...extra.min }), max: Object.freeze({ ...extra.max }) }) : null,
  });
}

const isLive = instance => instance.state !== InstanceState.CLEARING;

// A team's copy of an expedition for the owner's given life, built or being built, or null.
export function teamCopy(instances, { ownerId, expeditionId, life }) {
  return instances.find(instance => isLive(instance) && instance.ownerId === ownerId
    && instance.expeditionId === expeditionId && instance.life === life) ?? null;
}

// A new copy in the lowest free square. One per team, expedition, and owner's life.
export function openInstance(instances, { expeditionId, ownerId, ownerName, life = 0, startedBy, seed, now, design = 1 }) {
  if (teamCopy(instances, { ownerId, expeditionId, life })) {
    throw new DomainError('already_built', 'Your team already has this expedition.');
  }
  const used = new Set(instances.map(instance => instance.index));
  let index = 0;
  while (used.has(index)) {
    index += 1;
  }
  if (index >= MAX_INDEX) {
    throw new DomainError('pool_full', 'There is no room for another expedition on this server.');
  }
  return normalizeInstance({ index, expeditionId, ownerId, ownerName, life, startedBy, revision: COPY_REVISION, design, seed, state: InstanceState.BUILDING, createdAt: now, emptySince: now });
}

// Whether a copy was built from an older design of its expedition than the catalog's now (Gumdum,
// 2026-12-07: once the expeditions copy the game's own structures exactly, every copy but the
// Village's is rebuilt, so every team's next trip builds the exact one).
export function isOutdatedDesign(instance, expedition) {
  return Boolean(expedition) && instance.design < (expedition.design ?? 1);
}

export function markOpen(instance, now) {
  return normalizeInstance({ ...instance, state: InstanceState.OPEN, emptySince: now });
}

// An operator may clear a player's copy (Gumdum, 2026-12-06: to rebuild his Mineshaft with newer
// blueprints) only while it stands open with nobody in it. `occupied`: someone is in its square now.
export function checkOperatorMayClear(instance, { occupied }) {
  if (instance.state !== InstanceState.OPEN) {
    throw new DomainError('not_open', 'That copy is not open.');
  }
  if (occupied) {
    throw new DomainError('occupied', 'Someone is in that copy; clear it once it is empty.');
  }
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

// Only for the operator's test copies: due once nobody has been inside for EMPTY_MS.
export function isDueForClearing(instance, now) {
  return instance.state === InstanceState.OPEN && instance.emptySince !== null && now - instance.emptySince >= EMPTY_MS;
}

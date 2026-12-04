// A player's private waypoints: up to MAX_WAYPOINTS named spots, at most one of them tracked,
// and a tracker switch the player can turn off without losing their spots. Waypoints belong to
// the run: a fresh start after a Hardcore death begins with an empty book.
import { DomainError } from '../shared/errors/domain-error.js';

export const MAX_WAYPOINTS = 10;
export const NAME_MAX_LENGTH = 24;
export const DIMENSIONS = Object.freeze(['minecraft:overworld', 'minecraft:nether', 'minecraft:the_end']);

export function cleanWaypointName(name) {
  const cleaned = String(name ?? '').replace(/§./g, '').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX_LENGTH).trim();
  if (!cleaned) {
    throw new DomainError('empty_name', 'Give the waypoint a name.');
  }
  return cleaned;
}

function normalizeWaypoint(source) {
  const id = Number(source?.id);
  const [x, y, z] = ['x', 'y', 'z'].map(axis => Math.floor(Number(source?.[axis])));
  if (!Number.isInteger(id) || id < 1 || ![x, y, z].every(Number.isFinite) || !DIMENSIONS.includes(source?.dimension)) {
    return null;
  }
  let name;
  try {
    name = cleanWaypointName(source.name);
  } catch {
    name = `Waypoint ${id}`;
  }
  return Object.freeze({ id, name, x, y, z, dimension: source.dimension });
}

export function emptyWaypointBook(playerId) {
  return normalizeWaypointBook({ playerId });
}

export function normalizeWaypointBook(source) {
  const input = source && typeof source === 'object' ? source : {};
  const playerId = String(input.playerId ?? '').trim();
  if (!playerId) {
    throw new DomainError('missing_player_id', 'A waypoint book needs a player id.');
  }
  const waypoints = [];
  for (const raw of Array.isArray(input.waypoints) ? input.waypoints : []) {
    const waypoint = normalizeWaypoint(raw);
    if (waypoint && waypoints.length < MAX_WAYPOINTS && !waypoints.some(other => other.id === waypoint.id)) {
      waypoints.push(waypoint);
    }
  }
  const highestId = Math.max(0, ...waypoints.map(waypoint => waypoint.id));
  const nextId = Number.isInteger(input.nextId) && input.nextId > highestId ? input.nextId : highestId + 1;
  const trackedId = waypoints.some(waypoint => waypoint.id === input.trackedId) ? input.trackedId : null;
  return Object.freeze({
    playerId,
    run: Number.isInteger(input.run) && input.run >= 1 ? input.run : null,
    trackerEnabled: typeof input.trackerEnabled === 'boolean' ? input.trackerEnabled : true,
    trackedId,
    nextId,
    waypoints: Object.freeze(waypoints),
  });
}

// Lines the book up with the player's current run. A later run empties it and keeps the tracker
// switch. A book saved before waypoints knew about runs takes on the current run as it is.
export function forRun(book, run) {
  if (!Number.isInteger(run) || run < 1 || run === book.run || (book.run !== null && run < book.run)) {
    return { book, cleared: 0 };
  }
  if (book.run === null) {
    return { book: normalizeWaypointBook({ ...book, run }), cleared: 0 };
  }
  return {
    book: normalizeWaypointBook({ ...book, run, waypoints: [], trackedId: null }),
    cleared: book.waypoints.length,
  };
}

function find(book, id) {
  const waypoint = book.waypoints.find(candidate => candidate.id === id);
  if (!waypoint) {
    throw new DomainError('unknown_waypoint', 'That waypoint no longer exists.');
  }
  return waypoint;
}

// Saves a new waypoint and tracks it straight away: that is almost always why it was saved.
export function addWaypoint(book, { name, position, dimension }) {
  if (book.waypoints.length >= MAX_WAYPOINTS) {
    throw new DomainError('waypoints_full', `You can keep up to ${MAX_WAYPOINTS} waypoints. Delete one first.`);
  }
  if (!DIMENSIONS.includes(dimension)) {
    throw new DomainError('unknown_dimension', 'Waypoints can only be saved in the Overworld, the Nether, or the End.');
  }
  const waypoint = { id: book.nextId, name: cleanWaypointName(name), x: position.x, y: position.y, z: position.z, dimension };
  const updated = normalizeWaypointBook({ ...book, waypoints: [...book.waypoints, waypoint], nextId: book.nextId + 1, trackedId: book.nextId });
  return { book: updated, waypoint: find(updated, waypoint.id) };
}

export function removeWaypoint(book, id) {
  find(book, id);
  return normalizeWaypointBook({ ...book, waypoints: book.waypoints.filter(waypoint => waypoint.id !== id) });
}

export function renameWaypoint(book, id, name) {
  find(book, id);
  const cleaned = cleanWaypointName(name);
  return normalizeWaypointBook({ ...book, waypoints: book.waypoints.map(waypoint => (waypoint.id === id ? { ...waypoint, name: cleaned } : waypoint)) });
}

export function trackWaypoint(book, id) {
  find(book, id);
  return normalizeWaypointBook({ ...book, trackedId: id });
}

export function stopTracking(book) {
  return normalizeWaypointBook({ ...book, trackedId: null });
}

export function setTrackerEnabled(book, enabled) {
  return normalizeWaypointBook({ ...book, trackerEnabled: Boolean(enabled) });
}

export function trackedWaypoint(book) {
  return book.trackerEnabled ? book.waypoints.find(waypoint => waypoint.id === book.trackedId) ?? null : null;
}

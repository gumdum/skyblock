// Waypoint use cases: saving, renaming, deleting, and tracking spots, the tracker switch, and the
// tracker reading shown above the hotbar.
import {
  emptyWaypointBook, addWaypoint, removeWaypoint, renameWaypoint, trackWaypoint, stopTracking, setTrackerEnabled, trackedWaypoint,
} from '../../../domain/waypoints/waypoint-book.js';
import { trackerReading } from '../../../domain/waypoints/navigation.js';
import { requirePorts } from '../../ports/ports.js';

export function createWaypoints(ports) {
  requirePorts(ports, ['waypointBooks']);
  const { waypointBooks } = ports;

  const bookOf = playerId => waypointBooks.get(playerId) ?? emptyWaypointBook(playerId);

  function change(playerId, apply) {
    const updated = apply(bookOf(playerId));
    waypointBooks.save(updated);
    return updated;
  }

  function save(playerId, { name, position, dimension }) {
    let saved = null;
    const book = change(playerId, current => {
      const result = addWaypoint(current, { name, position, dimension });
      saved = result.waypoint;
      return result.book;
    });
    return { book, waypoint: saved };
  }

  return Object.freeze({
    bookOf,
    save,
    remove: (playerId, id) => change(playerId, book => removeWaypoint(book, id)),
    rename: (playerId, id, name) => change(playerId, book => renameWaypoint(book, id, name)),
    track: (playerId, id) => change(playerId, book => trackWaypoint(book, id)),
    stopTracking: playerId => change(playerId, book => stopTracking(book)),
    setTracker: (playerId, enabled) => change(playerId, book => setTrackerEnabled(book, enabled)),
    // Null when the tracker is off or nothing is tracked. Never writes.
    reading(playerId, { position, yaw, dimension }) {
      const book = waypointBooks.get(playerId);
      return book ? trackerReading({ position, yaw, dimension, waypoint: trackedWaypoint(book) }) : null;
    },
  });
}

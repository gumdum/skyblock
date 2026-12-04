// The waypoints add-on's saved books, one per player. Kept apart from the shared companion
// repositories so the other add-ons do not ship the waypoint rules.
import { keyedRepository } from './companion-repositories.js';
import { normalizeWaypointBook } from '../../../domain/waypoints/waypoint-book.js';

const WAYPOINT_PREFIX = 'gsb_waypoints:book:';

export const createWaypointBookRepository = (store, log) => keyedRepository(store, WAYPOINT_PREFIX, book => book.playerId, normalizeWaypointBook, log);

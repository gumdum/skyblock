import test from 'node:test';
import assert from 'node:assert/strict';

import {
  emptyWaypointBook, addWaypoint, removeWaypoint, renameWaypoint, trackWaypoint, stopTracking, setTrackerEnabled, trackedWaypoint,
  normalizeWaypointBook, cleanWaypointName, MAX_WAYPOINTS, forRun,
} from './waypoint-book.js';
import { trackerReading, arrowFor, relativeBearing } from './navigation.js';

const here = { x: 10.7, y: 70.2, z: -5.4 };

test('saving a waypoint floors its position and tracks it', () => {
  const { book, waypoint } = addWaypoint(emptyWaypointBook('p'), { name: '  §cIron   Island ', position: here, dimension: 'minecraft:overworld' });
  assert.deepEqual({ ...waypoint }, { id: 1, name: 'Iron Island', x: 10, y: 70, z: -6, dimension: 'minecraft:overworld' });
  assert.equal(book.trackedId, 1);
  assert.equal(trackedWaypoint(book).name, 'Iron Island');
});

test('the book holds at most ten waypoints and ids are never reused', () => {
  let book = emptyWaypointBook('p');
  for (let index = 0; index < MAX_WAYPOINTS; index += 1) {
    book = addWaypoint(book, { name: `W${index}`, position: here, dimension: 'minecraft:overworld' }).book;
  }
  assert.throws(() => addWaypoint(book, { name: 'One more', position: here, dimension: 'minecraft:overworld' }), { code: 'waypoints_full' });
  book = removeWaypoint(book, 10);
  assert.equal(book.trackedId, null, 'deleting the tracked waypoint stops tracking');
  book = addWaypoint(book, { name: 'Again', position: here, dimension: 'minecraft:nether' }).book;
  assert.equal(book.waypoints.at(-1).id, 11);
  assert.deepEqual(normalizeWaypointBook(JSON.parse(JSON.stringify(book))), book);
});

test('names are cleaned and must not be empty; unknown waypoints and dimensions are refused', () => {
  assert.equal(cleanWaypointName('x'.repeat(40)).length, 24);
  assert.throws(() => cleanWaypointName(' §l '), { code: 'empty_name' });
  const book = addWaypoint(emptyWaypointBook('p'), { name: 'A', position: here, dimension: 'minecraft:overworld' }).book;
  assert.equal(renameWaypoint(book, 1, 'Lava Pool').waypoints[0].name, 'Lava Pool');
  assert.throws(() => trackWaypoint(book, 99), { code: 'unknown_waypoint' });
  assert.throws(() => addWaypoint(book, { name: 'B', position: here, dimension: 'custom:moon' }), { code: 'unknown_dimension' });
});

test('turning the tracker off hides the reading but keeps the waypoints and the choice', () => {
  let book = addWaypoint(emptyWaypointBook('p'), { name: 'A', position: here, dimension: 'minecraft:overworld' }).book;
  book = setTrackerEnabled(book, false);
  assert.equal(trackedWaypoint(book), null);
  assert.equal(book.trackedId, 1);
  book = setTrackerEnabled(book, true);
  assert.equal(trackedWaypoint(book).id, 1);
  assert.equal(trackedWaypoint(stopTracking(book)), null);
});

test('the arrow points relative to where the player faces', () => {
  const origin = { x: 0.5, y: 64, z: 0.5 };
  const south = { x: 0, y: 64, z: 20 };
  const west = { x: -20, y: 64, z: 0 };
  assert.equal(arrowFor(relativeBearing({ from: origin, yaw: 0, to: south })), '↑', 'facing south, target south');
  assert.equal(arrowFor(relativeBearing({ from: origin, yaw: 0, to: west })), '→', 'facing south, west is on the right');
  assert.equal(arrowFor(relativeBearing({ from: origin, yaw: 180, to: south })), '↓', 'facing north, target behind');
  assert.equal(arrowFor(relativeBearing({ from: origin, yaw: -90, to: { x: 20, y: 64, z: 20 } })), '↗', 'facing east, south-east is ahead-right');
});

test('readings report distance, arrival, height, and other dimensions', () => {
  const waypoint = { id: 1, name: 'A', x: 30, y: 80, z: 0, dimension: 'minecraft:overworld' };
  const far = trackerReading({ position: { x: 0.5, y: 64, z: 0.5 }, yaw: -90, dimension: 'minecraft:overworld', waypoint });
  assert.equal(far.distance, 30);
  assert.equal(far.arrow, '↑');
  assert.equal(far.height, 16);
  assert.equal(far.arrived, false);
  assert.equal(trackerReading({ position: { x: 29, y: 80, z: 1 }, yaw: 0, dimension: 'minecraft:overworld', waypoint }).arrived, true);
  assert.equal(trackerReading({ position: here, yaw: 0, dimension: 'minecraft:nether', waypoint }).sameDimension, false);
  assert.equal(trackerReading({ position: here, yaw: 0, dimension: 'minecraft:overworld', waypoint: null }), null);
});

test('a fresh run starts with an empty book but keeps the tracker switch', () => {
  const legacy = addWaypoint(emptyWaypointBook('p'), { name: 'Old home', position: here, dimension: 'minecraft:overworld' }).book;
  assert.equal(legacy.run, null);
  const adopted = forRun(legacy, 2);
  assert.equal(adopted.cleared, 0, 'a book from before runs keeps its waypoints');
  assert.equal(adopted.book.run, 2);
  assert.equal(adopted.book.waypoints.length, 1);
  assert.equal(forRun(adopted.book, 2).book, adopted.book, 'same run, same book');
  assert.equal(forRun(adopted.book, null).book, adopted.book);
  assert.equal(forRun(adopted.book, 1).book, adopted.book, 'an older run never clears');

  const switchedOff = setTrackerEnabled(adopted.book, false);
  const fresh = forRun(switchedOff, 3);
  assert.equal(fresh.cleared, 1);
  assert.deepEqual(fresh.book.waypoints, []);
  assert.equal(fresh.book.trackedId, null);
  assert.equal(fresh.book.run, 3);
  assert.equal(fresh.book.trackerEnabled, false);
  assert.ok(fresh.book.nextId > switchedOff.waypoints[0].id, 'ids are still never reused');
  assert.deepEqual(normalizeWaypointBook(JSON.parse(JSON.stringify(fresh.book))), fresh.book);
});

// The ocean monument: our own build, as Bedrock will not place one from a script (see PHASE-2).
// A walled lagoon of deep water stands in the void, ringed by a sandy shore with a beach on the
// south where players arrive. On the sandy sea floor a prismarine monument stands on short legs:
// a main hall with the core in its middle (eight gold blocks wrapped in dark prismarine), a
// wing on each side, and a penthouse on the roof. An elder guardian waits in each wing and in the
// penthouse, and guardians keep coming while anyone is inside (see expedition-mobs.js). The west
// wing is the sponge room: wet sponges cling to its ceiling. The sand is one block deep over
// bedrock and locked (see expedition-ground.js); the monument's own blocks are there to take.
// Round the monument the floor is a coral reef with kelp and seagrass, tropical fish, pufferfish,
// and dolphins, and turtles nest on the beach (see monument-reef.js).
import { createRandom, deriveSeed } from '../../shared/value-objects/seeded-random.js';
import { BEDROCK, block, exitSteps, fill, mob, offset, replaceBox, solidBox, surfaceLayout } from './blueprint-kit.js';
import { reefSteps, reefSwimSpots } from './monument-reef.js';

export const GROUND = 63;
export const SAND = 'minecraft:sand';
export const WATER = 'minecraft:water';
export const PRISMARINE = 'minecraft:prismarine';
export const BRICKS = 'minecraft:prismarine_bricks';
export const DARK = 'minecraft:dark_prismarine';
export const LANTERN = 'minecraft:sea_lantern';
export const GOLD = 'minecraft:gold_block';
export const SPONGE = 'minecraft:wet_sponge';
export const ELDER = 'minecraft:elder_guardian';
const AIR = 'minecraft:air';

// Everything is relative to the centre at ground level (dx, dy, dz). The lagoon: water from the
// sand floor up to one block under the ground, inside a shore of sand over bedrock. The beach on
// the south is where players arrive and leave.
export const SEA = Object.freeze({ west: -34, east: 34, north: -34, south: 26, floor: -22, top: -1 });
export const SHORE = Object.freeze({ width: 2, beach: 41, bedrock: 2 });
// The monument. Its legs stand on the sand; the hall sits on them; each wing stands on the sand
// beside the hall and rises past its roof; the penthouse sits on the hall's roof.
export const LEGS = Object.freeze({ xs: Object.freeze([-16, -1, 15]), zs: Object.freeze([-20, -5, 11]), bottom: -21, top: -19 });
export const HALL = Object.freeze({ west: -16, east: 16, north: -20, south: 12, floor: -18, roof: -11 });
export const WINGS = Object.freeze([
  Object.freeze({ side: 'west', west: -24, east: -17, north: -20, south: -6, bottom: -21, top: -7 }),
  Object.freeze({ side: 'east', west: 17, east: 24, north: -20, south: -6, bottom: -21, top: -7 }),
]);
export const PENTHOUSE = Object.freeze({ west: -7, east: 7, north: -18, south: -6, floor: HALL.roof, top: -5 });
// The core: a cube of dark prismarine on the hall floor, with two by two by two gold inside.
export const CORE = Object.freeze({ west: -2, east: 1, north: -6, south: -3, bottom: HALL.floor + 1, top: HALL.floor + 4 });
// The entrance in the hall's south wall, five wide and five tall, facing the beach.
export const ENTRANCE = Object.freeze({ half: 2, bottom: HALL.floor + 1, top: HALL.floor + 5 });
// Doorways from the hall into each wing, and the hole in the hall's roof up into the penthouse.
export const WING_DOOR = Object.freeze({ north: -14, south: -12, bottom: HALL.floor + 1, top: HALL.floor + 3 });
export const ROOF_HOLE = Object.freeze({ west: -1, east: 1, north: -13, south: -11 });
// Pillars in the hall, each topped with a sea lantern under the roof.
export const HALL_PILLARS = Object.freeze([[-10, -14], [10, -14], [-10, 6], [10, 6], [-10, -4], [10, -4]].map(cell => Object.freeze(cell)));
// How many wet sponges the sponge room holds, give or take, from copy to copy.
export const SPONGES = Object.freeze({ min: 10, max: 16 });
// Where guardians appear while someone is inside: in the water round the monument and in the hall.
export const GUARDIAN_SPOTS = Object.freeze([
  [-28, -14, -26], [0, -14, -28], [28, -14, -26], [-28, -14, 8], [28, -14, 8], [-8, -14, 20], [8, -14, 20],
  [-6, -15, 4], [6, -15, 4], [0, -8, 0],
].map(cell => Object.freeze(cell)));

// The three elder guardians: one in each wing and one in the penthouse.
export function elderSpots() {
  const middle = room => ({ dx: Math.floor((room.west + room.east) / 2), dz: Math.floor((room.north + room.south) / 2) });
  const spots = WINGS.map(wing => ({ ...middle(wing), dy: Math.floor((wing.bottom + wing.top) / 2) }));
  spots.push({ ...middle(PENTHOUSE), dy: PENTHOUSE.floor + 3 });
  return spots.map(spot => Object.freeze(spot));
}

// A hollow box: walls, floor, and ceiling of `wall`, `inside` within.
function shell(at, room, wall, inside) {
  return [
    ...solidBox(at(room.west, room.bottom, room.north), at(room.east, room.top, room.south), wall),
    ...solidBox(at(room.west + 1, room.bottom + 1, room.north + 1), at(room.east - 1, room.top - 1, room.south - 1), inside),
  ];
}

// The outer edge of a box's top layer, in `id` (dark prismarine trim, a band of bricks).
function ring(at, room, dy, id) {
  return [
    fill(at(room.west, dy, room.north), at(room.east, dy, room.north), id),
    fill(at(room.west, dy, room.south), at(room.east, dy, room.south), id),
    fill(at(room.west, dy, room.north + 1), at(room.west, dy, room.south - 1), id),
    fill(at(room.east, dy, room.north + 1), at(room.east, dy, room.south - 1), id),
  ];
}

const corners = room => [[room.west, room.north], [room.east, room.north], [room.west, room.south], [room.east, room.south]];

export const monument = Object.freeze({
  layout: centre => surfaceLayout(centre, GROUND, {
    anchors: Object.freeze(GUARDIAN_SPOTS.map(([dx, dy, dz]) => Object.freeze(offset({ ...centre, y: GROUND }, dx, dy, dz)))),
    reefAnchors: Object.freeze(reefSwimSpots({ ...centre, y: GROUND })),
  }, { arrivalDz: 33, exitDz: 38 }),
  steps(centre, expedition, seed) {
    const random = createRandom(deriveSeed(seed, 'monument'));
    const layout = this.layout(centre);
    const base = { x: centre.x, y: GROUND, z: centre.z };
    const at = (dx, dy, dz) => offset(base, dx, dy, dz);
    const steps = [];
    const w = SHORE.width;
    const bottom = SEA.floor - SHORE.bedrock;

    // The lagoon's bed: bedrock under everything, then the shore and the beach as bedrock with
    // one block of sand on top, and one block of sand on the sea floor. The water goes in last,
    // once the monument stands, so it fills every room and nothing spills into the void.
    steps.push(...solidBox(at(SEA.west - w, bottom, SEA.north - w), at(SEA.east + w, SEA.floor - 1, SHORE.beach), BEDROCK));
    const banks = [
      [at(SEA.west - w, SEA.floor, SEA.north - w), at(SEA.east + w, -1, SEA.north - 1)], // north
      [at(SEA.west - w, SEA.floor, SEA.north), at(SEA.west - 1, -1, SEA.south)], // west
      [at(SEA.east + 1, SEA.floor, SEA.north), at(SEA.east + w, -1, SEA.south)], // east
      [at(SEA.west - w, SEA.floor, SEA.south + 1), at(SEA.east + w, -1, SHORE.beach)], // the beach
    ];
    for (const [from, to] of banks) {
      steps.push(...solidBox(from, to, BEDROCK));
      steps.push(...solidBox({ ...from, y: GROUND }, { ...to, y: GROUND }, SAND));
    }
    steps.push(...solidBox(at(SEA.west, SEA.floor, SEA.north), at(SEA.east, SEA.floor, SEA.south), SAND));

    // The legs, then the hall on them: prismarine walls with a band of bricks, a brick floor
    // and roof, dark prismarine round the roof's edge.
    for (const lx of LEGS.xs) {
      for (const lz of LEGS.zs) {
        steps.push(fill(at(lx, LEGS.bottom, lz), at(lx + 1, LEGS.top, lz + 1), BRICKS));
      }
    }
    const hallBox = { ...HALL, bottom: HALL.floor, top: HALL.roof };
    steps.push(...shell(at, hallBox, PRISMARINE, AIR));
    steps.push(...ring(at, hallBox, HALL.floor + 4, BRICKS));
    steps.push(...solidBox(at(HALL.west, HALL.floor, HALL.north), at(HALL.east, HALL.floor, HALL.south), BRICKS));
    steps.push(...solidBox(at(HALL.west, HALL.roof, HALL.north), at(HALL.east, HALL.roof, HALL.south), BRICKS));
    steps.push(...ring(at, hallBox, HALL.roof, DARK));

    // The wings, from the sand to past the hall's roof, in bricks with a dark top edge.
    for (const wing of WINGS) {
      steps.push(...shell(at, wing, BRICKS, AIR));
      steps.push(...ring(at, wing, wing.top, DARK));
      for (const [cx, cz] of corners(wing)) {
        steps.push(block(at(cx, wing.top + 1, cz), LANTERN));
      }
      // The doorway through the wing's wall and the hall's, side by side.
      const [from, to] = wing.side === 'west' ? [wing.east, HALL.west] : [HALL.east, wing.west];
      steps.push(fill(at(from, WING_DOOR.bottom, WING_DOOR.north), at(to, WING_DOOR.top, WING_DOOR.south), AIR));
      // Windows on the outer wall.
      const outer = wing.side === 'west' ? wing.west : wing.east;
      for (const dz of [-17, -13, -9]) {
        steps.push(fill(at(outer, wing.bottom + 6, dz), at(outer, wing.bottom + 7, dz), AIR));
      }
    }

    // The penthouse on the roof, and the hole up into it.
    const penthouseBox = { ...PENTHOUSE, bottom: PENTHOUSE.floor, top: PENTHOUSE.top };
    steps.push(...shell(at, penthouseBox, PRISMARINE, AIR));
    steps.push(...solidBox(at(PENTHOUSE.west, PENTHOUSE.top, PENTHOUSE.north), at(PENTHOUSE.east, PENTHOUSE.top, PENTHOUSE.south), BRICKS));
    steps.push(...ring(at, penthouseBox, PENTHOUSE.top, DARK));
    for (const [cx, cz] of corners(PENTHOUSE)) {
      steps.push(block(at(cx, PENTHOUSE.top + 1, cz), LANTERN));
    }
    steps.push(block(at(0, PENTHOUSE.top + 1, Math.floor((PENTHOUSE.north + PENTHOUSE.south) / 2)), LANTERN));
    steps.push(fill(at(ROOF_HOLE.west, HALL.roof, ROOF_HOLE.north), at(ROOF_HOLE.east, HALL.roof, ROOF_HOLE.south), AIR));
    for (const dx of [-4, 0, 4]) {
      steps.push(fill(at(dx, PENTHOUSE.floor + 2, PENTHOUSE.south), at(dx, PENTHOUSE.floor + 3, PENTHOUSE.south), AIR));
    }

    // Sea lanterns on the hall's roof corners and along its front.
    for (const [cx, cz] of corners(HALL)) {
      steps.push(block(at(cx, HALL.roof + 1, cz), LANTERN));
    }
    for (const dx of [-12, -6, 6, 12]) {
      steps.push(block(at(dx, HALL.roof, HALL.south), LANTERN));
    }

    // The entrance: an opening in the south wall framed in bricks, a sea lantern either side,
    // and two pillars standing in front of it.
    const e = ENTRANCE.half;
    steps.push(fill(at(-e - 1, HALL.floor, HALL.south), at(e + 1, ENTRANCE.top + 1, HALL.south), BRICKS));
    steps.push(fill(at(-e, ENTRANCE.bottom, HALL.south), at(e, ENTRANCE.top, HALL.south), AIR));
    for (const side of [-1, 1]) {
      steps.push(block(at(side * (e + 1), ENTRANCE.top, HALL.south), LANTERN));
      steps.push(fill(at(side * (e + 3), LEGS.bottom, HALL.south + 3), at(side * (e + 3), HALL.roof, HALL.south + 3), BRICKS));
      steps.push(block(at(side * (e + 3), HALL.roof + 1, HALL.south + 3), LANTERN));
    }

    // Pillars in the hall, each lit at the top.
    for (const [dx, dz] of HALL_PILLARS) {
      steps.push(fill(at(dx, HALL.floor + 1, dz), at(dx, HALL.roof - 2, dz), BRICKS));
      steps.push(block(at(dx, HALL.roof - 1, dz), LANTERN));
    }

    // The core: eight gold blocks wrapped in dark prismarine, in the middle of the hall.
    steps.push(fill(at(CORE.west, CORE.bottom, CORE.north), at(CORE.east, CORE.top, CORE.south), DARK));
    steps.push(fill(at(CORE.west + 1, CORE.bottom + 1, CORE.north + 1), at(CORE.east - 1, CORE.top - 1, CORE.south - 1), GOLD));

    // The sponge room: wet sponges on the west wing's ceiling, a different number and pattern
    // in every copy.
    const spongeRoom = WINGS[0];
    const ceiling = [];
    for (let dx = spongeRoom.west + 1; dx <= spongeRoom.east - 1; dx += 1) {
      for (let dz = spongeRoom.north + 1; dz <= spongeRoom.south - 1; dz += 1) {
        ceiling.push([dx, dz]);
      }
    }
    const count = random.int(SPONGES.min, SPONGES.max);
    for (const [dx, dz] of random.shuffle(ceiling).slice(0, count)) {
      steps.push(block(at(dx, spongeRoom.top - 1, dz), SPONGE));
    }

    // Now the water: every open block of the lagoon, inside the monument too.
    steps.push(...replaceBox(at(SEA.west, SEA.floor + 1, SEA.north), at(SEA.east, SEA.top, SEA.south), WATER, [AIR]));

    // The reef on the sea floor, in the water, with its fish, dolphins, and the beach's turtles.
    const reef = reefSteps({ sea: SEA, at, random: createRandom(deriveSeed(seed, 'monument-reef')), beach: SEA.south + 4 });
    steps.push(...reef.steps.filter(step => step.op !== 'mob'));

    steps.push(...exitSteps(layout));
    // Its own mobs last, once there is water to hold them: the three elder guardians.
    for (const spot of elderSpots()) {
      steps.push(mob({ x: base.x + spot.dx + 0.5, y: GROUND + spot.dy, z: base.z + spot.dz + 0.5 }, ELDER));
    }
    steps.push(...reef.steps.filter(step => step.op === 'mob'));
    return steps;
  },
});

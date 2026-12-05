// The stronghold: a corridor, the End portal room, and a library, sealed in bedrock. The corridor
// floor is one block above the portal room's, so it steps down through the doorway. The portal ring
// is twelve End portal frames round a 3 x 3 pool of lava; each frame starts with an Eye of Ender one
// time in ten, as in the overworld. Bedrock only lights a portal when a player puts the last eye
// in by hand, and not for frames placed by a script, so the add-on lights it itself
// (see end-portal.js).
import { createRandom, deriveSeed } from '../../shared/value-objects/seeded-random.js';
import { bedrockGround, block, exitSteps, fill, hill, hillBounds, loot, offset, room, solidBox } from './blueprint-kit.js';

export const EYE_CHANCE = 0.1;
const BRICKS = 'minecraft:stone_bricks';
const FLOOR_Y = -21; // relative to the instance centre (y 64): the corridor floor is at y 43
const HILL = Object.freeze({ half: 24, bottom: 30, top: 70 });

// Frames round the inner square, each facing into it.
export function portalRing(centre) {
  const inner = { min: offset(centre, -1, FLOOR_Y + 2, -6), max: offset(centre, 1, FLOOR_Y + 2, -4) };
  const y = inner.min.y;
  const frames = [];
  for (let i = 0; i < 3; i += 1) {
    frames.push({ at: { x: inner.min.x + i, y, z: inner.min.z - 1 }, facing: 'south' });
    frames.push({ at: { x: inner.min.x + i, y, z: inner.max.z + 1 }, facing: 'north' });
    frames.push({ at: { x: inner.min.x - 1, y, z: inner.min.z + i }, facing: 'east' });
    frames.push({ at: { x: inner.max.x + 1, y, z: inner.min.z + i }, facing: 'west' });
  }
  return Object.freeze({ frames: Object.freeze(frames.map(Object.freeze)), inner: Object.freeze(inner) });
}

export const stronghold = Object.freeze({
  layout(centre) {
    const floor = centre.y + FLOOR_Y;
    return Object.freeze({
      arrival: Object.freeze({ x: centre.x + 0.5, y: floor + 1, z: centre.z + 13.5, yaw: 180 }),
      exitPad: Object.freeze([-1, 0, 1].map(dx => Object.freeze({ x: centre.x + dx, y: floor, z: centre.z + 17 }))),
      anchors: Object.freeze([offset(centre, -4, FLOOR_Y + 1, -9), offset(centre, 4, FLOOR_Y + 1, -9), offset(centre, -4, FLOOR_Y + 1, 2), offset(centre, 4, FLOOR_Y + 1, 2)]),
      portal: portalRing(centre),
    });
  },
  steps(centre, expedition, seed) {
    const random = createRandom(deriveSeed(seed, 'stronghold'));
    const layout = this.layout(centre);
    const f = FLOOR_Y;
    const steps = [...hill(centre, HILL)];
    // The corridor players arrive in, with a chest halfway along.
    steps.push(...room(offset(centre, -3, f, 5), offset(centre, 3, f + 5, 19), BRICKS));
    steps.push(block(offset(centre, 2, f + 1, 8), 'minecraft:chest'));
    steps.push(loot(offset(centre, 2, f + 1, 8), 'chests/stronghold_corridor'));
    // The portal room, with mossy and cracked bricks here and there.
    steps.push(...room(offset(centre, -6, f - 1, -12), offset(centre, 6, f + 9, 5), BRICKS));
    for (let index = 0; index < 40; index += 1) {
      const dx = random.int(-6, 6);
      const dz = random.int(-12, 5);
      const wall = Math.abs(dx) === 6 || dz === -12 || dz === 5;
      if (wall) {
        steps.push(block(offset(centre, dx, f + random.int(0, 8), dz), random.chance(0.5) ? 'minecraft:mossy_stone_bricks' : 'minecraft:cracked_stone_bricks'));
      }
    }
    // Doorways: corridor to portal room, portal room to library.
    steps.push(fill(offset(centre, -1, f + 1, 5), offset(centre, 1, f + 3, 5), 'minecraft:air'));
    steps.push(fill(offset(centre, 6, f, -6), offset(centre, 7, f + 2, -6), 'minecraft:air'));
    // The raised platform, the lava under the portal, steps up to it, and the frames.
    steps.push(...solidBox(offset(centre, -2, f + 1, -7), offset(centre, 2, f + 1, -3), BRICKS));
    steps.push(fill(offset(centre, -1, f + 1, -2), offset(centre, 1, f + 1, -2), 'minecraft:stone_brick_stairs'));
    steps.push(...solidBox(layout.portal.inner.min, layout.portal.inner.max, 'minecraft:air'));
    steps.push(...solidBox({ ...layout.portal.inner.min, y: layout.portal.inner.min.y - 1 }, { ...layout.portal.inner.max, y: layout.portal.inner.max.y - 1 }, 'minecraft:lava'));
    for (const frame of layout.portal.frames) {
      steps.push(block(frame.at, 'minecraft:end_portal_frame', { 'minecraft:cardinal_direction': frame.facing, end_portal_eye_bit: random.chance(EYE_CHANCE) }));
    }
    // The library: shelves along the walls and a chest.
    steps.push(...room(offset(centre, 7, f - 1, -11), offset(centre, 15, f + 6, -1), BRICKS));
    steps.push(fill(offset(centre, 8, f, -10), offset(centre, 14, f + 3, -10), 'minecraft:bookshelf'));
    steps.push(fill(offset(centre, 8, f, -2), offset(centre, 14, f + 3, -2), 'minecraft:bookshelf'));
    steps.push(fill(offset(centre, 14, f, -9), offset(centre, 14, f + 3, -3), 'minecraft:bookshelf'));
    steps.push(block(offset(centre, 11, f, -9), 'minecraft:chest'));
    steps.push(loot(offset(centre, 11, f, -9), 'chests/stronghold_library'));
    // Light: glowstone in the ceilings.
    for (const [dx, dz] of [[0, 9], [0, 15], [-4, -9], [4, -9], [-4, 1], [4, 1], [11, -6]]) {
      const top = dx > 6 ? f + 6 : dz > 5 ? f + 5 : f + 9;
      steps.push(block(offset(centre, dx, top, dz), 'minecraft:glowstone'));
    }
    // The rock round it is bedrock under a locked top of grass: the stronghold's own bricks and
    // shelves are what there is to take.
    const { min, max } = hillBounds(centre, HILL);
    steps.push(...bedrockGround(min, max));
    steps.push(...exitSteps(layout));
    return steps;
  },
});

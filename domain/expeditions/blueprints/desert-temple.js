// The desert temple: our own build, as Bedrock will not place one from a script (Gumdum,
// 2026-12-05). A sandstone temple stands on a patch of desert: two towers flank the doorway, a hall
// with pillars runs behind it, and a stepped roof rises over the hall. In the middle of the hall
// floor a blue terracotta block sits in a ring of orange. Under it a shaft drops into a hidden
// treasure chamber with four chests, and the shaft lands right on a stone pressure plate with nine
// TNT under the floor: step down carelessly and the loot goes up with you. The sand is one block
// deep over bedrock and locked (see expedition-ground.js), so the desert is no sand mine; the
// temple's own sandstone, terracotta, and TNT are there to take.
import { createRandom, deriveSeed } from '../../shared/value-objects/seeded-random.js';
import { block, exitSteps, fill, loot, offset, platform, room, solidBox, surfaceLayout } from './blueprint-kit.js';

export const GROUND = 63;
export const SAND = 'minecraft:sand';
export const SANDSTONE = 'minecraft:sandstone';
export const CUT = 'minecraft:cut_sandstone';
export const CHISELED = 'minecraft:chiseled_sandstone';
export const ORANGE = 'minecraft:orange_terracotta';
export const BLUE = 'minecraft:blue_terracotta';
export const PLATE = 'minecraft:stone_pressure_plate';
export const TNT = 'minecraft:tnt';
export const CHEST_TABLE = 'chests/desert_pyramid';
// The desert: a square of sand this far round the middle.
export const DESERT_HALF = 24;
// The temple's walls run from -half to half in dx and dz; the hall is `hall` blocks tall inside,
// then the roof steps up over it. The towers are `tower` blocks square and `towerTop` tall.
export const TEMPLE = Object.freeze({ half: 10, hall: 4, tower: 5, towerTop: 10 });
// The hidden chamber, relative to the ground: its floor CHAMBER.floor below, 5 x 5 inside, three
// blocks tall, with the TNT one block under the floor.
export const CHAMBER = Object.freeze({ floor: -13, half: 2, height: 3 });
export const BEDROCK_DEPTH = -CHAMBER.floor + 2; // bedrock to one block under the TNT
export const CHESTS = Object.freeze([[0, -CHAMBER.half], [0, CHAMBER.half], [-CHAMBER.half, 0], [CHAMBER.half, 0]]);
const AIR = 'minecraft:air';

export const desertTemple = Object.freeze({
  layout: centre => surfaceLayout(centre, GROUND, {}, { arrivalDz: 13, exitDz: 18 }),
  steps(centre, expedition, seed) {
    const random = createRandom(deriveSeed(seed, 'desert-temple'));
    const base = { x: centre.x, y: GROUND, z: centre.z };
    const at = (dx, dy, dz) => offset(base, dx, dy, dz);
    const h = TEMPLE.half;
    const steps = [];
    // The desert: one block of sand over bedrock deep enough to hold the chamber.
    steps.push(...platform(base, { half: DESERT_HALF, top: GROUND, surface: SAND, depth: BEDROCK_DEPTH }));
    // The hall: sandstone walls on a sandstone floor, cut sandstone along the top, air inside.
    steps.push(...solidBox(at(-h, 0, -h), at(h, TEMPLE.hall + 1, h), SANDSTONE));
    steps.push(...solidBox(at(-h + 1, 1, -h + 1), at(h - 1, TEMPLE.hall, h - 1), AIR));
    steps.push(fill(at(-h, TEMPLE.hall + 1, -h), at(h, TEMPLE.hall + 1, -h), CUT));
    steps.push(fill(at(-h, TEMPLE.hall + 1, h), at(h, TEMPLE.hall + 1, h), CUT));
    steps.push(fill(at(-h, TEMPLE.hall + 1, -h + 1), at(-h, TEMPLE.hall + 1, h - 1), CUT));
    steps.push(fill(at(h, TEMPLE.hall + 1, -h + 1), at(h, TEMPLE.hall + 1, h - 1), CUT));
    // The stepped roof over the hall.
    for (let step = 1; step <= 4; step += 1) {
      const half = h - 1 - step * 2;
      steps.push(fill(at(-half, TEMPLE.hall + 1 + step, -half), at(half, TEMPLE.hall + 1 + step, half), step === 4 ? CHISELED : SANDSTONE));
    }
    // A band of orange terracotta round the hall, and pillars inside it.
    for (const [from, to] of [[[-h, -h], [h, -h]], [[-h, h], [h, h]], [[-h, -h], [-h, h]], [[h, -h], [h, h]]]) {
      steps.push(fill(at(from[0], 3, from[1]), at(to[0], 3, to[1]), ORANGE));
    }
    for (const [dx, dz] of [[-5, -5], [5, -5], [-5, 3], [5, 3]]) {
      steps.push(fill(at(dx, 1, dz), at(dx, TEMPLE.hall, dz), CUT));
    }
    // The towers at the front corners, with orange and blue terracotta faces.
    const t = TEMPLE.tower;
    for (const side of [-1, 1]) {
      const inner = side * (h - t + 1);
      const outer = side * h;
      const lo = Math.min(inner, outer);
      const hi = Math.max(inner, outer);
      steps.push(...solidBox(at(lo, 1, h - t + 1), at(hi, TEMPLE.towerTop, h), SANDSTONE));
      steps.push(fill(at(lo, TEMPLE.towerTop, h - t + 1), at(hi, TEMPLE.towerTop, h), CUT));
      const mid = (lo + hi) / 2;
      steps.push(fill(at(mid, 5, h), at(mid, 8, h), ORANGE));
      steps.push(block(at(mid, 7, h), BLUE));
      steps.push(fill(at(lo, 6, h), at(hi, 6, h), ORANGE));
    }
    // The doorway in the front wall between the towers, with a chiseled frame and a pediment.
    steps.push(fill(at(-3, 1, h), at(3, 7, h), SANDSTONE));
    steps.push(fill(at(-2, 8, h), at(2, 8, h), CUT));
    steps.push(block(at(0, 9, h), CHISELED));
    steps.push(fill(at(-1, 1, h), at(1, 3, h), AIR));
    steps.push(fill(at(-2, 1, h), at(-2, 4, h), CHISELED));
    steps.push(fill(at(2, 1, h), at(2, 4, h), CHISELED));
    steps.push(fill(at(-1, 4, h), at(1, 4, h), CHISELED));
    steps.push(fill(at(-1, 5, h), at(1, 5, h), ORANGE));
    // The floor pattern: blue terracotta in the middle, a ring of orange round it.
    steps.push(fill(at(-1, 0, -1), at(1, 0, 1), ORANGE));
    steps.push(block(at(0, 0, 0), BLUE));
    // The shaft: one block wide, in a ring of sandstone, from under the blue terracotta down into
    // the chamber's ceiling.
    const top = CHAMBER.floor + CHAMBER.height + 1;
    steps.push(...solidBox(at(-1, top + 1, -1), at(1, -1, 1), SANDSTONE));
    steps.push(fill(at(0, top, 0), at(0, -1, 0), AIR));
    // The chamber: sandstone, cut sandstone floor, the plate under the shaft, nine TNT under it,
    // and a chest against each wall.
    const c = CHAMBER;
    steps.push(...room(at(-c.half - 1, c.floor, -c.half - 1), at(c.half + 1, top, c.half + 1), SANDSTONE));
    steps.push(fill(at(-c.half, c.floor, -c.half), at(c.half, c.floor, c.half), CUT));
    steps.push(fill(at(-c.half, c.floor + 2, -c.half - 1), at(c.half, c.floor + 2, -c.half - 1), ORANGE));
    steps.push(fill(at(-c.half, c.floor + 2, c.half + 1), at(c.half, c.floor + 2, c.half + 1), ORANGE));
    steps.push(block(at(0, top, 0), AIR));
    steps.push(fill(at(-1, c.floor - 1, -1), at(1, c.floor - 1, 1), TNT));
    steps.push(block(at(0, c.floor + 1, 0), PLATE));
    for (const [dx, dz] of CHESTS) {
      steps.push(block(at(dx, c.floor + 1, dz), 'minecraft:chest'));
      steps.push(loot(at(dx, c.floor + 1, dz), CHEST_TABLE));
    }
    // Dead bushes on the sand round the temple, clear of the way in and out.
    for (let index = 0; index < 14; index += 1) {
      const dx = random.int(-DESERT_HALF + 2, DESERT_HALF - 3);
      const dz = random.int(-DESERT_HALF + 2, DESERT_HALF - 3);
      const nearTemple = Math.abs(dx) <= h + 1 && Math.abs(dz) <= h + 1;
      const onTheWay = Math.abs(dx) <= 3 && dz > h;
      if (!nearTemple && !onTheWay) {
        steps.push(block(at(dx, 1, dz), 'minecraft:deadbush'));
      }
    }
    steps.push(...exitSteps(this.layout(centre)));
    return steps;
  },
});

// The cells the trap is made of, relative to the centre: the plate, and the TNT under the floor.
export function trapCells(centre) {
  const at = (dx, dy, dz) => ({ x: centre.x + dx, y: GROUND + dy, z: centre.z + dz });
  const tnt = [];
  for (let dx = -1; dx <= 1; dx += 1) {
    for (let dz = -1; dz <= 1; dz += 1) {
      tnt.push(at(dx, CHAMBER.floor - 1, dz));
    }
  }
  return Object.freeze({ plate: at(0, CHAMBER.floor + 1, 0), tnt: Object.freeze(tnt) });
}

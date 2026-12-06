// Expeditions buried in the ground, the way the overworld would hide them: Bedrock's own trial
// chambers and trail ruins (jigsaw structures), and an amethyst geode of our own.
// Players arrive on the ground above and take the stairway down. Once the structure is in, all of
// the hill but its locked top layer of grass is bedrock (see bedrockGround), so the stairway is the
// only way down. It stops at a jigsaw structure's own walls (players break in themselves), and runs
// into the geode by its door.
import {
  bedrockGround, block, exitSteps, fill, hill, hillBounds, offset, stairway, surfaceLayout,
} from './blueprint-kit.js';

// Trial chambers reach about 122 x 52 x 108 blocks; the hill around them is 128 across.
const CHAMBER_HILL = Object.freeze({ half: 64, bottom: 10, top: 76 });
export const trialChamber = Object.freeze({
  layout: centre => surfaceLayout(centre, CHAMBER_HILL.top),
  steps(centre, expedition) {
    const layout = this.layout(centre);
    const { min, max } = hillBounds(centre, CHAMBER_HILL);
    return [
      ...hill(centre, CHAMBER_HILL),
      { op: 'jigsaw', at: offset(centre, 0, -24, 0), structure: expedition.structure },
      ...stairway({ x: max.x, y: CHAMBER_HILL.top, z: centre.z }, -1, centre.y - 24, centre.x),
      ...bedrockGround(min, max),
      ...exitSteps(layout),
    ];
  },
});

// Trail ruins are about 26 x 19 x 52 and full of suspicious gravel, which needs ground under it.
const RUINS_HILL = Object.freeze({ half: 56, bottom: 28, top: 62, core: 'minecraft:dirt', under: 'minecraft:coarse_dirt' });
export const trailRuins = Object.freeze({
  layout: centre => surfaceLayout(centre, RUINS_HILL.top),
  steps(centre, expedition) {
    const layout = this.layout(centre);
    const { min, max } = hillBounds(centre, RUINS_HILL);
    return [
      ...hill(centre, RUINS_HILL),
      { op: 'jigsaw', at: offset(centre, 0, -18, 0), structure: expedition.structure },
      ...stairway({ x: max.x, y: RUINS_HILL.top, z: centre.z }, -1, centre.y - 18, centre.x),
      ...bedrockGround(min, max),
      ...exitSteps(layout),
    ];
  },
});

const GEODE_HILL = Object.freeze({ half: 20, bottom: 30, top: 62 });

// Our own geode, built the same way every time (Gumdum, 2026-12-05): Bedrock's geode feature came
// out solid amethyst inside, and the stairway stopped at its basalt as if at a dead end. This one is
// hollow, the tunnel opens into it, and every budding amethyst carries a full amethyst cluster.
// Shells are balls of cells within a radius of the geode's middle, outermost first.
export const GEODE = Object.freeze({
  at: Object.freeze({ dx: -5, dy: -16, dz: 0 }), // the middle, from the expedition's centre
  shells: Object.freeze([
    Object.freeze({ block: 'minecraft:smooth_basalt', radius: 6.5 }),
    Object.freeze({ block: 'minecraft:calcite', radius: 5.5 }),
    Object.freeze({ block: 'minecraft:amethyst_block', radius: 4.5 }),
    Object.freeze({ block: 'minecraft:air', radius: 3.5 }),
  ]),
  // Budding amethyst in the amethyst shell, each with a cluster on the face toward the hollow.
  budding: Object.freeze([
    Object.freeze({ at: [0, -4, 0], face: 'up' }),
    Object.freeze({ at: [0, 4, 0], face: 'down' }),
    Object.freeze({ at: [-4, 0, 0], face: 'east' }),
    Object.freeze({ at: [0, 0, 4], face: 'north' }),
    Object.freeze({ at: [0, 0, -4], face: 'south' }),
    Object.freeze({ at: [2, -3, -2], face: 'up' }),
    Object.freeze({ at: [-2, -3, 2], face: 'up' }),
    Object.freeze({ at: [-2, 3, 2], face: 'down' }),
  ]),
  // The way in: the tunnel's last stretch, cut through the shells on the east side.
  door: Object.freeze({ fromDx: 3, toDx: 7, fromDy: -1, toDy: 1 }),
});
export const BUDDING_AMETHYST = 'minecraft:budding_amethyst';
export const AMETHYST_CLUSTER = 'minecraft:amethyst_cluster';
const FACE_STEP = Object.freeze({
  up: [0, 1, 0], down: [0, -1, 0], east: [1, 0, 0], west: [-1, 0, 0], south: [0, 0, 1], north: [0, 0, -1],
});

// Every cell within `radius` of `middle`, as one fill per row along x.
function ball(middle, radius, id) {
  const reach = Math.floor(radius);
  const steps = [];
  for (let dy = -reach; dy <= reach; dy += 1) {
    for (let dz = -reach; dz <= reach; dz += 1) {
      const left = radius * radius - dy * dy - dz * dz;
      if (left < 0) {
        continue;
      }
      const half = Math.floor(Math.sqrt(left));
      steps.push(fill(offset(middle, -half, dy, dz), offset(middle, half, dy, dz), id));
    }
  }
  return steps;
}

export function geodeSteps(centre) {
  const middle = offset(centre, GEODE.at.dx, GEODE.at.dy, GEODE.at.dz);
  const steps = GEODE.shells.flatMap(shell => ball(middle, shell.radius, shell.block));
  for (const { at: [dx, dy, dz], face } of GEODE.budding) {
    const [fx, fy, fz] = FACE_STEP[face];
    steps.push(block(offset(middle, dx, dy, dz), BUDDING_AMETHYST));
    steps.push(block(offset(middle, dx + fx, dy + fy, dz + fz), AMETHYST_CLUSTER, { 'minecraft:block_face': face }));
  }
  const { fromDx, toDx, fromDy, toDy } = GEODE.door;
  steps.push(fill(offset(middle, fromDx, fromDy, 0), offset(middle, toDx, toDy, 0), 'minecraft:air'));
  return steps;
}

export const amethystGeode = Object.freeze({
  layout: centre => surfaceLayout(centre, GEODE_HILL.top),
  steps(centre) {
    const layout = this.layout(centre);
    const { min, max } = hillBounds(centre, GEODE_HILL);
    const middle = offset(centre, GEODE.at.dx, GEODE.at.dy, GEODE.at.dz);
    return [
      ...hill(centre, GEODE_HILL),
      ...geodeSteps(centre),
      // Down from the hill's east edge to the door: the tunnel floor is two below the middle.
      ...stairway({ x: max.x, y: GEODE_HILL.top, z: centre.z }, -1, middle.y - 2, middle.x + GEODE.door.toDx),
      ...bedrockGround(min, max),
      ...exitSteps(layout),
    ];
  },
});

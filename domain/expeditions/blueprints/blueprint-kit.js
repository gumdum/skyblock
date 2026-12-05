// Small building blocks shared by the expedition blueprints. Every blueprint is pure data: a list
// of build steps in absolute coordinates, in the same shapes as the island blueprints, plus:
//   { op: 'block', at, block, states }   a block with block states (e.g. a facing direction)
//   { op: 'jigsaw', at, structure }      a Bedrock jigsaw structure (trial chambers, trail ruins)
//   { op: 'loot', at, table }            fills the container at `at` from a vanilla loot table
// and a layout: where players arrive, the exit pad that sends them back to their gate, and the
// spots where the expedition's own monsters appear.

export const MAX_FILL_BLOCKS = 32768;

export const fill = (from, to, block) => ({ op: 'fill', from, to, block });
export const block = (at, id, states) => (states ? { op: 'block', at, block: id, states } : { op: 'block', at, block: id });
export const loot = (at, table) => ({ op: 'loot', at, table });
export const offset = (centre, dx, dy, dz) => ({ x: centre.x + dx, y: centre.y + dy, z: centre.z + dz });

// A solid box, split into fills Bedrock accepts (at most MAX_FILL_BLOCKS each).
export function solidBox(min, max, id) {
  const steps = [];
  const height = max.y - min.y + 1;
  const columns = Math.max(1, Math.floor(MAX_FILL_BLOCKS / Math.max(1, height)));
  const side = Math.max(1, Math.min(16, Math.floor(Math.sqrt(columns))));
  for (let x = min.x; x <= max.x; x += side) {
    for (let z = min.z; z <= max.z; z += side) {
      steps.push(fill({ x, y: min.y, z }, { x: Math.min(max.x, x + side - 1), y: max.y, z: Math.min(max.z, z + side - 1) }, id));
    }
  }
  return steps;
}

// A hollow room: walls, floor, and ceiling of `wall`, air inside.
export function room(min, max, wall) {
  return [
    ...solidBox(min, max, wall),
    ...solidBox({ x: min.x + 1, y: min.y + 1, z: min.z + 1 }, { x: max.x - 1, y: max.y - 1, z: max.z - 1 }, 'minecraft:air'),
  ];
}

// A ground mass with a grass top, the way the overworld would bury a structure.
export function hill(centre, { half, bottom, top, core = 'minecraft:stone', under = 'minecraft:dirt', surface = 'minecraft:grass_block' }) {
  const min = { x: centre.x - half, z: centre.z - half };
  const max = { x: centre.x + half - 1, z: centre.z + half - 1 };
  return [
    ...solidBox({ ...min, y: bottom }, { ...max, y: top - 4 }, core),
    ...solidBox({ ...min, y: top - 3 }, { ...max, y: top - 1 }, under),
    ...solidBox({ ...min, y: top }, { ...max, y: top }, surface),
  ];
}

// The exit: three lodestone pads under a small arch. Standing on them asks to go back.
export function exitSteps(layout) {
  const steps = [];
  const [first, , last] = layout.exitPad;
  for (const cell of layout.exitPad) {
    steps.push(block(cell, 'minecraft:lodestone'));
    steps.push(fill({ ...cell, y: cell.y + 1 }, { ...cell, y: cell.y + 3 }, 'minecraft:air'));
  }
  const along = first.x === last.x ? 'z' : 'x';
  for (const end of [-1, 1]) {
    const pillar = { ...first, [along]: (end < 0 ? first[along] : last[along]) + end };
    steps.push(fill({ ...pillar, y: pillar.y + 1 }, { ...pillar, y: pillar.y + 3 }, 'minecraft:polished_blackstone_bricks'));
    steps.push(block({ ...pillar, y: pillar.y + 4 }, 'minecraft:lantern'));
  }
  steps.push(fill({ ...first, y: first.y + 4 }, { ...last, y: last.y + 4 }, 'minecraft:polished_blackstone_bricks'));
  return steps;
}

// The usual layout for an expedition on top of the ground: arrive facing north, exit pad behind.
// `arrivalDz` and `exitDz` move both south of the centre for smaller builds.
export function surfaceLayout(centre, surfaceY, extra = {}, { arrivalDz = 12, exitDz = 16 } = {}) {
  return Object.freeze({
    arrival: Object.freeze({ x: centre.x + 0.5, y: surfaceY + 1, z: centre.z + arrivalDz + 0.5, yaw: 180 }),
    exitPad: Object.freeze([-1, 0, 1].map(dx => Object.freeze({ x: centre.x + dx, y: surfaceY, z: centre.z + exitDz }))),
    anchors: Object.freeze([]),
    ...extra,
  });
}

// Every block exitSteps places: the pads, the pillars, the lanterns, and the lintel. Nobody may
// break or build there, so the way out cannot be mined for lodestones or blocked.
export function exitArchBounds(layout) {
  const [first, , last] = layout.exitPad;
  const along = first.x === last.x ? 'z' : 'x';
  const min = { ...first, [along]: Math.min(first[along], last[along]) - 1 };
  const max = { ...last, [along]: Math.max(first[along], last[along]) + 1, y: last.y + 4 };
  return Object.freeze({ min: Object.freeze(min), max: Object.freeze(max) });
}

export function isInBounds(position, bounds) {
  return ['x', 'y', 'z'].every(axis => {
    const value = Math.floor(position[axis]);
    return value >= bounds.min[axis] && value <= bounds.max[axis];
  });
}

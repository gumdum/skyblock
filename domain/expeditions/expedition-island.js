// Expedition Island: one shared island north of the lobby, joined to it by a bridge, with a
// gate for every expedition along its four walls. Standing on a gate's pad opens that gate's
// menu; the gate itself is a solid veil of glass, so nobody can walk through into the void.
// Gates for later releases stand barred with iron bars until their expedition exists. A sign over
// every gate names it, so players can read the island from its middle.
import { EXPEDITIONS, GATE_ORDER, findExpedition } from './expedition-catalog.js';
import { signLine } from './expedition-unlocks.js';

export const ISLAND_CENTRE = Object.freeze({ x: 0, y: 63, z: -48 });
export const ISLAND_HALF = 22;
// Bump when the island's shape changes; the add-on rebuilds the island when this or the set of
// open gates differs from what it last built.
// 2: the trail ruins gate's frame is hardened_clay (Bedrock's id for plain terracotta).
// 3: a glowing sign over every gate.
// 4: plain signs with plain text (Gumdum, 2026-12-05: the glowing ones were too bright).
// 5: the Shipwreck sign says Settler rank (Gumdum, 2026-12-08: the Shipwreck down a tier).
export const ISLAND_LAYOUT_REVISION = 5;
const GATE_OFFSETS = [-15, -5, 5, 15];
const FLOOR = 'minecraft:polished_andesite';
const WALL = 'minecraft:stone_brick_wall';
const ARCH = 'minecraft:stone_bricks';
const LIGHT = 'minecraft:sea_lantern';
const AIR = 'minecraft:air';
const BRIDGE_END_Z = -4;

// Sides in GATE_ORDER order. `along` is the axis the wall runs along; `facing` is the yaw that
// looks at the gate from inside (Bedrock: 0 south, 90 west, 180 north, -90 east).
// `inward` is the way a sign on that side's wall faces: towards the island's middle.
const SIDES = Object.freeze([
  { name: 'north', along: 'x', across: 'z', edge: -1, order: 1, facing: 180, inward: 'south' },
  { name: 'east', along: 'z', across: 'x', edge: 1, order: 1, facing: -90, inward: 'west' },
  { name: 'south', along: 'x', across: 'z', edge: 1, order: -1, facing: 0, inward: 'north' },
  { name: 'west', along: 'z', across: 'x', edge: -1, order: -1, facing: 90, inward: 'east' },
]);

// A gate's sign: its name and when it opens, or that it comes later.
export function gateSignText(gateId) {
  const expedition = findExpedition(gateId);
  if (!expedition) {
    const name = gateId.split('_').map(word => word[0].toUpperCase() + word.slice(1)).join(' ');
    return `${name}\nComing later`;
  }
  return `${expedition.title}\n${signLine(expedition)}`;
}

export function islandSignature() {
  return `${ISLAND_LAYOUT_REVISION}:${EXPEDITIONS.map(entry => entry.id).join(',')}`;
}

// A point `depth` blocks inside the wall of a side, `offset` blocks along it.
function onSide(side, offset, depth, y) {
  const point = { x: ISLAND_CENTRE.x, y, z: ISLAND_CENTRE.z };
  point[side.along] += offset;
  point[side.across] += side.edge * (ISLAND_HALF - depth);
  return point;
}

export function gateLayout(gateId) {
  const index = GATE_ORDER.indexOf(gateId);
  if (index < 0) {
    return null;
  }
  const side = SIDES[Math.floor(index / 4)];
  const offset = GATE_OFFSETS[index % 4] * side.order;
  const pad = [];
  for (let depth = 1; depth <= 2; depth += 1) {
    for (let shift = -1; shift <= 1; shift += 1) {
      pad.push(onSide(side, offset + shift, depth, ISLAND_CENTRE.y));
    }
  }
  const back = onSide(side, offset, 4, ISLAND_CENTRE.y + 1);
  return Object.freeze({
    gateId,
    side: side.name,
    pad: Object.freeze(pad.map(Object.freeze)),
    // Where a player stands after coming back out of this gate's expedition.
    returnSpot: Object.freeze({ x: back.x + 0.5, y: back.y, z: back.z + 0.5, yaw: side.facing }),
    arch: { side, offset },
  });
}

// The gate whose pad a player is standing on, or null.
export function gateAt(position, dimensionId) {
  if (dimensionId !== 'minecraft:overworld' || !position) {
    return null;
  }
  const feetY = Math.floor(position.y + 0.01);
  if (feetY !== ISLAND_CENTRE.y + 1) {
    return null;
  }
  const x = Math.floor(position.x);
  const z = Math.floor(position.z);
  for (const gateId of GATE_ORDER) {
    if (gateLayout(gateId).pad.some(cell => cell.x === x && cell.z === z)) {
      return gateId;
    }
  }
  return null;
}

export function isOnIsland(position, dimensionId) {
  if (dimensionId !== 'minecraft:overworld' || !position) {
    return false;
  }
  const dx = Math.abs(Math.floor(position.x) - ISLAND_CENTRE.x);
  const dz = Math.abs(Math.floor(position.z) - ISLAND_CENTRE.z);
  return dx <= ISLAND_HALF && dz <= ISLAND_HALF && position.y >= ISLAND_CENTRE.y - 6 && position.y <= ISLAND_CENTRE.y + 12;
}

// The island and its bridge, which nobody may break or build on.
export function isExpeditionGround(position, dimensionId) {
  if (isOnIsland(position, dimensionId)) {
    return true;
  }
  if (dimensionId !== 'minecraft:overworld' || !position) {
    return false;
  }
  const x = Math.floor(position.x);
  const z = Math.floor(position.z);
  return Math.abs(x - ISLAND_CENTRE.x) <= 2 && z > ISLAND_CENTRE.z + ISLAND_HALF && z <= BRIDGE_END_Z
    && position.y >= ISLAND_CENTRE.y - 1 && position.y <= ISLAND_CENTRE.y + 3;
}

export const ISLAND_ARRIVAL = Object.freeze({ x: ISLAND_CENTRE.x + 0.5, y: ISLAND_CENTRE.y + 1, z: ISLAND_CENTRE.z + 3.5, yaw: 180 });

// The bridge runs south from the island's south wall to the lobby pad's north edge (z = -4).
const BRIDGE = Object.freeze({ fromZ: ISLAND_CENTRE.z + ISLAND_HALF, toZ: BRIDGE_END_Z });

const fill = (from, to, block) => ({ op: 'fill', from, to, block });
const block = (at, id) => ({ op: 'block', at, block: id });

function archSteps(gateId) {
  const { arch: { side, offset }, pad } = gateLayout(gateId);
  const expedition = findExpedition(gateId);
  const frame = expedition?.gateBlock ?? ARCH;
  const veil = expedition?.veil ?? 'minecraft:iron_bars';
  const y = ISLAND_CENTRE.y;
  const steps = [];
  for (let shift = -2; shift <= 2; shift += 1) {
    const base = onSide(side, offset + shift, 0, y);
    const pillar = Math.abs(shift) === 2;
    steps.push(fill({ ...base, y: y + 1 }, { ...base, y: y + 4 }, pillar ? frame : veil));
    steps.push(block({ ...base, y: y + 5 }, frame));
  }
  if (expedition) {
    for (const cell of pad) {
      steps.push(block(cell, frame));
    }
  }
  // The sign hangs inside the wall on the arch's top, facing the island's middle.
  steps.push({ op: 'sign', at: onSide(side, offset, 1, y + 5), facing: side.inward, text: gateSignText(gateId), glowing: false });
  return steps;
}

export function buildIslandBlueprint() {
  const { x: cx, y, z: cz } = ISLAND_CENTRE;
  const h = ISLAND_HALF;
  const steps = [];
  // Clear the space first so a rebuild replaces old gates cleanly.
  steps.push(fill({ x: cx - h, y: y + 1, z: cz - h }, { x: cx + h, y: y + 6, z: cz + h }, AIR));
  // An underside that narrows as it goes down, then the floor.
  for (let depth = 3; depth >= 1; depth -= 1) {
    const inset = depth * 3;
    steps.push(fill({ x: cx - h + inset, y: y - depth, z: cz - h + inset }, { x: cx + h - inset, y: y - depth, z: cz + h - inset }, 'minecraft:stone'));
  }
  steps.push(fill({ x: cx - h, y, z: cz - h }, { x: cx + h, y, z: cz + h }, FLOOR));
  // Lights in the floor every six blocks, so nothing spawns here at night.
  for (let dx = -18; dx <= 18; dx += 6) {
    for (let dz = -18; dz <= 18; dz += 6) {
      steps.push(block({ x: cx + dx, y, z: cz + dz }, LIGHT));
    }
  }
  // The centre: a ring of polished blackstone around a lantern post.
  steps.push(fill({ x: cx - 2, y, z: cz - 2 }, { x: cx + 2, y, z: cz + 2 }, 'minecraft:polished_blackstone'));
  steps.push(block({ x: cx, y, z: cz }, LIGHT));
  steps.push(fill({ x: cx, y: y + 1, z: cz }, { x: cx, y: y + 3, z: cz }, 'minecraft:dark_oak_fence'));
  steps.push(block({ x: cx, y: y + 4, z: cz }, 'minecraft:lantern'));
  // Walls round the edge; gates and the bridge opening replace parts of them below.
  steps.push(fill({ x: cx - h, y: y + 1, z: cz - h }, { x: cx + h, y: y + 1, z: cz - h }, WALL));
  steps.push(fill({ x: cx - h, y: y + 1, z: cz + h }, { x: cx + h, y: y + 1, z: cz + h }, WALL));
  steps.push(fill({ x: cx - h, y: y + 1, z: cz - h }, { x: cx - h, y: y + 1, z: cz + h }, WALL));
  steps.push(fill({ x: cx + h, y: y + 1, z: cz - h }, { x: cx + h, y: y + 1, z: cz + h }, WALL));
  for (const gateId of GATE_ORDER) {
    steps.push(...archSteps(gateId));
  }
  // The bridge to the lobby, walled on both sides.
  steps.push(fill({ x: cx - 1, y: y + 1, z: BRIDGE.fromZ }, { x: cx + 1, y: y + 1, z: BRIDGE.fromZ }, AIR));
  steps.push(fill({ x: cx - 1, y, z: BRIDGE.fromZ + 1 }, { x: cx + 1, y, z: BRIDGE.toZ }, FLOOR));
  steps.push(fill({ x: cx - 2, y: y + 1, z: BRIDGE.fromZ + 1 }, { x: cx - 2, y: y + 1, z: BRIDGE.toZ }, WALL));
  steps.push(fill({ x: cx + 2, y: y + 1, z: BRIDGE.fromZ + 1 }, { x: cx + 2, y: y + 1, z: BRIDGE.toZ }, WALL));
  for (let z = BRIDGE.fromZ + 4; z <= BRIDGE.toZ; z += 6) {
    steps.push(block({ x: cx, y, z }, LIGHT));
  }
  return Object.freeze({
    steps,
    bounds: Object.freeze({ min: { x: cx - h, y: y - 3, z: cz - h }, max: { x: cx + h, y: y + 6, z: BRIDGE.toZ } }),
  });
}

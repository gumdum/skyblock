// The Trading Hall: one shared market south of the lobby, joined to the lobby pad by a bridge, the
// way Expedition Island sits to the north. A plaza with the Exchange counter opens onto a grid of
// plots that players buy and build their own shops on.
//
// The hall's frame (bridge, plaza, streets, walls, plot floors, lights) is pure build steps, like
// Expedition Island's. Unlike the island it never clears its area before a rebuild: no frame step
// writes inside a plot's build space, so rebuilding the hall, or growing it later, never touches a
// shop. The domain tests hold that rule.
import { LOBBY_PAD_HALF } from '../protection/lobby.js';

export const OVERWORLD = 'minecraft:overworld';
export const HALL_FLOOR_Y = 63;
// Bump when the frame's shape changes; the add-on rebuilds the frame when this or the plot count
// differs from what it last built.
export const HALL_LAYOUT_REVISION = 1;

// Plots: 8 across, 4 deep, each 11 x 11, with 3-block streets between and round them.
export const PLOT_SIZE = 11;
export const STREET = 3;
export const PLOT_COLUMNS = 8;
export const PLOT_ROWS = 4;
export const PLOT_COUNT = PLOT_COLUMNS * PLOT_ROWS;
// Players build from the block above the plot's floor up to 20 blocks high.
export const BUILD_HEIGHT = 20;
export const BUILD_MIN_Y = HALL_FLOOR_Y + 1;
export const BUILD_MAX_Y = HALL_FLOOR_Y + BUILD_HEIGHT;

const PITCH = PLOT_SIZE + STREET;
const HALL_HALF_WIDTH = Math.floor((PLOT_COLUMNS * PITCH + STREET) / 2); // 57
const BRIDGE_START_Z = LOBBY_PAD_HALF + 1; // the lobby pad's south edge, z = 4
export const PLAZA_DEPTH = 15;
const HALL_NORTH_Z = 20;
const PLAZA_SOUTH_Z = HALL_NORTH_Z + PLAZA_DEPTH - 1; // 34
const GRID_NORTH_Z = PLAZA_SOUTH_Z + 1; // 35, the first street
const HALL_SOUTH_Z = GRID_NORTH_Z + PLOT_ROWS * PITCH + STREET - 1; // 93

export const HALL_BOUNDS = Object.freeze({
  min: Object.freeze({ x: -HALL_HALF_WIDTH, y: HALL_FLOOR_Y - 3, z: HALL_NORTH_Z }),
  max: Object.freeze({ x: HALL_HALF_WIDTH, y: BUILD_MAX_Y, z: HALL_SOUTH_Z }),
});
export const BRIDGE = Object.freeze({ fromZ: BRIDGE_START_Z, toZ: HALL_NORTH_Z - 1, half: 2 });

// The Exchange counter in the middle of the plaza: a row of barrels with a sign on top, and an
// emerald pad in front where players stand to trade.
export const EXCHANGE = Object.freeze({
  pad: Object.freeze({ min: Object.freeze({ x: -1, z: 26 }), max: Object.freeze({ x: 1, z: 27 }) }),
  counter: Object.freeze({ min: Object.freeze({ x: -2, z: 28 }), max: Object.freeze({ x: 2, z: 28 }) }),
  sign: Object.freeze({ x: 0, y: HALL_FLOOR_Y + 2, z: 28 }),
  reach: 4,
});

// Where Travel puts a player: just inside the hall, looking south over the plaza.
export const HALL_ARRIVAL = Object.freeze({ x: 0.5, y: HALL_FLOOR_Y + 1, z: HALL_NORTH_Z + 2.5, yaw: 0 });

const FLOOR = 'minecraft:polished_andesite';
const UNDERSIDE = 'minecraft:stone';
const PLOT_FLOOR = 'minecraft:grass_block';
const WALL = 'minecraft:stone_brick_wall';
const LIGHT = 'minecraft:sea_lantern';
const PAD = 'minecraft:emerald_block';
const COUNTER = 'minecraft:barrel';
// Spruce, like the islands' and Expedition Island's signs; Bedrock's oak standing sign has an older id.
const SIGN = 'minecraft:spruce_standing_sign';
// A standing sign's ground_sign_direction: 8 faces north, towards a player coming down the street
// from the plaza.
const FACING_NORTH = 8;

const fill = (from, to, block) => ({ op: 'fill', from, to, block });
const block = (at, id) => ({ op: 'block', at, block: id });

export function hallSignature() {
  return `${HALL_LAYOUT_REVISION}:${PLOT_COUNT}`;
}

export function isValidPlotIndex(index) {
  return Number.isInteger(index) && index >= 0 && index < PLOT_COUNT;
}

// A plot's floor and build space. Plot 0 is the north-west corner; numbers run east, then south.
export function plotBounds(index) {
  if (!isValidPlotIndex(index)) {
    return null;
  }
  const column = index % PLOT_COLUMNS;
  const row = Math.floor(index / PLOT_COLUMNS);
  const minX = -HALL_HALF_WIDTH + STREET + column * PITCH;
  const minZ = GRID_NORTH_Z + STREET + row * PITCH;
  return Object.freeze({
    index,
    min: Object.freeze({ x: minX, y: BUILD_MIN_Y, z: minZ }),
    max: Object.freeze({ x: minX + PLOT_SIZE - 1, y: BUILD_MAX_Y, z: minZ + PLOT_SIZE - 1 }),
    floorY: HALL_FLOOR_Y,
    // The plot's sign stands in the street in front of the middle of its north side.
    signAt: Object.freeze({ x: minX + Math.floor(PLOT_SIZE / 2), y: HALL_FLOOR_Y + 1, z: minZ - 1 }),
  });
}

const cell = position => ({ x: Math.floor(position.x), y: Math.floor(position.y), z: Math.floor(position.z) });

function inColumns(x, z) {
  const inHall = x >= HALL_BOUNDS.min.x && x <= HALL_BOUNDS.max.x && z >= HALL_BOUNDS.min.z && z <= HALL_BOUNDS.max.z;
  const onBridge = Math.abs(x) <= BRIDGE.half && z >= BRIDGE.fromZ && z <= BRIDGE.toZ;
  return inHall || onBridge;
}

// The plot whose footprint (floor and everything above and below it) holds a column, or null.
function plotIndexOfColumn(x, z) {
  const across = x - (-HALL_HALF_WIDTH + STREET);
  const down = z - (GRID_NORTH_Z + STREET);
  if (across < 0 || down < 0) {
    return null;
  }
  const column = Math.floor(across / PITCH);
  const row = Math.floor(down / PITCH);
  if (column >= PLOT_COLUMNS || row >= PLOT_ROWS || across % PITCH >= PLOT_SIZE || down % PITCH >= PLOT_SIZE) {
    return null;
  }
  return row * PLOT_COLUMNS + column;
}

// Whether a position is anywhere in the hall's columns (the bridge included), at any height: the
// hall decides everything that happens there.
export function isInHall(position, dimensionId) {
  if (dimensionId !== OVERWORLD || !position) {
    return false;
  }
  const { x, z } = cell(position);
  return inColumns(x, z);
}

// What stands at a position in the hall:
//   null                                   not in the hall
//   { kind: 'plot', index, buildable }     over a plot; buildable inside its build space
//   { kind: 'frame' }                      the bridge, plaza, streets, walls, or anything else
export function hallZoneAt(position, dimensionId) {
  if (!isInHall(position, dimensionId)) {
    return null;
  }
  const { x, y, z } = cell(position);
  const index = plotIndexOfColumn(x, z);
  if (index === null) {
    return Object.freeze({ kind: 'frame' });
  }
  return Object.freeze({ kind: 'plot', index, buildable: y >= BUILD_MIN_Y && y <= BUILD_MAX_Y });
}

// The plot a player is standing on (feet on its floor or on something built on it), or null.
export function plotUnderFoot(position, dimensionId) {
  const zone = hallZoneAt(position, dimensionId);
  return zone?.kind === 'plot' && Math.floor(position.y + 0.01) >= BUILD_MIN_Y ? zone.index : null;
}

export function isAtExchange(position, dimensionId) {
  if (!isInHall(position, dimensionId)) {
    return false;
  }
  const { x, z } = cell(position);
  const { pad, reach } = EXCHANGE;
  return x >= pad.min.x - reach && x <= pad.max.x + reach && z >= pad.min.z - reach && z <= pad.max.z + reach
    && Math.abs(Math.floor(position.y + 0.01) - (HALL_FLOOR_Y + 1)) <= 2;
}

export function isExchangeCounter(position, dimensionId) {
  if (dimensionId !== OVERWORLD || !position) {
    return false;
  }
  const { x, y, z } = cell(position);
  const { counter, sign } = EXCHANGE;
  const onCounter = y === HALL_FLOOR_Y + 1 && x >= counter.min.x && x <= counter.max.x && z >= counter.min.z && z <= counter.max.z;
  return onCounter || (x === sign.x && y === sign.y && z === sign.z);
}

// The frame: everything but what players build on plots. Plot signs are not part of it (they
// change with their owners): see plotSignStep.
export function buildHallBlueprint() {
  const { min, max } = HALL_BOUNDS;
  const y = HALL_FLOOR_Y;
  const steps = [];
  // An underside that narrows as it goes down, then the floor everywhere.
  for (let depth = 3; depth >= 1; depth -= 1) {
    const inset = depth * 3;
    steps.push(fill({ x: min.x + inset, y: y - depth, z: min.z + inset }, { x: max.x - inset, y: y - depth, z: max.z - inset }, UNDERSIDE));
  }
  steps.push(fill({ x: min.x, y, z: min.z }, { x: max.x, y, z: max.z }, FLOOR));
  // Plot floors: grass, with lights so nothing spawns on them at night.
  for (let index = 0; index < PLOT_COUNT; index += 1) {
    const plot = plotBounds(index);
    steps.push(fill({ x: plot.min.x, y, z: plot.min.z }, { x: plot.max.x, y, z: plot.max.z }, PLOT_FLOOR));
    for (const dx of [2, 5, 8]) {
      for (const dz of [2, 5, 8]) {
        steps.push(block({ x: plot.min.x + dx, y, z: plot.min.z + dz }, LIGHT));
      }
    }
  }
  // Street lights: down the middle of every street, every 7 blocks.
  for (let x = min.x + 1; x <= max.x; x += PITCH) {
    for (let z = GRID_NORTH_Z + 1; z <= max.z; z += 7) {
      steps.push(block({ x, y, z }, LIGHT));
    }
  }
  for (let z = GRID_NORTH_Z + 1; z <= max.z; z += PITCH) {
    for (let x = min.x + 1; x <= max.x; x += 7) {
      steps.push(block({ x, y, z }, LIGHT));
    }
  }
  // Plaza lights.
  for (let x = min.x + 3; x <= max.x; x += 6) {
    for (const z of [HALL_NORTH_Z + 3, HALL_NORTH_Z + 11]) {
      steps.push(block({ x, y, z }, LIGHT));
    }
  }
  // The Exchange: its pad in the floor, the counter, and its sign on top.
  const { pad, counter, sign } = EXCHANGE;
  steps.push(fill({ x: pad.min.x, y, z: pad.min.z }, { x: pad.max.x, y, z: pad.max.z }, PAD));
  steps.push(fill({ x: counter.min.x, y: y + 1, z: counter.min.z }, { x: counter.max.x, y: y + 1, z: counter.max.z }, COUNTER));
  steps.push({ op: 'standing_sign', at: sign, block: SIGN, direction: FACING_NORTH, text: 'Exchange\nSell produce\nBuy seeds & more' });
  // A wall round the edge, open to the bridge.
  steps.push(fill({ x: min.x, y: y + 1, z: min.z }, { x: max.x, y: y + 1, z: min.z }, WALL));
  steps.push(fill({ x: min.x, y: y + 1, z: max.z }, { x: max.x, y: y + 1, z: max.z }, WALL));
  steps.push(fill({ x: min.x, y: y + 1, z: min.z }, { x: min.x, y: y + 1, z: max.z }, WALL));
  steps.push(fill({ x: max.x, y: y + 1, z: min.z }, { x: max.x, y: y + 1, z: max.z }, WALL));
  steps.push(fill({ x: -1, y: y + 1, z: min.z }, { x: 1, y: y + 1, z: min.z }, 'minecraft:air'));
  // The bridge from the lobby pad, walled on both sides.
  steps.push(fill({ x: -1, y, z: BRIDGE.fromZ }, { x: 1, y, z: BRIDGE.toZ }, FLOOR));
  steps.push(fill({ x: -2, y: y + 1, z: BRIDGE.fromZ }, { x: -2, y: y + 1, z: BRIDGE.toZ }, WALL));
  steps.push(fill({ x: 2, y: y + 1, z: BRIDGE.fromZ }, { x: 2, y: y + 1, z: BRIDGE.toZ }, WALL));
  for (let z = BRIDGE.fromZ + 3; z <= BRIDGE.toZ; z += 6) {
    steps.push(block({ x: 0, y, z }, LIGHT));
  }
  // Two tiles, so the hall's own area never overlaps the lobby's loaded chunks: the bridge (which
  // reaches the pad), then the hall.
  const maxZ = step => Math.max(step.from?.z ?? step.at.z, step.to?.z ?? step.at.z);
  const bridgeBounds = Object.freeze({ min: { x: -BRIDGE.half, y: y - 1, z: BRIDGE.fromZ }, max: { x: BRIDGE.half, y: y + 1, z: BRIDGE.toZ } });
  const hallBounds = Object.freeze({ min: { x: min.x, y: min.y, z: min.z }, max: { x: max.x, y: y + 2, z: max.z } });
  return Object.freeze({
    steps,
    bounds: Object.freeze({ min: { x: min.x, y: min.y, z: BRIDGE.fromZ }, max: { x: max.x, y: y + 2, z: max.z } }),
    hallBounds,
    tiles: Object.freeze([
      Object.freeze({ bounds: bridgeBounds, steps: steps.filter(step => maxZ(step) < min.z) }),
      Object.freeze({ bounds: hallBounds, steps: steps.filter(step => maxZ(step) >= min.z) }),
    ]),
  });
}

// A plot's sign: its number, and who owns it or that it is for sale.
export function plotSignText(index, plot, price) {
  const owner = plot?.ownerId && plot.state !== 'clearing' ? plot.ownerName || 'Taken' : '';
  if (owner) {
    return `Plot ${index + 1}\n${owner}`;
  }
  if (plot?.state === 'clearing') {
    return `Plot ${index + 1}\nBeing cleared`;
  }
  return `Plot ${index + 1}\nFor sale\n${price} coins`;
}

export function plotSignStep(index, plot, price) {
  const bounds = plotBounds(index);
  return Object.freeze({ op: 'standing_sign', at: bounds.signAt, block: SIGN, direction: FACING_NORTH, text: plotSignText(index, plot, price) });
}

// The steps that empty a plot's build space after its owner's chests have been counted (`drain`):
// everything players built goes, the floor stays.
export function plotClearingSteps(index) {
  const bounds = plotBounds(index);
  return [
    { op: 'drain', index, from: bounds.min, to: bounds.max },
    fill(bounds.min, bounds.max, 'minecraft:air'),
  ];
}

// The area a plot job loads: the plot, its sign, and a block of margin.
export function plotJobBounds(index) {
  const bounds = plotBounds(index);
  return Object.freeze({
    min: { x: bounds.min.x - 1, y: HALL_FLOOR_Y, z: bounds.signAt.z },
    max: { x: bounds.max.x + 1, y: BUILD_MAX_Y, z: bounds.max.z + 1 },
  });
}

// Turns one island (theme + placement + seed) into ordered, absolute build steps. Pure data:
// the application layer hands these steps to whatever writes blocks into the world.
//
// Step shapes:
//   { op: 'fill', from: {x,y,z}, to: {x,y,z}, block }
//   { op: 'block', at: {x,y,z}, block, states? }   (states: block states, e.g. a wall's connections)
//   { op: 'feature', at: {x,y,z}, name, fallbackBlock }
//   { op: 'entity', at: {x,y,z}, type, event? }   (event: the spawn event, e.g. a frog's colour)
//   { op: 'standing_sign', at: {x,y,z}, block, direction, text }   (direction: ground_sign_direction,
//                                           0 to 15, sixteenths of a turn from facing south)
//   { op: 'chest', at: {x,y,z}, facing, items: [{ item, amount }] }   (facing: the side its lid
//                                           opens towards, north, south, east, or west)
import { islandColumns } from './island-shape.js';
import { treeBlocks, TREE_FOOTPRINT } from './tree-shapes.js';
import { themeById } from './biome-themes.js';
import { createRandom, deriveSeed } from '../shared/value-objects/seeded-random.js';
import { DomainError } from '../shared/errors/domain-error.js';
import { PAD_BLOCK, padUnder } from './home-pad.js';

const AIR = 'minecraft:air';
// Bedrock still names the sugar cane *block* reeds; only the item is minecraft:sugar_cane.
export const SUGAR_CANE_BLOCK = 'minecraft:reeds';
const WATER = 'minecraft:water';
const MAGMA = 'minecraft:magma';
const POTENT_SULFUR = 'minecraft:potent_sulfur';
const PLANTABLE_FOR_CANE = new Set(['minecraft:sand', 'minecraft:red_sand', 'minecraft:dirt', 'minecraft:grass_block', 'minecraft:mud']);
// Blocks that fall when nothing holds them up. An island floats over the void, so every column
// that would start with one of these stands on a solid block instead.
export const FALLING_BLOCKS = Object.freeze(new Set([
  'minecraft:sand', 'minecraft:red_sand', 'minecraft:gravel', 'minecraft:suspicious_sand', 'minecraft:suspicious_gravel',
]));
const SUPPORT_FALLBACK = 'minecraft:stone';
const SUBSURFACE_DEPTH = 3;
// Spruce, like Expedition Island's signs; Bedrock's oak standing sign has an older id.
const STANDING_SIGN = 'minecraft:spruce_standing_sign';
// The side a block's front faces, by its direction from the block.
const CARDINAL = Object.freeze({ '1,0': 'east', '-1,0': 'west', '0,1': 'south', '0,-1': 'north' });
// How far from the island's centre (where the player spawns) its signs (and chest) stand.
const SIGN_DISTANCE = [2, 3.3];

const key = (x, z) => `${x},${z}`;
const NEIGHBOURS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const ALL_NEIGHBOURS = [...NEIGHBOURS, [1, 1], [1, -1], [-1, 1], [-1, -1]];
const WALL_SIDES = [['wall_connection_type_east', 1, 0], ['wall_connection_type_west', -1, 0], ['wall_connection_type_south', 0, 1], ['wall_connection_type_north', 0, -1]];

function chooseSurface(theme, random) {
  return theme.surfaceMix ? random.weighted(theme.surfaceMix).block : theme.surface;
}

function coreBlockAt(theme, y) {
  if (theme.coreBands?.length) {
    const bands = theme.coreBands;
    return bands[((y % bands.length) + bands.length) % bands.length];
  }
  return theme.core;
}

// The deepslate kind of each ore, for ores that land in a theme's deepslate layers.
const DEEPSLATE_ORES = Object.freeze(new Map(
  ['coal', 'iron', 'copper', 'gold', 'redstone', 'lapis', 'diamond', 'emerald']
    .map(name => [`minecraft:${name}_ore`, `minecraft:deepslate_${name}_ore`]),
));

// Deepslate layers (Stony Peaks): the bottom `layers` blocks of a column, never its top block.
function deepslateTop(theme, column) {
  return Math.min(column.bottom + theme.deepslate.layers - 1, column.top - 1);
}

// What goes under a column whose blocks would otherwise fall into the void.
function supportBlockAt(theme, y) {
  const core = coreBlockAt(theme, y);
  return FALLING_BLOCKS.has(core) ? SUPPORT_FALLBACK : core;
}

export function buildIslandBlueprint({ archipelagoCenter, island }) {
  const theme = themeById(island.themeId);
  if (!theme) {
    throw new DomainError('unknown_theme', `No theme named ${island.themeId}`);
  }
  const random = createRandom(deriveSeed(island.seed, 'blueprint'));
  const cx = archipelagoCenter.x + island.offset.dx;
  const cy = archipelagoCenter.y + island.offset.dy;
  const cz = archipelagoCenter.z + island.offset.dz;

  // Column model, in absolute coordinates, editable while we plan.
  const columns = new Map();
  for (const column of islandColumns({ seed: island.seed, radius: island.radius, depth: theme.depth })) {
    let top = column.top;
    if (theme.peak && column.edge < 0.6) {
      top += Math.round(random.int(theme.peak.height[0], theme.peak.height[1]) * (1 - column.edge / 0.6) * 0.8);
    }
    columns.set(key(cx + column.dx, cz + column.dz), {
      x: cx + column.dx,
      z: cz + column.dz,
      top: cy + top,
      bottom: cy + column.bottom,
      edge: column.edge,
      surface: chooseSurface(theme, random),
    });
  }

  const steps = [];
  const occupied = new Set();      // surface cells with something standing on them
  const poolCells = new Set();     // cells holding liquid
  const nearLiquid = new Set();    // cells next to liquid (keep flammables and trees away)
  const replacements = [];         // single-block overrides applied after terrain
  const interior = [...columns.values()].filter(column => column.edge < 0.7);

  // Pools: carve into the surface, never above a missing block, rim the edge.
  for (const pool of theme.pools ?? []) {
    const size = random.int(pool.size[0], pool.size[1]);
    let plan = null;
    for (const start of random.shuffle(interior.filter(c => c.edge < 0.45 && !poolCells.has(key(c.x, c.z)))).slice(0, 25)) {
      plan = planPool(start, size, columns, poolCells, random);
      if (plan) {
        break;
      }
    }
    if (!plan) {
      continue;
    }
    const { cells, ring, level } = plan;
    for (const cell of cells) {
      cell.pool = { level, liquid: pool.liquid };
      poolCells.add(key(cell.x, cell.z));
      occupied.add(key(cell.x, cell.z));
    }
    // Banks are flattened to the water line so the pool is sealed and cane can grow beside it.
    for (const neighbour of ring) {
      neighbour.top = level;
      nearLiquid.add(key(neighbour.x, neighbour.z));
      if (pool.rim) {
        neighbour.surface = pool.rim;
      }
    }
    // Lava ignites flammables up to two blocks away; keep plants clear of it.
    if (pool.liquid === 'minecraft:lava') {
      for (const cell of cells) {
        for (let dx = -2; dx <= 2; dx += 1) {
          for (let dz = -2; dz <= 2; dz += 1) {
            nearLiquid.add(key(cell.x + dx, cell.z + dz));
          }
        }
      }
    }
    // A geyser (Sulfur Caves): magma under potent sulfur right under the water, as the game
    // builds them; it erupts now and then and throws whatever stands over it up into the air.
    if (pool.geyser) {
      const deep = cells.filter(cell => cell.bottom <= level - 2);
      if (deep.length) {
        const vent = random.pick(deep);
        replacements.push({ op: 'block', at: { x: vent.x, y: level - 2, z: vent.z }, block: MAGMA });
        replacements.push({ op: 'block', at: { x: vent.x, y: level - 1, z: vent.z }, block: POTENT_SULFUR });
      }
    }
    // A crust (Ice Caves): brittle ice over the pool and its water one block lower, as the game
    // lays a crevasse. Only where there is ground under that water; elsewhere the crust sits on
    // the ground.
    if (pool.crust) {
      for (const cell of cells) {
        if (cell.bottom <= level - 2) {
          replacements.push({ op: 'block', at: { x: cell.x, y: level - 1, z: cell.z }, block: pool.liquid });
        }
        replacements.push({ op: 'block', at: { x: cell.x, y: level, z: cell.z }, block: pool.crust });
      }
    }
    if (pool.lily) {
      for (const cell of cells) {
        if (random.chance(0.4)) {
          replacements.push({ op: 'block', at: { x: cell.x, y: level + 1, z: cell.z }, block: 'minecraft:waterlily' });
        }
      }
    }
  }

  // Patches swap the surface block on a few random cells (ice, clay, gravel, snow).
  for (const patch of theme.patches ?? []) {
    const count = random.int(patch.count[0], patch.count[1]);
    for (const cell of random.shuffle(interior.filter(c => !poolCells.has(key(c.x, c.z)))).slice(0, count)) {
      cell.surface = patch.block;
    }
  }

  // Terrain: one fill per run of identical blocks in each column.
  for (const column of columns.values()) {
    const top = column.pool ? column.pool.level : column.top;
    const runs = [];
    for (let y = column.bottom; y <= top; y += 1) {
      let block;
      if (y === top) {
        block = column.pool ? column.pool.liquid : column.surface;
      } else if (y >= top - SUBSURFACE_DEPTH) {
        block = theme.subsurface;
      } else {
        block = coreBlockAt(theme, y);
      }
      if (y === column.bottom && FALLING_BLOCKS.has(block)) {
        block = supportBlockAt(theme, y);
      }
      const last = runs[runs.length - 1];
      if (last && last.block === block && last.to === y - 1) {
        last.to = y;
      } else {
        runs.push({ block, from: y, to: y });
      }
    }
    for (const run of runs) {
      steps.push({ op: 'fill', from: { x: column.x, y: run.from, z: column.z }, to: { x: column.x, y: run.to, z: column.z }, block: run.block });
    }
    if (column.pool && column.top > column.pool.level) {
      steps.push({ op: 'fill', from: { x: column.x, y: column.pool.level + 1, z: column.z }, to: { x: column.x, y: column.top, z: column.z }, block: AIR });
    }
  }

  // Ores: hidden in the core, a few exposed on top so a bare start can reach them.
  for (const ore of theme.ores ?? []) {
    const count = random.int(ore.count[0], ore.count[1]);
    const exposed = Math.min(count, ore.exposed ?? 0);
    const solid = random.shuffle(interior.filter(c => !poolCells.has(key(c.x, c.z)) && !c.pool));
    for (let index = 0; index < count && index < solid.length; index += 1) {
      const column = solid[index];
      if (index < exposed) {
        column.surface = ore.block;
        steps.push({ op: 'block', at: { x: column.x, y: column.top, z: column.z }, block: ore.block });
      } else if (column.top - column.bottom >= 4) {
        const y = random.int(column.bottom + 1, column.top - SUBSURFACE_DEPTH - 1);
        steps.push({ op: 'block', at: { x: column.x, y, z: column.z }, block: ore.block });
      }
    }
  }

  // Pockets (Ice Caves): a small blob of deepslate or stone in the core with an ore at its heart.
  // The first is always the first kind (deepslate). Its own random stream, so islands without
  // pockets draw the same numbers as before.
  if (theme.pockets) {
    const pocketRandom = createRandom(deriveSeed(island.seed, 'pockets'));
    const inCore = (x, y, z) => {
      const column = columns.get(key(x, z));
      return Boolean(column) && !poolCells.has(key(x, z)) && y > column.bottom && y < column.top - SUBSURFACE_DEPTH;
    };
    const roomy = interior.filter(c => !poolCells.has(key(c.x, c.z)) && c.top - c.bottom >= SUBSURFACE_DEPTH + 2);
    const count = pocketRandom.int(theme.pockets.count[0], theme.pockets.count[1]);
    const taken = new Set();         // pocket blocks already placed; a later pocket never overwrites one
    const at3 = (x, y, z) => `${x},${y},${z}`;
    for (const [index, column] of pocketRandom.shuffle(roomy).slice(0, count).entries()) {
      const kind = index === 0 ? theme.pockets.kinds[0] : pocketRandom.pick(theme.pockets.kinds);
      const y = pocketRandom.int(column.bottom + 1, column.top - SUBSURFACE_DEPTH - 1);
      const ore = pocketRandom.pick(kind.ores);
      if (taken.has(at3(column.x, y, column.z))) {
        continue;
      }
      for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
        const [x, by, z] = [column.x + dx, y + dy, column.z + dz];
        if (inCore(x, by, z) && !taken.has(at3(x, by, z))) {
          steps.push({ op: 'block', at: { x, y: by, z }, block: kind.block });
          taken.add(at3(x, by, z));
        }
      }
      steps.push({ op: 'block', at: { x: column.x, y, z: column.z }, block: ore });
      taken.add(at3(column.x, y, column.z));
    }
  }

  // Spikes (ice spikes): tall pillars with a shorter collar.
  if (theme.spikes) {
    const count = random.int(theme.spikes.count[0], theme.spikes.count[1]);
    for (const column of random.shuffle(interior.filter(c => c.edge < 0.55)).slice(0, count)) {
      const height = random.int(theme.spikes.height[0], theme.spikes.height[1]);
      steps.push({ op: 'fill', from: { x: column.x, y: column.top + 1, z: column.z }, to: { x: column.x, y: column.top + height, z: column.z }, block: theme.spikes.block });
      occupied.add(key(column.x, column.z));
      for (const [dx, dz] of NEIGHBOURS) {
        const side = columns.get(key(column.x + dx, column.z + dz));
        if (side && !occupied.has(key(side.x, side.z))) {
          steps.push({ op: 'fill', from: { x: side.x, y: side.top + 1, z: side.z }, to: { x: side.x, y: side.top + Math.max(1, Math.floor(height / 3)), z: side.z }, block: theme.spikes.block });
          occupied.add(key(side.x, side.z));
        }
      }
    }
  }

  // A wall round the edge (Sulfur Caves; Gumdum, 2026-12-08: "A, wall"). Sulfur cubes bounce
  // about without minding ledges, and without it they hop off into the void within a minute.
  // Every edge column (one missing any neighbour, diagonals too, so the ring has no diagonal
  // gaps) gets a wall reaching `rim.height` blocks above its highest neighbour; the top wall
  // block stands half a block taller again. Walls join their ring neighbours. Sulfur cubes
  // bounce up to about 3.5 blocks: on the throwaway server (2026-12-08) they cleared a 1-high
  // wall within 30 s and a 2-high one now and then, but stayed inside a 3-high one.
  if (theme.rim) {
    const rim = [...columns.values()].filter(column => ALL_NEIGHBOURS.some(([dx, dz]) => !columns.has(key(column.x + dx, column.z + dz))));
    const wallTop = new Map();
    for (const column of rim) {
      const tops = ALL_NEIGHBOURS.map(([dx, dz]) => columns.get(key(column.x + dx, column.z + dz))).filter(Boolean)
        .map(neighbour => (neighbour.pool ? neighbour.pool.level : neighbour.top));
      wallTop.set(key(column.x, column.z), Math.max(column.top, ...tops) + (theme.rim.height ?? 1));
      occupied.add(key(column.x, column.z));
    }
    const wallAt = (x, y, z) => wallTop.has(key(x, z)) && y > columns.get(key(x, z)).top && y <= wallTop.get(key(x, z));
    for (const column of rim) {
      for (let y = column.top + 1; y <= wallTop.get(key(column.x, column.z)); y += 1) {
        const states = { wall_post_bit: true };
        for (const [name, dx, dz] of WALL_SIDES) {
          states[name] = wallAt(column.x + dx, y, column.z + dz) ? 'short' : 'none';
        }
        steps.push({ op: 'block', at: { x: column.x, y, z: column.z }, block: theme.rim.block, states });
      }
    }
  }

  // Trees keep their footprint inside the island and away from liquid and each other.
  const trees = [];
  for (const tree of theme.trees ?? []) {
    const count = random.int(tree.count[0], tree.count[1]);
    const footprint = TREE_FOOTPRINT[tree.kind] ?? 2;
    const maxEdge = Math.max(0.2, 0.75 - footprint / Math.max(island.radius, 1));
    const free = c => !occupied.has(key(c.x, c.z)) && !nearLiquid.has(key(c.x, c.z));
    // Home is small: its one tree goes just off centre so the player spawns beside it, not
    // inside it. Everywhere else trees keep their canopy over the island.
    const options = island.id === 'home'
      ? [...columns.values()].filter(c => free(c) && Math.hypot(c.x - cx, c.z - cz) >= 2 && Math.hypot(c.x - cx, c.z - cz) <= 2.9)
      : interior.filter(c => free(c) && c.edge <= maxEdge);
    let planted = 0;
    for (const column of random.shuffle(options)) {
      if (planted >= count) {
        break;
      }
      if (trees.some(other => Math.hypot(other.x - column.x, other.z - column.z) < footprint + other.footprint + 1)) {
        continue;
      }
      trees.push({ x: column.x, z: column.z, footprint });
      occupied.add(key(column.x, column.z));
      planted += 1;
      // `hearts`: how many of these trees get a creaking heart (Pale Garden's first pale oak).
      const options = tree.hearts && planted <= tree.hearts ? { heart: true } : {};
      for (const block of treeBlocks(tree.kind, random.fork(`tree-${column.x}-${column.z}`), options)) {
        // onGround (a fallen log): on the ground of its own column, if it has dry ground.
        const under = block.onGround ? columns.get(key(column.x + block.dx, column.z + block.dz)) : column;
        if (!under || (block.onGround && (under.pool || poolCells.has(key(under.x, under.z))))) {
          continue;
        }
        steps.push({ op: 'block', at: { x: column.x + block.dx, y: under.top + block.dy, z: column.z + block.dz }, block: block.block, ...(block.states ? { states: { ...block.states } } : {}) });
        if (block.dy === 1) {
          occupied.add(key(column.x + block.dx, column.z + block.dz));
        }
      }
    }
  }

  const freeSurface = () => random.shuffle(interior.filter(c => !occupied.has(key(c.x, c.z)) && !poolCells.has(key(c.x, c.z))));

  // Signs and the starter chest (the home island's welcome): side by side, a few steps from the
  // spawn, facing it, the chest on the right.
  const row = [...(theme.signs ?? []).map(text => ({ text })), ...(theme.chest ? [{ items: theme.chest }] : [])];
  if (row.length) {
    const placed = placeSigns({ signs: row, columns, occupied, poolCells, nearLiquid, filled: filledBlocks(steps), cx, cz, random });
    for (const sign of placed) {
      steps.push(sign);
      occupied.add(key(sign.at.x, sign.at.z));
    }
  }

  // Single standing blocks (bee nest, melons).
  for (const item of theme.blocks ?? []) {
    const count = random.int(item.count[0], item.count[1]);
    for (const column of freeSurface().slice(0, count)) {
      steps.push({ op: 'block', at: { x: column.x, y: column.top + 1, z: column.z }, block: item.block });
      occupied.add(key(column.x, column.z));
    }
  }

  // Vanilla features (bamboo) with a plain block fallback if the feature cannot be placed.
  for (const feature of theme.features ?? []) {
    const count = random.int(feature.count[0], feature.count[1]);
    for (const column of freeSurface().slice(0, count)) {
      steps.push({ op: 'feature', at: { x: column.x, y: column.top + 1, z: column.z }, name: feature.name, fallbackBlock: feature.fallbackBlock });
      occupied.add(key(column.x, column.z));
    }
  }

  // Stalks (bamboo): columns of one block standing on the surface.
  for (const stalk of theme.stalks ?? []) {
    const count = random.int(stalk.count[0], stalk.count[1]);
    for (const column of freeSurface().slice(0, count)) {
      const height = random.int(stalk.height[0], stalk.height[1]);
      steps.push({ op: 'fill', from: { x: column.x, y: column.top + 1, z: column.z }, to: { x: column.x, y: column.top + height, z: column.z }, block: stalk.block });
      occupied.add(key(column.x, column.z));
    }
  }

  // Sugar cane on plantable ground directly beside water.
  if (theme.sugarCane) {
    let canes = 0;
    for (const column of freeSurface()) {
      if (canes >= 4) {
        break;
      }
      const besideWater = NEIGHBOURS.some(([dx, dz]) => {
        const neighbour = columns.get(key(column.x + dx, column.z + dz));
        return neighbour?.pool?.liquid === WATER && neighbour.pool.level === column.top;
      });
      if (!besideWater || !PLANTABLE_FOR_CANE.has(column.surface)) {
        continue;
      }
      const height = random.int(1, 3);
      steps.push({ op: 'fill', from: { x: column.x, y: column.top + 1, z: column.z }, to: { x: column.x, y: column.top + height, z: column.z }, block: SUGAR_CANE_BLOCK });
      occupied.add(key(column.x, column.z));
      canes += 1;
    }
  }

  // Scatter: grass, flowers, cactus (spaced), dead bushes, carpets.
  for (const scatter of theme.scatter ?? []) {
    const place = column => {
      steps.push({ op: 'block', at: { x: column.x, y: column.top + 1, z: column.z }, block: random.pick(scatter.blocks), ...(scatter.states ? { states: { ...scatter.states } } : {}) });
      occupied.add(key(column.x, column.z));
    };
    const missed = [];
    let placed = 0;
    for (const column of interior) {
      const cell = key(column.x, column.z);
      // `on`: only on these ground blocks (ice crystals on packed ice). Checked first, and only
      // for scatters that name it, so other islands draw the same random numbers as before.
      if (scatter.on && !scatter.on.includes(column.surface)) {
        continue;
      }
      if (occupied.has(cell) || poolCells.has(cell) || nearLiquid.has(cell)) {
        continue;
      }
      if (!random.chance(scatter.density)) {
        missed.push(column);
        continue;
      }
      if (scatter.spaced && NEIGHBOURS.some(([dx, dz]) => occupied.has(key(column.x + dx, column.z + dz)))) {
        continue;
      }
      place(column);
      placed += 1;
    }
    // `min`: at least this many, on cells the dice passed over (every Ice Caves island glows).
    // Only scatters that name it draw again, so other islands keep their numbers.
    if (scatter.min && placed < scatter.min) {
      for (const column of random.shuffle(missed.filter(c => !occupied.has(key(c.x, c.z)))).slice(0, scatter.min - placed)) {
        place(column);
      }
    }
  }

  // Hanging: a block under the island's own core (icicles under packed ice), away from the rim.
  // Its own random stream, so islands without it draw the same numbers as before.
  if (theme.hanging) {
    const hangRandom = createRandom(deriveSeed(island.seed, 'hanging'));
    for (const column of interior) {
      if (column.top - column.bottom <= SUBSURFACE_DEPTH + 1 || FALLING_BLOCKS.has(coreBlockAt(theme, column.bottom))) {
        continue;
      }
      if (hangRandom.chance(theme.hanging.density)) {
        steps.push({ op: 'block', at: { x: column.x, y: column.bottom - 1, z: column.z }, block: theme.hanging.block, ...(theme.hanging.states ? { states: { ...theme.hanging.states } } : {}) });
      }
    }
  }

  // Snow cover goes on every remaining open surface cell.
  if (theme.cover) {
    for (const column of columns.values()) {
      const cell = key(column.x, column.z);
      if (!occupied.has(cell) && !poolCells.has(cell)) {
        steps.push({ op: 'block', at: { x: column.x, y: column.top + 1, z: column.z }, block: theme.cover });
      }
    }
  }

  steps.push(...replacements);

  // Signature animals last, standing on open ground (or in the pool for aquatic ones).
  for (const mob of theme.mobs ?? []) {
    const count = random.int(mob.count[0], mob.count[1]);
    const places = mob.inPool
      ? random.shuffle([...columns.values()].filter(c => c.pool?.liquid === WATER))
      : freeSurface();
    for (const column of places.slice(0, count)) {
      const y = mob.inPool ? column.pool.level : column.top + 1;
      steps.push({ op: 'entity', at: { x: column.x + 0.5, y, z: column.z + 0.5 }, type: mob.type, ...(mob.event ? { event: mob.event } : {}) });
    }
  }

  // Deepslate layers go after everything else, so every step before them is the same as in a
  // plan made before they were added: a build saved part-way resumes at the same step. The
  // hidden ores that fell in them come back as their deepslate kind.
  if (theme.deepslate) {
    const buried = steps.filter(step => step.op === 'block' && DEEPSLATE_ORES.has(step.block));
    for (const column of columns.values()) {
      const to = deepslateTop(theme, column);
      if (to >= column.bottom) {
        steps.push({ op: 'fill', from: { x: column.x, y: column.bottom, z: column.z }, to: { x: column.x, y: to, z: column.z }, block: theme.deepslate.block });
      }
    }
    for (const ore of buried) {
      const column = columns.get(key(ore.at.x, ore.at.z));
      if (ore.at.y <= deepslateTop(theme, column)) {
        steps.push({ ...ore, block: DEEPSLATE_ORES.get(ore.block) });
      }
    }
  }

  const spawn = findSpawn(steps, columns, cx, cy, cz);
  // The home pad (home-pad.js): the block under the spawn turns to bedrock, last of all, so a
  // home island saved part-way before pads resumes at the same step and still gets it.
  if (island.id === 'home') {
    steps.push({ op: 'block', at: padUnder(spawn), block: PAD_BLOCK });
  }

  return Object.freeze({
    islandId: island.id,
    themeId: theme.id,
    centre: { x: cx, y: cy, z: cz },
    spawn,
    bounds: boundsOf(steps),
    steps,
  });
}

// The standing-sign direction (0 to 15) for a sign whose front faces (fx, fz): 0 faces south (+z),
// 4 west, 8 north, 12 east.
export function signDirectionFacing(fx, fz) {
  const sixteenths = Math.round((Math.atan2(-fx, fz) * 8) / Math.PI);
  return ((sixteenths % 16) + 16) % 16;
}

// A row of signs ({ text }) and chests ({ items }), left to right as seen from the centre, on free level ground SIGN_DISTANCE from
// it, each facing back towards it. Empty when the island has no room for the whole row.
// filled: blocks already planned, so a sign never shares its block with a low branch or leaves.
function placeSigns({ signs, columns, occupied, poolCells, nearLiquid, filled, cx, cz, random }) {
  const usable = column => column && !column.pool && !occupied.has(key(column.x, column.z))
    && !poolCells.has(key(column.x, column.z)) && !nearLiquid.has(key(column.x, column.z))
    && !filled.has(`${column.x},${column.top + 1},${column.z}`);
  const starts = random.shuffle([...columns.values()].filter(column => {
    const distance = Math.hypot(column.x - cx, column.z - cz);
    return usable(column) && distance >= SIGN_DISTANCE[0] && distance <= SIGN_DISTANCE[1];
  }));
  for (const first of starts) {
    const dx = first.x - cx;
    const dz = first.z - cz;
    // Looking out from the centre along the nearer axis; the row runs to the viewer's right.
    const out = Math.abs(dx) >= Math.abs(dz) ? { x: Math.sign(dx), z: 0 } : { x: 0, z: Math.sign(dz) };
    const right = { x: -out.z, z: out.x };
    const row = signs.map((_, index) => columns.get(key(first.x + right.x * index, first.z + right.z * index)));
    if (!row.every(column => usable(column) && column.top === first.top && Math.hypot(column.x - cx, column.z - cz) >= SIGN_DISTANCE[0])) {
      continue;
    }
    const direction = signDirectionFacing(-out.x, -out.z);
    const facing = CARDINAL[`${-out.x + 0},${-out.z + 0}`];
    return row.map((column, index) => {
      const at = { x: column.x, y: column.top + 1, z: column.z };
      return signs[index].items
        ? { op: 'chest', at, facing, items: signs[index].items.map(entry => ({ ...entry })) }
        : { op: 'standing_sign', at, block: STANDING_SIGN, direction, text: signs[index].text };
    });
  }
  return [];
}

// "x,y,z" of every block the steps so far leave filled (single-column fills, as planned here).
function filledBlocks(steps) {
  const filled = new Set();
  for (const step of steps) {
    if (step.op === 'standing_sign' || step.op === 'chest' || (step.op === 'block' && step.block !== AIR)) {
      filled.add(`${step.at.x},${step.at.y},${step.at.z}`);
    } else if (step.op === 'fill' && step.block !== AIR) {
      for (let y = step.from.y; y <= step.to.y; y += 1) {
        filled.add(`${step.from.x},${y},${step.from.z}`);
      }
    }
  }
  return filled;
}

// The open spot nearest the centre with solid ground below and two free blocks above.
function findSpawn(steps, columns, cx, cy, cz) {
  const filled = filledBlocks(steps);
  const candidates = [...columns.values()]
    .filter(column => !column.pool)
    .sort((a, b) => Math.hypot(a.x - cx, a.z - cz) - Math.hypot(b.x - cx, b.z - cz));
  for (const column of candidates) {
    const feet = `${column.x},${column.top + 1},${column.z}`;
    const head = `${column.x},${column.top + 2},${column.z}`;
    if (!filled.has(feet) && !filled.has(head)) {
      return { x: column.x + 0.5, y: column.top + 1, z: column.z + 0.5 };
    }
  }
  return { x: cx + 0.5, y: cy + 1, z: cz + 0.5 };
}

// Grows a pool from `start` and checks it is sealed: every pool cell has solid ground below the
// water and every bank cell (4-neighbour) exists with solid ground at the water level.
function planPool(start, size, columns, takenPools, random) {
  const cells = [start];
  const chosen = new Set([key(start.x, start.z)]);
  for (let guard = 0; cells.length < size && guard < 40; guard += 1) {
    const base = random.pick(cells);
    const [dx, dz] = random.pick(NEIGHBOURS);
    const next = columns.get(key(base.x + dx, base.z + dz));
    if (next && !chosen.has(key(next.x, next.z)) && !takenPools.has(key(next.x, next.z)) && next.edge < 0.6) {
      cells.push(next);
      chosen.add(key(next.x, next.z));
    }
  }
  const ring = new Map();
  for (const cell of cells) {
    for (const [dx, dz] of NEIGHBOURS) {
      const neighbourKey = key(cell.x + dx, cell.z + dz);
      if (chosen.has(neighbourKey)) {
        continue;
      }
      const neighbour = columns.get(neighbourKey);
      if (!neighbour || takenPools.has(neighbourKey)) {
        return null;
      }
      ring.set(neighbourKey, neighbour);
    }
  }
  const banks = [...ring.values()];
  const level = Math.min(...cells.map(c => c.top), ...banks.map(c => c.top));
  if (!cells.every(c => c.bottom < level) || !banks.every(c => c.bottom < level)) {
    return null;
  }
  return { cells, ring: banks, level };
}

function boundsOf(steps) {
  const min = { x: Infinity, y: Infinity, z: Infinity };
  const max = { x: -Infinity, y: -Infinity, z: -Infinity };
  for (const step of steps) {
    for (const point of [step.at, step.from, step.to]) {
      if (!point) {
        continue;
      }
      for (const axis of ['x', 'y', 'z']) {
        min[axis] = Math.min(min[axis], Math.floor(point[axis]));
        max[axis] = Math.max(max[axis], Math.floor(point[axis]));
      }
    }
  }
  return { min, max };
}

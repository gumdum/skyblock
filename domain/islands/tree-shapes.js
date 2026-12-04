// Procedural tree shapes. Each returns blocks relative to the ground block the tree stands on
// (dy = 1 is the first block above the ground). Leaves use the species' own leaf block so
// players get the right saplings.

const M = id => `minecraft:${id}`;

function put(list, dx, dy, dz, block) {
  list.push({ dx, dy, dz, block });
}

function trunk(list, height, log, startDy = 1, dx = 0, dz = 0) {
  for (let dy = startDy; dy < startDy + height; dy += 1) {
    put(list, dx, dy, dz, log);
  }
}

// A rounded leaf layer, skipping corners on wider layers for a natural silhouette.
function leafLayer(list, cx, dy, cz, radius, leaf, random, cornerChance = 0.35) {
  for (let dx = -radius; dx <= radius; dx += 1) {
    for (let dz = -radius; dz <= radius; dz += 1) {
      const corner = Math.abs(dx) === radius && Math.abs(dz) === radius;
      if (corner && !random.chance(cornerChance)) {
        continue;
      }
      if (dx === 0 && dz === 0 && cx === 0 && cz === 0) {
        continue; // trunk position is handled by the caller
      }
      put(list, cx + dx, dy, cz + dz, leaf);
    }
  }
}

function roundTree(random, log, leaf, minHeight, maxHeight) {
  const blocks = [];
  const height = random.int(minHeight, maxHeight);
  trunk(blocks, height, log);
  leafLayer(blocks, 0, height - 2, 0, 2, leaf, random);
  leafLayer(blocks, 0, height - 1, 0, 2, leaf, random);
  leafLayer(blocks, 0, height, 0, 1, leaf, random, 0);
  leafLayer(blocks, 0, height + 1, 0, 1, leaf, random, 0);
  put(blocks, 0, height + 1, 0, leaf);
  return blocks;
}

function spruceTree(random) {
  const blocks = [];
  const height = random.int(6, 8);
  trunk(blocks, height, M('spruce_log'));
  let radius = 1;
  for (let dy = height; dy >= 3; dy -= 1) {
    leafLayer(blocks, 0, dy, 0, radius, M('spruce_leaves'), random, 0);
    radius = radius === 1 ? 2 : 1;
  }
  put(blocks, 0, height + 1, 0, M('spruce_leaves'));
  return blocks;
}

function jungleTree(random) {
  const blocks = [];
  const height = random.int(8, 11);
  trunk(blocks, height, M('jungle_log'));
  leafLayer(blocks, 0, height - 2, 0, 3, M('jungle_leaves'), random, 0.2);
  leafLayer(blocks, 0, height - 1, 0, 2, M('jungle_leaves'), random);
  leafLayer(blocks, 0, height, 0, 2, M('jungle_leaves'), random);
  leafLayer(blocks, 0, height + 1, 0, 1, M('jungle_leaves'), random, 0);
  put(blocks, 0, height, 0, M('jungle_leaves'));
  put(blocks, 0, height + 1, 0, M('jungle_leaves'));
  return blocks;
}

function acaciaTree(random) {
  const blocks = [];
  const straight = random.int(3, 4);
  trunk(blocks, straight, M('acacia_log'));
  const [dirX, dirZ] = random.pick([[1, 0], [-1, 0], [0, 1], [0, -1]]);
  let x = 0;
  let z = 0;
  let dy = straight + 1;
  for (let step = 0; step < 2; step += 1) {
    x += dirX;
    z += dirZ;
    put(blocks, x, dy, z, M('acacia_log'));
    dy += 1;
  }
  leafLayer(blocks, x, dy, z, 2, M('acacia_leaves'), random, 0.2);
  leafLayer(blocks, x, dy + 1, z, 1, M('acacia_leaves'), random, 0);
  put(blocks, x, dy + 1, z, M('acacia_leaves'));
  return blocks;
}

function darkOakTree(random) {
  const blocks = [];
  const height = random.int(6, 8);
  for (const [dx, dz] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
    trunk(blocks, height, M('dark_oak_log'), 1, dx, dz);
  }
  for (let dy = height - 1; dy <= height + 1; dy += 1) {
    const radius = dy === height + 1 ? 2 : 3;
    for (let dx = -radius; dx <= radius + 1; dx += 1) {
      for (let dz = -radius; dz <= radius + 1; dz += 1) {
        const inTrunk = dx >= 0 && dx <= 1 && dz >= 0 && dz <= 1 && dy <= height;
        const corner = (dx === -radius || dx === radius + 1) && (dz === -radius || dz === radius + 1);
        if (!inTrunk && !(corner && !random.chance(0.3))) {
          put(blocks, dx, dy, dz, M('dark_oak_leaves'));
        }
      }
    }
  }
  return blocks;
}

function cherryTree(random) {
  const blocks = [];
  const height = random.int(5, 7);
  trunk(blocks, height, M('cherry_log'));
  leafLayer(blocks, 0, height - 1, 0, 3, M('cherry_leaves'), random, 0.1);
  leafLayer(blocks, 0, height, 0, 3, M('cherry_leaves'), random, 0.4);
  leafLayer(blocks, 0, height + 1, 0, 2, M('cherry_leaves'), random, 0.2);
  put(blocks, 0, height, 0, M('cherry_leaves'));
  put(blocks, 0, height + 1, 0, M('cherry_leaves'));
  return blocks;
}

function mangroveTree(random) {
  const blocks = [];
  const lift = 2;
  for (const [dx, dz] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
    put(blocks, dx, 1, dz, M('mangrove_roots'));
  }
  put(blocks, 0, 1, 0, M('mangrove_roots'));
  const height = random.int(5, 7);
  trunk(blocks, height, M('mangrove_log'), lift);
  const top = lift + height - 1;
  leafLayer(blocks, 0, top - 1, 0, 2, M('mangrove_leaves'), random);
  leafLayer(blocks, 0, top, 0, 2, M('mangrove_leaves'), random);
  leafLayer(blocks, 0, top + 1, 0, 1, M('mangrove_leaves'), random, 0);
  put(blocks, 0, top + 1, 0, M('mangrove_leaves'));
  return blocks;
}

function azaleaTree(random) {
  const blocks = [];
  const height = random.int(3, 4);
  trunk(blocks, height, M('oak_log'));
  for (let dy = height; dy <= height + 1; dy += 1) {
    for (let dx = -2; dx <= 2; dx += 1) {
      for (let dz = -2; dz <= 2; dz += 1) {
        if ((Math.abs(dx) === 2 && Math.abs(dz) === 2) || (dx === 0 && dz === 0 && dy === height)) {
          continue;
        }
        put(blocks, dx, dy, dz, random.chance(0.3) ? M('azalea_leaves_flowered') : M('azalea_leaves'));
      }
    }
  }
  return blocks;
}

function hugeMushroom(random, red) {
  const blocks = [];
  const height = random.int(4, 6);
  trunk(blocks, height, M('mushroom_stem'));
  const cap = red ? M('red_mushroom_block') : M('brown_mushroom_block');
  if (red) {
    for (let dy = height - 2; dy <= height; dy += 1) {
      for (const [dx, dz] of [[-2, -1], [-2, 0], [-2, 1], [2, -1], [2, 0], [2, 1], [-1, -2], [0, -2], [1, -2], [-1, 2], [0, 2], [1, 2]]) {
        put(blocks, dx, dy, dz, cap);
      }
    }
    leafLayer(blocks, 0, height + 1, 0, 1, cap, random, 1);
    put(blocks, 0, height + 1, 0, cap);
  } else {
    for (let dx = -3; dx <= 3; dx += 1) {
      for (let dz = -3; dz <= 3; dz += 1) {
        if (Math.abs(dx) === 3 && Math.abs(dz) === 3) {
          continue;
        }
        put(blocks, dx, height + 1, dz, cap);
      }
    }
  }
  return blocks;
}

const SHAPES = {
  oak: random => roundTree(random, M('oak_log'), M('oak_leaves'), 4, 6),
  birch: random => roundTree(random, M('birch_log'), M('birch_leaves'), 5, 7),
  spruce: spruceTree,
  jungle: jungleTree,
  acacia: acaciaTree,
  dark_oak: darkOakTree,
  cherry: cherryTree,
  mangrove: mangroveTree,
  azalea: azaleaTree,
  huge_red_mushroom: random => hugeMushroom(random, true),
  huge_brown_mushroom: random => hugeMushroom(random, false),
};

export const TREE_KINDS = Object.freeze(Object.keys(SHAPES));

// Footprint radius each kind needs so trees do not overlap or overhang the island edge too far.
export const TREE_FOOTPRINT = Object.freeze({
  oak: 2, birch: 2, spruce: 2, jungle: 3, acacia: 3, dark_oak: 3, cherry: 3,
  mangrove: 2, azalea: 2, huge_red_mushroom: 2, huge_brown_mushroom: 3,
});

export function treeBlocks(kind, random) {
  const shape = SHAPES[kind];
  if (!shape) {
    throw new Error(`Unknown tree kind: ${kind}`);
  }
  // De-duplicate positions: the last write wins, matching how blocks would overwrite in the world.
  const byPosition = new Map();
  for (const block of shape(random)) {
    byPosition.set(`${block.dx},${block.dy},${block.dz}`, block);
  }
  return [...byPosition.values()];
}

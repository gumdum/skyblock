// Bedrock adapters for the lumberjack add-on: reading the blocks round a chop, felling logs, and
// wearing the axe in the player's main hand. No rules here: what counts as a tree, and what the
// axe pays, are decided in domain/lumberjack/.
const MAINHAND = 'Mainhand';

// forest.blockAt(dimensionId, position) -> { typeId, states } | null. Only the one state the
// domain asks about (a leaf's persistent_bit) is read.
export function createForest({ world }) {
  return Object.freeze({
    blockAt(dimensionId, position) {
      try {
        const block = world.getDimension(dimensionId).getBlock(position);
        if (!block) {
          return null;
        }
        const persistent = block.typeId.endsWith('_leaves') || block.typeId.includes('_leaves_')
          ? block.permutation?.getState?.('persistent_bit')
          : undefined;
        return { typeId: block.typeId, states: persistent === undefined ? {} : { persistent_bit: persistent === true } };
      } catch {
        // Unloaded or outside the world.
        return null;
      }
    },
  });
}

// woodcutter.fell(dimensionId, positions): each log is broken as a player's chop would break it,
// dropping itself where it stood, with the breaking sound and particles.
export function createWoodcutter({ world, log }) {
  return Object.freeze({
    fell(dimensionId, positions) {
      const dimension = world.getDimension(dimensionId);
      let felled = 0;
      for (const { x, y, z } of positions) {
        try {
          felled += dimension.runCommand(`setblock ${x} ${y} ${z} air destroy`)?.successCount ? 1 : 0;
        } catch (error) {
          log.warn(`Could not fell the log at ${x} ${y} ${z}: ${error}`);
        }
      }
      return felled;
    },
  });
}

function playerById(world, playerId) {
  return world.getPlayers().find(player => player.id === playerId) ?? null;
}

function mainhandOf(player) {
  try {
    const equippable = player.getComponent('minecraft:equippable');
    return { equippable, item: equippable?.getEquipment(MAINHAND) ?? null };
  } catch {
    return { equippable: null, item: null };
  }
}

const isCreative = player => String(player.getGameMode?.() ?? '').toLowerCase() === 'creative';

// axes.held(playerId) -> { damage, max, unbreaking } | null: the item in the main hand after the
// chop (null when the chop broke it). max is null for Creative players and items that never wear.
// axes.wear(playerId, damage): adds damage to that item, never past one use short of breaking.
export function createAxes({ world, log }) {
  function durabilityOf(item) {
    try {
      return item.getComponent('minecraft:durability') ?? null;
    } catch {
      return null;
    }
  }

  return Object.freeze({
    held(playerId) {
      const player = playerById(world, playerId);
      const { item } = player ? mainhandOf(player) : { item: null };
      if (!item) {
        return null;
      }
      const durability = durabilityOf(item);
      if (!durability || isCreative(player)) {
        return { damage: 0, max: null, unbreaking: 0 };
      }
      let unbreaking = 0;
      try {
        unbreaking = item.getComponent('minecraft:enchantable')?.getEnchantment('unbreaking')?.level ?? 0;
      } catch {
        unbreaking = 0;
      }
      return { damage: durability.damage, max: durability.maxDurability, unbreaking };
    },
    wear(playerId, damage) {
      const player = playerById(world, playerId);
      const { equippable, item } = player ? mainhandOf(player) : { equippable: null, item: null };
      const durability = item && durabilityOf(item);
      if (!durability) {
        return;
      }
      try {
        durability.damage = Math.min(durability.maxDurability - 1, durability.damage + damage);
        equippable.setEquipment(MAINHAND, item);
      } catch (error) {
        log.warn(`Could not wear ${player.name}'s axe: ${error}`);
      }
    },
  });
}

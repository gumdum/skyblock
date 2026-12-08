// Turns Bedrock events into achievement evidence. This adapter only reports what happened (ids,
// block states, numbers); the domain decides what earns what. Every handler is guarded: a bad
// event never breaks the others.
//
// sink.record(playerId, evidence)              one piece of evidence for a player
// sink.itemDropped({ itemId, position, dimensionId })
// sink.mobAppeared({ type, cause, position, dimensionId, nearby })   nearby() -> player ids, nearest first

import { Evidence } from '../../../domain/achievements/achievement-rules.js';

const PLAYER = 'minecraft:player';
const WATER = new Set(['minecraft:water', 'minecraft:flowing_water']);
const LAVA = new Set(['minecraft:lava', 'minecraft:flowing_lava']);
const POTIONS = new Set(['minecraft:potion', 'minecraft:splash_potion', 'minecraft:lingering_potion']);
const ARMOR_SLOTS = ['Head', 'Chest', 'Legs', 'Feet'];
// Bedrock's entity events when a mob is tamed or, for an ocelot, comes to trust a player.
const TAME_EVENTS = ['minecraft:on_tame', 'minecraft:on_trust'];
const NEAR_BORN = 8;
const NEAR_MADE = 50;
const NEAR_TAMED = 8;
const LOOK_TICKS = 20;
const SECONDS_PER_MINUTE = 60;

const bare = id => String(id ?? '').replace(/^minecraft:/, '');

// The block at a spot, or undefined above or below the world: a player in the void below it (or a
// spectator under the floor) must not throw, or the whole second's look, minute, and underwater
// count is lost for them.
function blockAt(dimension, location) {
  const range = dimension?.heightRange;
  if (!location || (range && (location.y < range.min || location.y >= range.max))) {
    return undefined;
  }
  return dimension.getBlock(location);
}
const horizontal = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

export function createAchievementSenses({ world, system, log, sink }) {
  const underwater = new Map(); // playerId -> seconds in a row
  const played = new Map(); // playerId -> seconds since the last minute counted

  function guard(name, handler) {
    return event => {
      try {
        handler(event);
      } catch (error) {
        log.warn(`Achievement ${name} check failed: ${error}`);
      }
    };
  }

  function playersNear(dimension, location, radius) {
    return world.getPlayers()
      .filter(player => player.dimension?.id === dimension?.id && Math.hypot(player.location.x - location.x, player.location.y - location.y, player.location.z - location.z) <= radius)
      .sort((a, b) => horizontal(a.location, location) - horizontal(b.location, location))
      .map(player => player.id);
  }

  const equipped = (player, slot) => player.getComponent('minecraft:equippable')?.getEquipment(slot);

  function containerCounts(container) {
    const counts = {};
    for (let slot = 0; container && slot < container.size; slot += 1) {
      const item = container.getItem(slot);
      if (item) {
        counts[item.typeId] = (counts[item.typeId] ?? 0) + item.amount;
      }
    }
    return counts;
  }

  // The two blocks a pillar-shaped block points at, along its axis.
  function axisNeighbours(block, states) {
    const pairs = { y: ['above', 'below'], x: ['east', 'west'], z: ['north', 'south'] };
    const pair = pairs[states?.pillar_axis];
    return pair ? pair.map(way => block[way]?.()?.typeId).filter(Boolean) : [];
  }

  // A look at one player: carried and worn items, renamed items, potions, effects, and lava.
  function look(player) {
    const items = new Set();
    const named = new Set();
    const potions = new Set();
    const consider = item => {
      if (!item) {
        return;
      }
      items.add(item.typeId);
      if (item.nameTag) {
        named.add(item.typeId);
      }
      if (POTIONS.has(item.typeId)) {
        const effect = item.getComponent?.('minecraft:potion')?.potionEffectType?.id;
        if (effect) {
          potions.add(bare(effect));
        }
      }
    };
    const inventory = player.getComponent('minecraft:inventory')?.container;
    for (let slot = 0; inventory && slot < inventory.size; slot += 1) {
      consider(inventory.getItem(slot));
    }
    const armor = [];
    for (const slot of ARMOR_SLOTS) {
      const item = equipped(player, slot);
      consider(item);
      if (item) {
        armor.push(item.typeId);
      }
    }
    consider(equipped(player, 'Offhand'));
    const effects = (player.getEffects?.() ?? []).map(effect => bare(effect.typeId));
    const feet = blockAt(player.dimension, player.location)?.typeId;
    return { kind: Evidence.LOOK, items: [...items], armor, named: [...named], potions: [...potions], effects, inLava: LAVA.has(feet) };
  }

  function headUnderWater(player) {
    const head = player.getHeadLocation?.() ?? player.location;
    return WATER.has(blockAt(player.dimension, head)?.typeId);
  }

  function everySecond() {
    for (const player of world.getPlayers()) {
      try {
        sink.record(player.id, look(player));
        const seconds = headUnderWater(player) ? (underwater.get(player.id) ?? 0) + 1 : 0;
        underwater.set(player.id, seconds);
        if (seconds > 0) {
          sink.record(player.id, { kind: Evidence.UNDERWATER, seconds });
        }
        const online = (played.get(player.id) ?? 0) + 1;
        if (online >= SECONDS_PER_MINUTE) {
          played.set(player.id, 0);
          sink.record(player.id, { kind: Evidence.PLAYED });
        } else {
          played.set(player.id, online);
        }
      } catch (error) {
        log.warn(`Achievement look at ${player.name} failed: ${error}`);
      }
    }
  }

  function start() {
    const after = world.afterEvents;
    after.entityDie.subscribe(guard('death', ({ deadEntity, damageSource }) => {
      const type = deadEntity.typeId;
      if (type === PLAYER) {
        sink.record(deadEntity.id, { kind: Evidence.DEATH, cause: damageSource?.cause ?? null });
        return;
      }
      const killer = damageSource?.damagingEntity;
      if (killer?.typeId !== PLAYER) {
        return;
      }
      let distance = null;
      try {
        distance = horizontal(killer.location, deadEntity.location);
      } catch {
        // A dead entity's place cannot always be read.
      }
      sink.record(killer.id, {
        kind: Evidence.KILL,
        type,
        monster: deadEntity.getComponent?.('minecraft:type_family')?.hasTypeFamily('monster') === true,
        projectile: damageSource.damagingProjectile?.typeId ?? null,
        distance,
        headgear: equipped(killer, 'Head')?.typeId ?? null,
      });
    }));
    after.entityHurt.subscribe(guard('hit', ({ hurtEntity, damage, damageSource }) => {
      const attacker = damageSource?.damagingEntity;
      if (attacker?.typeId === PLAYER && hurtEntity.typeId !== PLAYER) {
        sink.record(attacker.id, { kind: Evidence.HIT, type: hurtEntity.typeId, damage, weapon: equipped(attacker, 'Mainhand')?.typeId ?? null });
      }
    }));
    after.playerPlaceBlock.subscribe(guard('place', ({ block, player, dimension }) => {
      const states = block.permutation?.getAllStates?.() ?? {};
      sink.record(player.id, {
        kind: Evidence.PLACE,
        block: block.typeId,
        states,
        y: block.location.y,
        dimension: dimension.id,
        waterlogged: block.isWaterlogged === true,
        axisNeighbours: axisNeighbours(block, states),
        position: block.location,
        dimensionId: dimension.id,
      });
    }));
    after.playerBreakBlock.subscribe(guard('break', ({ block, brokenBlockPermutation, player, dimension }) => {
      sink.record(player.id, {
        kind: Evidence.BREAK,
        block: brokenBlockPermutation.type?.id ?? brokenBlockPermutation.typeId,
        states: brokenBlockPermutation.getAllStates?.() ?? {},
        position: block.location,
        dimensionId: dimension.id,
      });
    }));
    after.itemCompleteUse?.subscribe(guard('eat', ({ itemStack, source }) => {
      if (source?.typeId === PLAYER && itemStack) {
        sink.record(source.id, { kind: Evidence.EAT, item: itemStack.typeId });
      }
    }));
    after.playerDimensionChange?.subscribe(guard('dimension', ({ player, toDimension }) => {
      sink.record(player.id, { kind: Evidence.DIMENSION, to: toDimension.id });
    }));
    after.entitySpawn.subscribe(guard('spawn', ({ entity, cause }) => {
      if (entity.typeId === 'minecraft:item') {
        const itemId = entity.getComponent?.('minecraft:item')?.itemStack?.typeId;
        if (itemId) {
          sink.itemDropped({ itemId, position: entity.location, dimensionId: entity.dimension.id });
        }
        return;
      }
      const position = entity.location;
      const dimension = entity.dimension;
      sink.mobAppeared({
        type: entity.typeId,
        cause,
        position,
        dimensionId: dimension.id,
        nearby: () => playersNear(dimension, position, cause === 'Born' ? NEAR_BORN : NEAR_MADE),
      });
    }));
    after.playerInteractWithEntity?.subscribe(guard('interact', ({ player, target, beforeItemStack, itemStack }) => {
      sink.record(player.id, {
        kind: Evidence.INTERACT,
        type: target.typeId,
        item: (beforeItemStack ?? itemStack)?.typeId ?? null,
        targetEffects: (target.getEffects?.() ?? []).map(effect => bare(effect.typeId)),
      });
    }));
    after.dataDrivenEntityTrigger?.subscribe(guard('tame', ({ entity, eventId }) => {
      if (!TAME_EVENTS.includes(eventId)) {
        return;
      }
      const owner = entity.getComponent?.('minecraft:tameable')?.tamedToPlayerId ?? playersNear(entity.dimension, entity.location, NEAR_TAMED)[0];
      if (owner) {
        sink.record(owner, { kind: Evidence.TAME, type: entity.typeId });
      }
    }), { eventTypes: TAME_EVENTS });
    after.playerInteractWithBlock.subscribe(guard('use', ({ player, block, beforeItemStack, itemStack, isFirstEvent }) => {
      if (isFirstEvent === false) {
        return;
      }
      sink.record(player.id, { kind: Evidence.USE_ON, block: block.typeId, item: (beforeItemStack ?? itemStack)?.typeId ?? null });
      const container = block.getComponent?.('minecraft:inventory')?.container;
      if (container) {
        sink.record(player.id, { kind: Evidence.OPEN, block: block.typeId, counts: containerCounts(container) });
      }
    }));
    after.playerLeave?.subscribe(guard('leave', ({ playerId }) => {
      underwater.delete(playerId);
      played.delete(playerId);
    }));
    system.runInterval(everySecond, LOOK_TICKS);
  }

  return Object.freeze({ start, look });
}

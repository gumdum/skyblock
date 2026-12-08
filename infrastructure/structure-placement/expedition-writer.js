// Writes expedition build steps into the overworld. Plain steps go through the island block
// writer (which refuses unloaded chunks); this adds blocks with states, Bedrock jigsaw
// structures, the add-on's own structure files (a configured monster spawner, a glowing sign),
// signs with text, loot tables for containers, the add-on's own items in containers (the
// shipwreck's treasure map), chest minecarts of loot (the mineshaft), an expedition's own mobs, and
// sweeping creatures out of an area being cleared.
import { WriteResult } from '../../application/ports/ports.js';
import { createBlockWriter } from '../bedrock/world/block-writer.js';
import { createCreatureSweeper } from '../bedrock/world/creature-sweeper.js';
import { EXPEDITION_MOB_TAG } from '../bedrock/world/expedition-gateways.js';

// Wall signs' facing_direction, by the way the sign faces.
const FACING_DIRECTION = Object.freeze({ north: 2, south: 3, west: 4, east: 5 });
export const glowSignStructure = facing => `gumdum_expeditions:glow_sign_${facing}`;

export function createExpeditionWriter({ dimension, BlockVolume, BlockPermutation, ItemStack, structureManager, log }) {
  const plain = createBlockWriter({ dimension, BlockVolume, log });
  const sweeper = createCreatureSweeper({ dimension, log });
  const warned = new Set();

  function warnOnce(id, text) {
    if (!warned.has(id)) {
      warned.add(id);
      log?.warn(text);
    }
  }

  function loaded(location) {
    try {
      return dimension.isChunkLoaded(location);
    } catch {
      return false;
    }
  }

  function placeBlock(step) {
    if (!step.states) {
      return plain.apply(step);
    }
    if (!loaded(step.at)) {
      return WriteResult.UNLOADED;
    }
    try {
      dimension.setBlockPermutation(step.at, BlockPermutation.resolve(step.block, step.states));
      return WriteResult.OK;
    } catch (error) {
      warnOnce(`states:${step.block}`, `Placed ${step.block} without its states: ${error}`);
      return plain.apply({ op: 'block', at: step.at, block: step.block });
    }
  }

  function apply(step) {
    switch (step.op) {
      case 'block': {
        const result = placeBlock(step);
        if (step.waterlogged && result === WriteResult.OK) {
          // Coral, fans, and sea pickles under water keep the water round them, or they die.
          try {
            dimension.getBlock(step.at)?.setWaterlogged?.(true);
          } catch (error) {
            warnOnce(`waterlogged:${step.block}`, `Could not keep water round ${step.block}: ${error}`);
          }
        }
        return result;
      }
      case 'jigsaw': {
        if (!loaded(step.at)) {
          return WriteResult.UNLOADED;
        }
        try {
          const box = structureManager.placeJigsawStructure(step.structure, dimension, step.at, { ignoreStartHeight: true, includeEntities: true });
          return { result: WriteResult.OK, bounds: box ? { min: { ...box.min }, max: { ...box.max } } : null };
        } catch (error) {
          warnOnce(`jigsaw:${step.structure}`, `Could not place ${step.structure}: ${error}`);
          return WriteResult.SKIPPED;
        }
      }
      case 'structure': {
        if (!loaded(step.at)) {
          return WriteResult.UNLOADED;
        }
        try {
          structureManager.place(step.name, dimension, step.at);
          return WriteResult.OK;
        } catch (error) {
          warnOnce(`structure:${step.name}`, `Could not place ${step.name}: ${error}`);
          return WriteResult.SKIPPED;
        }
      }
      case 'sign': {
        // A waxed wall sign, then its text. A glowing one (step.glowing) comes from the add-on's
        // structure file; without the file, or when not glowing, it is a plain spruce sign.
        if (!loaded(step.at)) {
          return WriteResult.UNLOADED;
        }
        const plainSign = () => dimension.getBlock(step.at).setPermutation(BlockPermutation.resolve('minecraft:spruce_wall_sign', { facing_direction: FACING_DIRECTION[step.facing] ?? 2 }));
        try {
          if (step.glowing === false) {
            plainSign();
          } else {
            try {
              structureManager.place(glowSignStructure(step.facing), dimension, step.at);
            } catch (error) {
              warnOnce('sign:structure', `Glowing sign unavailable, placing plain signs: ${error}`);
              plainSign();
            }
          }
          const sign = dimension.getBlock(step.at)?.getComponent('minecraft:sign');
          if (!sign) {
            warnOnce('sign:missing', `No sign at ${step.at.x} ${step.at.y} ${step.at.z} to write on.`);
            return WriteResult.SKIPPED;
          }
          sign.setText(step.text);
          sign.setWaxed(true);
          return WriteResult.OK;
        } catch (error) {
          warnOnce('sign', `Could not write a sign: ${error}`);
          return WriteResult.SKIPPED;
        }
      }
      case 'loot': {
        if (!loaded(step.at)) {
          return WriteResult.UNLOADED;
        }
        try {
          dimension.runCommand(`loot insert ${step.at.x} ${step.at.y} ${step.at.z} loot "${step.table}"`);
          const container = dimension.getBlock(step.at)?.getComponent('minecraft:inventory')?.container;
          if (container && container.emptySlotsCount === container.size) {
            warnOnce(`empty:${step.table}`, `${step.table} left its container empty.`);
          }
        } catch (error) {
          warnOnce(`loot:${step.table}`, `Could not fill a container from ${step.table}: ${error}`);
        }
        return WriteResult.OK;
      }
      case 'item': {
        if (!loaded(step.at)) {
          return WriteResult.UNLOADED;
        }
        if (Number.isInteger(step.slot)) {
          // An item with a data value (a potion) in a given slot: only a command sets those.
          try {
            dimension.runCommand(`replaceitem block ${step.at.x} ${step.at.y} ${step.at.z} slot.container ${step.slot} ${step.item} ${step.amount ?? 1} ${step.data ?? 0}`);
          } catch (error) {
            warnOnce(`item-slot:${step.item}`, `Could not put ${step.item} in slot ${step.slot}: ${error}`);
          }
          return WriteResult.OK;
        }
        try {
          const stack = new ItemStack(step.item, step.amount ?? 1);
          if (step.lore) {
            stack.setLore([...step.lore]);
          }
          const container = dimension.getBlock(step.at)?.getComponent('minecraft:inventory')?.container;
          if (!container) {
            warnOnce(`item-container:${step.item}`, `No container at ${step.at.x} ${step.at.y} ${step.at.z} for ${step.item}.`);
            return WriteResult.SKIPPED;
          }
          container.addItem(stack);
        } catch (error) {
          warnOnce(`item:${step.item}`, `Could not put ${step.item} in a container: ${error}`);
        }
        return WriteResult.OK;
      }
      case 'cart': {
        // A chest minecart on its rail, filled from a vanilla loot table. If Bedrock will not fill
        // the cart, a plain chest takes its place, so the loot is never lost.
        if (!loaded(step.at)) {
          return WriteResult.UNLOADED;
        }
        const { x, y, z } = step.at;
        let cart;
        try {
          cart = dimension.spawnEntity('minecraft:chest_minecart', { x: x + 0.5, y, z: z + 0.5 });
          cart.addTag?.(EXPEDITION_MOB_TAG);
          cart.runCommand(`loot replace entity @s slot.inventory 0 loot "${step.table}"`);
          const container = cart.getComponent('minecraft:inventory')?.container;
          if (!container || container.emptySlotsCount === container.size) {
            throw new Error(`${step.table} left the cart empty`);
          }
          return WriteResult.OK;
        } catch (error) {
          if (/unloaded/i.test(String(error))) {
            return WriteResult.UNLOADED;
          }
          warnOnce(`cart:${step.table}`, `Placing chests for minecarts: ${error}`);
          try {
            cart?.remove();
            dimension.setBlockPermutation(step.at, BlockPermutation.resolve('minecraft:chest'));
            dimension.runCommand(`loot insert ${x} ${y} ${z} loot "${step.table}"`);
          } catch (fallback) {
            warnOnce(`cart-chest:${step.table}`, `Could not place a chest for ${step.table}: ${fallback}`);
          }
          return WriteResult.OK;
        }
      }
      case 'mob': {
        // Kept for good (a copy is never reset) and tagged, so the no-wild-mobs check leaves it.
        if (!loaded(step.at)) {
          return WriteResult.UNLOADED;
        }
        try {
          const event = step.event ? { spawnEvent: step.event } : {};
          let entity;
          try {
            entity = dimension.spawnEntity(step.type, step.at, { initialPersistence: true, ...event });
          } catch (error) {
            if (/unloaded/i.test(String(error))) {
              return WriteResult.UNLOADED;
            }
            entity = dimension.spawnEntity(step.type, step.at, event);
          }
          entity?.addTag?.(EXPEDITION_MOB_TAG);
          if (step.then) {
            try {
              entity?.triggerEvent?.(step.then);
            } catch (error) {
              warnOnce(`mob-event:${step.then}`, `${step.type} would not take ${step.then}: ${error}`);
            }
          }
          return WriteResult.OK;
        } catch (error) {
          warnOnce(`mob:${step.type}`, `Could not add ${step.type}: ${error}`);
          return WriteResult.SKIPPED;
        }
      }
      case 'sweep':
        return sweeper.clear({ min: step.from, max: step.to });
      default:
        return plain.apply(step);
    }
  }

  return Object.freeze({ apply });
}

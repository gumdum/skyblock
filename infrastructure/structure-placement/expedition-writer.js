// Writes expedition build steps into the overworld. Plain steps go through the island block
// writer (which refuses unloaded chunks); this adds blocks with states, Bedrock jigsaw
// structures, loot tables for containers, and sweeping creatures out of an area being cleared.
import { WriteResult } from '../../application/ports/ports.js';
import { createBlockWriter } from '../bedrock/world/block-writer.js';
import { createCreatureSweeper } from '../bedrock/world/creature-sweeper.js';

export function createExpeditionWriter({ dimension, BlockVolume, BlockPermutation, structureManager, log }) {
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

  function apply(step) {
    switch (step.op) {
      case 'block':
        if (!step.states) {
          return plain.apply(step);
        }
        if (!loaded(step.at)) {
          return WriteResult.UNLOADED;
        }
        try {
          dimension.getBlock(step.at).setPermutation(BlockPermutation.resolve(step.block, step.states));
          return WriteResult.OK;
        } catch (error) {
          warnOnce(`states:${step.block}`, `Placed ${step.block} without its states: ${error}`);
          return plain.apply({ op: 'block', at: step.at, block: step.block });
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
      case 'sweep':
        return sweeper.clear({ min: step.from, max: step.to });
      default:
        return plain.apply(step);
    }
  }

  return Object.freeze({ apply });
}

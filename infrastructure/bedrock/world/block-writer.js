// Writes blueprint steps into the overworld. Refuses (and reports) unloaded chunks instead of
// writing into them; logs each unknown block or feature once and carries on.
import { WriteResult } from '../../../application/ports/ports.js';

function isUnloadedError(error) {
  const text = `${error?.name ?? ''} ${error?.message ?? error ?? ''}`;
  return /unloaded/i.test(text);
}

export function createBlockWriter({ dimension, BlockVolume, BlockPermutation = null, log }) {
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

  function guard(location, action, what) {
    if (!loaded(location)) {
      return WriteResult.UNLOADED;
    }
    try {
      action();
      return WriteResult.OK;
    } catch (error) {
      if (isUnloadedError(error)) {
        return WriteResult.UNLOADED;
      }
      warnOnce(what, `Skipped ${what}: ${error}`);
      return WriteResult.SKIPPED;
    }
  }

  function apply(step) {
    switch (step.op) {
      case 'fill': {
        if (!loaded(step.to)) {
          return WriteResult.UNLOADED;
        }
        const single = step.from.x === step.to.x && step.from.y === step.to.y && step.from.z === step.to.z;
        return guard(step.from, () => (single
          ? dimension.setBlockType(step.from, step.block)
          : dimension.fillBlocks(new BlockVolume(step.from, step.to), step.block)), step.block);
      }
      case 'replace':
        // A fill that only changes the listed blocks (e.g. ground to bedrock round a structure).
        if (!loaded(step.to)) {
          return WriteResult.UNLOADED;
        }
        return guard(step.from, () => dimension.fillBlocks(new BlockVolume(step.from, step.to), step.block, { blockFilter: { includeTypes: [...step.only] } }), `${step.block} over ${step.only.join(', ')}`);
      case 'block':
        // With states (a standing spike, a wall's connections) the block goes in as that exact
        // permutation; without BlockPermutation it falls back to the plain block.
        if (step.states && BlockPermutation) {
          return guard(step.at, () => dimension.setBlockPermutation(step.at, BlockPermutation.resolve(step.block, step.states)), step.block);
        }
        return guard(step.at, () => dimension.setBlockType(step.at, step.block), step.block);
      case 'feature':
        return guard(step.at, () => {
          let placed = false;
          try {
            placed = dimension.placeFeature(step.name, step.at, false);
          } catch (error) {
            if (isUnloadedError(error)) {
              throw error;
            }
            warnOnce(step.name, `Feature ${step.name} unavailable, using fallback: ${error}`);
          }
          if (!placed && step.fallbackBlock) {
            dimension.setBlockType(step.at, step.fallbackBlock);
          }
        }, step.name);
      case 'entity':
        // Kept for good, so fish in a pool do not despawn while the owner is away.
        return guard(step.at, () => dimension.spawnEntity(step.type, step.at, { initialPersistence: true, ...(step.event ? { spawnEvent: step.event } : {}) }), step.type);
      case 'standing_sign':
        // A free-standing sign turned to step.direction, then its text, waxed so nobody edits it.
        if (!BlockPermutation) {
          warnOnce('standing_sign', 'No BlockPermutation given; signs are skipped.');
          return WriteResult.SKIPPED;
        }
        return guard(step.at, () => {
          dimension.setBlockPermutation(step.at, BlockPermutation.resolve(step.block, { ground_sign_direction: step.direction }));
          const sign = dimension.getBlock(step.at)?.getComponent('minecraft:sign');
          if (!sign) {
            throw new Error(`no sign at ${step.at.x} ${step.at.y} ${step.at.z} to write on`);
          }
          sign.setText(step.text);
          sign.setWaxed(true);
        }, step.block);
      case 'chest':
        // A chest turned to step.facing, holding step.items from its first slot on.
        if (!BlockPermutation) {
          warnOnce('chest', 'No BlockPermutation given; chests are skipped.');
          return WriteResult.SKIPPED;
        }
        return guard(step.at, () => {
          dimension.setBlockPermutation(step.at, BlockPermutation.resolve('minecraft:chest', { 'minecraft:cardinal_direction': step.facing }));
          step.items.forEach(({ item, amount }, slot) => {
            dimension.runCommand(`replaceitem block ${step.at.x} ${step.at.y} ${step.at.z} slot.container ${slot} ${item} ${amount ?? 1}`);
          });
        }, 'minecraft:chest');
      default:
        warnOnce(`op:${step.op}`, `Unknown build step ${step.op}`);
        return WriteResult.SKIPPED;
    }
  }

  return Object.freeze({ apply });
}

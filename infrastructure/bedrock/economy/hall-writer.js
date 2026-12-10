// Writes the Trading Hall's build steps: the island block writer's steps (fills, blocks, standing
// signs) plus `drain`, which counts the plain items in a clearing plot's containers and hands the
// counts to onDrain(index, counts) before the plot is emptied.
import { WriteResult } from '../../../application/ports/ports.js';
import { createBlockWriter } from '../world/block-writer.js';
import { countContainers } from './economy-gateways.js';

export function createHallWriter({ dimension, BlockVolume, BlockPermutation, log, onDrain }) {
  const plain = createBlockWriter({ dimension, BlockVolume, BlockPermutation, log });
  const loaded = location => {
    try {
      return dimension.isChunkLoaded(location);
    } catch {
      return false;
    }
  };

  function apply(step) {
    if (step.op !== 'drain') {
      return plain.apply(step);
    }
    if (!loaded(step.from) || !loaded(step.to)) {
      return WriteResult.UNLOADED;
    }
    try {
      onDrain(step.index, countContainers(dimension, step.from, step.to));
    } catch (error) {
      if (/unloaded/i.test(String(error))) {
        return WriteResult.UNLOADED;
      }
      log?.warn(`Could not count plot ${step.index + 1}'s chests: ${error}`);
    }
    return WriteResult.OK;
  }

  return Object.freeze({ apply });
}

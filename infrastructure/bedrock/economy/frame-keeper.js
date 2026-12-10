// Keeps what a plot owner put in their item frames there. Scripts cannot read or set an item
// frame's item, so the keeper saves each frame as a one-block structure whenever its owner changes
// it, and when anyone else knocks the item out (a punch or a projectile) it removes the dropped
// item and puts the saved frame back. Opening and turning a frame are stopped earlier, by the
// hall's interaction guard.
const RESTORE_DELAY_TICKS = 1;
const SNAPSHOT_DELAY_TICKS = 2;
const DROP_REACH = 1.5;

const idOf = ({ x, y, z }) => `gumdum_economy:frame_${x}_${y}_${z}`.replace(/-/g, 'm');

export function createFrameKeeper({ world, dimension, system, StructureSaveMode, log }) {
  const manager = world.structureManager;
  const warned = new Set();
  const warnOnce = (key, text) => {
    if (!warned.has(key)) {
      warned.add(key);
      log?.warn(text);
    }
  };

  function snapshotNow(at) {
    const id = idOf(at);
    try {
      if (manager.get?.(id)) {
        manager.delete(id);
      }
      manager.createFromWorld(id, dimension, at, at, {
        includeBlocks: true,
        includeEntities: false,
        saveMode: StructureSaveMode?.World ?? 'World',
      });
    } catch (error) {
      warnOnce('snapshot', `Could not save an item frame: ${error}`);
    }
  }

  // The owner changed the frame: save it as it will be a moment from now.
  function remember(at) {
    system.runTimeout(() => snapshotNow(at), SNAPSHOT_DELAY_TICKS);
  }

  function forget(at) {
    try {
      const id = idOf(at);
      if (manager.get?.(id)) {
        manager.delete(id);
      }
    } catch (error) {
      warnOnce('forget', `Could not forget an item frame: ${error}`);
    }
  }

  // Someone else hit the frame: sweep up the item it dropped and put the saved frame back.
  function restore(at) {
    system.runTimeout(() => {
      const id = idOf(at);
      try {
        if (!manager.get?.(id)) {
          return;
        }
        const centre = { x: at.x + 0.5, y: at.y + 0.5, z: at.z + 0.5 };
        for (const entity of dimension.getEntities({ location: centre, maxDistance: DROP_REACH, type: 'minecraft:item' })) {
          entity.remove();
        }
        manager.place(id, dimension, at);
      } catch (error) {
        warnOnce('restore', `Could not put an item frame back: ${error}`);
      }
    }, RESTORE_DELAY_TICKS);
  }

  return Object.freeze({ remember, forget, restore });
}

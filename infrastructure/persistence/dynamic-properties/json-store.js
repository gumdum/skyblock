// Bounded JSON values in world dynamic properties, read back after every write
// (pattern adapted from the Gravesite store in gumdum/smp).

export const DYNAMIC_PROPERTY_STRING_LIMIT = 32767;
export const WRITE_BUDGET = 30000;

export function createJsonStore({ world, log }) {
  function read(key) {
    try {
      const raw = world.getDynamicProperty(key);
      return typeof raw === 'string' && raw.length ? JSON.parse(raw) : null;
    } catch (error) {
      log?.warn(`Could not read ${key}: ${error}`);
      return null;
    }
  }

  function write(key, value) {
    const text = JSON.stringify(value);
    if (text.length > WRITE_BUDGET) {
      throw new Error(`Refusing to write ${key}: ${text.length} characters is over the ${WRITE_BUDGET} budget.`);
    }
    world.setDynamicProperty(key, text);
    if (world.getDynamicProperty(key) !== text) {
      throw new Error(`${key} did not read back exactly after write.`);
    }
  }

  function keys(prefix) {
    try {
      return world.getDynamicPropertyIds().filter(id => id.startsWith(prefix));
    } catch {
      return [];
    }
  }

  // Setting a dynamic property to undefined deletes it.
  function remove(key) {
    world.setDynamicProperty(key, undefined);
  }

  return Object.freeze({ read, write, keys, remove });
}

// A small fake of @minecraft/server and @minecraft/server-ui, enough to run the real composition
// root under Node: events, scheduling, dynamic properties, a block map, players, and scripted forms.

function signal() {
  const handlers = [];
  return {
    handlers,
    subscribe(handler) {
      handlers.push(handler);
      return handler;
    },
    unsubscribe() {},
    fire(event) {
      for (const handler of handlers) {
        handler(event);
      }
    },
  };
}

const scheduled = [];
let currentTick = 0;
let nextId = 1;

export const system = {
  get currentTick() {
    return currentTick;
  },
  run(fn) {
    return this.runTimeout(fn, 0);
  },
  runTimeout(fn, delay = 0) {
    const id = nextId++;
    scheduled.push({ id, at: currentTick + Math.max(0, delay), fn, interval: 0 });
    return id;
  },
  runInterval(fn, interval = 1) {
    const id = nextId++;
    scheduled.push({ id, at: currentTick + interval, fn, interval: Math.max(1, interval) });
    return id;
  },
  clearRun(id) {
    const index = scheduled.findIndex(job => job.id === id);
    if (index >= 0) {
      scheduled.splice(index, 1);
    }
  },
  sendScriptEvent(id, message) {
    system.afterEvents.scriptEventReceive.fire({ id, message, sourceType: 'Server' });
  },
  afterEvents: { scriptEventReceive: signal() },
  beforeEvents: { startup: signal() },
};

export async function advanceTicks(count) {
  for (let step = 0; step < count; step += 1) {
    currentTick += 1;
    const due = scheduled.filter(job => job.at <= currentTick);
    for (const job of due) {
      if (job.interval) {
        job.at = currentTick + job.interval;
      } else {
        scheduled.splice(scheduled.indexOf(job), 1);
      }
      job.fn();
    }
    // Let pending form promises settle between ticks.
    await new Promise(resolve => setImmediate(resolve));
  }
}

export const blocks = new Map();
export const signs = new Map(); // "x,y,z" -> { text, waxed }
export const entities = [];
export const commands = [];
// Block states set with setBlockPermutation, by block key.
export const blockStates = new Map();
// Containers in blocks (chests, barrels): "x,y,z" -> array of ItemStacks.
export const blockInventories = new Map();
export const chat = [];
const properties = new Map();

export class BlockVolume {
  constructor(from, to) {
    this.from = from;
    this.to = to;
  }
}

const overworld = {
  id: 'minecraft:overworld',
  heightRange: { min: -64, max: 320 },
  runCommand(command) {
    commands.push(command);
    // setblock ... destroy drops the old block as an item, as breaking it would.
    const set = /^setblock (-?\d+) (-?\d+) (-?\d+) (\S+)( destroy)?$/.exec(command);
    if (set) {
      const [x, y, z] = set.slice(1, 4).map(Number);
      const old = blocks.get(`${x},${y},${z}`);
      if (set[5] && old && old !== 'minecraft:air') {
        entities.push({ type: 'minecraft:item', item: { typeId: old, amount: 1 }, location: { x: x + 0.5, y: y + 0.5, z: z + 0.5 } });
      }
      blocks.set(`${x},${y},${z}`, set[4].includes(':') ? set[4] : `minecraft:${set[4]}`);
      blockStates.delete(`${x},${y},${z}`);
    }
    return { successCount: 1 };
  },
  isChunkLoaded: () => true,
  setBlockType(location, block) {
    blocks.set(`${Math.floor(location.x)},${Math.floor(location.y)},${Math.floor(location.z)}`, String(block));
  },
  fillBlocks(volume, block, options = {}) {
    const range = axis => [Math.min(volume.from[axis], volume.to[axis]), Math.max(volume.from[axis], volume.to[axis])];
    const [[x0, x1], [y0, y1], [z0, z1]] = ['x', 'y', 'z'].map(range);
    const only = options.blockFilter?.includeTypes;
    let count = 0;
    for (let x = x0; x <= x1; x += 1) {
      for (let y = y0; y <= y1; y += 1) {
        for (let z = z0; z <= z1; z += 1) {
          if (!only || only.includes(blocks.get(`${x},${y},${z}`) ?? 'minecraft:air')) {
            blocks.set(`${x},${y},${z}`, String(block));
            count += 1;
          }
        }
      }
    }
    // Bedrock returns the blocks it set as a ListBlockVolume.
    return { getCapacity: () => count };
  },
  placeFeature: () => false,
  // Keeps the spawn options and tags. Like Bedrock 1.26, refuses a spawn event in the type.
  spawnEntity(type, location, options) {
    if (type.includes('<')) {
      throw new Error('Invalid identifier: Spawn event set via the entity identifier is deprecated, use spawnEvent in SpawnEntityOptions instead.');
    }
    const entity = { type, location: { ...location }, options, tags: new Set(), events: [], addTag(tag) { this.tags.add(tag); }, triggerEvent(event) { this.events.push(event); } };
    entities.push(entity);
    return entity;
  },
  // Non-player entities inside a volume, removable like real ones.
  getEntities({ location, volume, maxDistance, type, excludeTypes = [] } = {}) {
    const near = entity => Math.hypot(...['x', 'y', 'z'].map(axis => entity.location[axis] - location[axis])) <= maxDistance;
    const inBox = entity => ['x', 'y', 'z'].every(axis => entity.location[axis] >= location[axis] && entity.location[axis] < location[axis] + volume[axis]);
    const inside = entity => !location || (volume ? inBox(entity) : maxDistance === undefined || near(entity));
    return entities.filter(entity => inside(entity) && (!type || entity.type === type) && !excludeTypes.includes(entity.type)).map(entity => ({
      typeId: entity.type,
      isValid: true,
      get location() { return entity.location; },
      remove: () => entities.splice(entities.indexOf(entity), 1),
      teleport: location => { entity.location = { ...location }; },
      hasTag: tag => Boolean(entity.tags?.has(tag)),
      removeTag: tag => entity.tags?.delete(tag),
      getComponent: () => undefined,
    }));
  },
  spawnItem(item, location) {
    entities.push({ type: 'minecraft:item', item, location });
  },
  setBlockPermutation(location, permutation) {
    const key = `${Math.floor(location.x)},${Math.floor(location.y)},${Math.floor(location.z)}`;
    blocks.set(key, permutation.typeId);
    blockStates.set(key, permutation.states);
  },
  getBlock(location) {
    const key = `${Math.floor(location.x)},${Math.floor(location.y)},${Math.floor(location.z)}`;
    const type = blocks.get(key);
    return type ? {
      typeId: type, location, dimension: overworld, setType: next => blocks.set(key, String(next)),
      getComponent: name => {
        if (name === 'minecraft:inventory' && blockInventories.has(key)) {
          return { container: containerOf(blockInventories.get(key)) };
        }
        return name === 'minecraft:sign' && /sign/.test(type) ? {
          setText: text => signs.set(key, { ...signs.get(key), text }),
          setWaxed: waxed => signs.set(key, { ...signs.get(key), waxed }),
        } : undefined;
      },
      setPermutation: permutation => blocks.set(key, permutation.typeId),
      permutation: { getState: name => blockStates.get(key)?.[name] },
      isAir: type === 'minecraft:air', isLiquid: /water|lava/.test(type),
    } : undefined;
  },
};

export const BlockPermutation = {
  resolve: (id, states = {}) => ({ typeId: id, states, getState: name => states[name] }),
};

export class ItemStack {
  constructor(typeId, amount = 1) {
    this.typeId = typeId;
    this.maxAmount = /bucket|pickaxe|flint_and_steel|cake/.test(typeId) ? 1 : 64;
    if (amount > this.maxAmount) {
      throw new Error(`${typeId} stacks to ${this.maxAmount}`);
    }
    this.amount = amount;
    this.lore = [];
  }
  setLore(lore) {
    this.lore = lore;
  }
  clone() {
    const copy = new ItemStack(this.typeId, this.amount);
    copy.lore = [...this.lore];
    copy.nameTag = this.nameTag;
    return copy;
  }
}

export const StructureSaveMode = { Memory: 'Memory', World: 'World' };

export const ItemLockMode = { none: 'none', inventory: 'inventory', slot: 'slot' };
export const CommandPermissionLevel = { Any: 0 };
export const CustomCommandStatus = { Success: 0, Failure: 1 };
export const GameMode = { Adventure: 'Adventure', Creative: 'Creative', Spectator: 'Spectator', Survival: 'Survival' };
export const CustomCommandParamType = { String: 'String' };

// Like Container.addItem: tops up matching stacks, then fills empty slots; returns what did not fit.
function addItem(items, item) {
  let left = item.amount;
  for (const stack of items) {
    if (left && stack?.typeId === item.typeId && stack.amount < stack.maxAmount) {
      const moved = Math.min(left, stack.maxAmount - stack.amount);
      stack.amount += moved;
      left -= moved;
    }
  }
  for (let slot = 0; slot < items.length && left; slot += 1) {
    if (!items[slot]) {
      items[slot] = new ItemStack(item.typeId, left);
      left = 0;
    }
  }
  return left ? new ItemStack(item.typeId, left) : undefined;
}

function containerOf(items) {
  return { size: items.length, getItem: slot => items[slot], setItem: (slot, item) => { items[slot] = item; }, addItem: item => addItem(items, item), clearAll: () => items.fill(undefined) };
}

export function createPlayer(id, name) {
  const items = new Array(36).fill(undefined);
  const equipment = new Map();
  const enderChest = new Array(27).fill(undefined);
  const player = {
    id,
    name,
    typeId: 'minecraft:player',
    nameTag: name,
    isValid: true,
    dimension: overworld,
    location: { x: 0.5, y: 64, z: 0.5 },
    spawnPoint: null,
    messages: [],
    actionBar: '',
    gameMode: 'Survival',
    isSneaking: false,
    isSleeping: false,
    fades: [],
    camera: { fade: options => player.fades.push(options) },
    setGameMode(mode) {
      this.gameMode = mode;
    },
    getGameMode() {
      return this.gameMode;
    },
    teleport(location) {
      this.location = { ...location };
    },
    setSpawnPoint(point) {
      this.spawnPoint = point;
    },
    getSpawnPoint() {
      return this.spawnPoint;
    },
    addLevels(levels) {
      this.level = Math.max(0, this.level + levels);
    },
    // Experience points: the fake only adds them up.
    xp: 0,
    addExperience(points) {
      this.xp += points;
      return this.xp;
    },
    getHeadLocation() {
      return { x: this.location.x, y: this.location.y + 1.6, z: this.location.z };
    },
    getEffects() {
      return [...this.effects].map(id => ({ typeId: id, amplifier: 0 }));
    },
    sendMessage(text) {
      this.messages.push(text);
    },
    // Players running /scriptevent reach every pack as an Entity-sourced script event.
    runCommand(command) {
      const found = /^scriptevent (\S+)\s*(.*)$/.exec(command);
      if (found) {
        system.afterEvents.scriptEventReceive.fire({ id: found[1], message: found[2], sourceType: 'Entity', sourceEntity: player });
      }
      const ender = /^replaceitem entity @s slot\.enderchest (\d+) air$/.exec(command);
      if (ender) {
        enderChest[Number(ender[1])] = undefined;
      }
      return { successCount: 1 };
    },
    level: 0,
    isOnGround: false,
    resetLevel() {
      this.level = 0;
    },
    equipment,
    enderChest,
    health: { currentValue: 20, effectiveMax: 20 },
    effects: new Set(),
    rotation: { x: 0, y: 0 },
    getRotation() {
      return this.rotation;
    },
    addEffect(id, duration) {
      this.effects.add(String(id).replace('minecraft:', ''));
      this.lastEffect = { id, duration };
    },
    getEffect(id) {
      return this.effects.has(String(id).replace('minecraft:', '')) ? { typeId: id, amplifier: 0 } : undefined;
    },
    getComponent(component) {
      if (component === 'minecraft:health') {
        return player.health;
      }
      if (component === 'minecraft:equippable') {
        return { getEquipment: slot => equipment.get(slot), setEquipment: (slot, item) => (item ? equipment.set(slot, item) : equipment.delete(slot)) };
      }
      return component === 'minecraft:inventory'
        ? { container: containerOf(items) }
        : undefined;
    },
    items,
    titles: [],
  };
  player.onScreenDisplay = {
    setActionBar: text => { player.actionBar = text; },
    setTitle: (text, options) => { player.titles.push({ text, options }); },
  };
  return player;
}

export const players = [];

export const world = {
  afterEvents: {
    worldLoad: signal(), playerSpawn: signal(), entityDie: signal(), playerLeave: signal(),
    itemUse: signal(), entitySpawn: signal(), playerBreakBlock: signal(), playerPlaceBlock: signal(), entityHurt: signal(),
    playerInteractWithBlock: signal(), playerDimensionChange: signal(),
    itemCompleteUse: signal(), playerInteractWithEntity: signal(), dataDrivenEntityTrigger: signal(),
  },
  beforeEvents: {
    playerBreakBlock: signal(), playerInteractWithBlock: signal(), playerInteractWithEntity: signal(), playerPlaceBlock: signal(),
    playerLeave: signal(),
  },
  getDimension: () => overworld,
  // Bedrock jigsaw structures: the fake only records them.
  structureManager: {
    placed: [],
    // The add-on's own one-block structures: a monster spawner or a glowing wall sign.
    place(id, dimension, location) {
      this.placed.push({ id, location });
      overworld.setBlockType(location, /glow_sign/.test(id) ? 'minecraft:spruce_wall_sign' : 'minecraft:mob_spawner');
    },
    placeJigsawStructure(id, dimension, location) {
      this.placed.push({ id, location });
      return { min: { ...location }, max: { ...location } };
    },
  },
  defaultSpawn: null,
  gameRules: { spawnRadius: 10, playersSleepingPercentage: 1 },
  // The day cycle: tests set these to put the world at night.
  day: 0,
  timeOfDay: 0,
  getDay() {
    return this.day;
  },
  getTimeOfDay() {
    return this.timeOfDay;
  },
  setDefaultSpawnLocation(location) {
    this.defaultSpawn = location;
  },
  getPlayers: () => players.filter(player => player.isValid),
  sendMessage: text => chat.push(text),
  getAbsoluteTime: () => 24000 * 2 + currentTick,
  getDynamicProperty: key => properties.get(key),
  setDynamicProperty: (key, value) => (value === undefined ? properties.delete(key) : properties.set(key, value)),
  getDynamicPropertyIds: () => [...properties.keys()],
};

// ---- @minecraft/server-ui -----------------------------------------------------------------
// Tests push answers; each shown form takes the next one: { selection } or { formValues } or 'close'.
export const formAnswers = [];
export const shownForms = [];

class FakeForm {
  constructor(kind) {
    this.kind = kind;
    this.parts = [];
  }
  add(type, ...args) {
    this.parts.push({ type, args });
    return this;
  }
  title(text) { this.titleText = text; return this; }
  body(text) { return this.add('body', text); }
  button(text, icon) { return this.add('button', text, icon); }
  button1(text) { return this.add('button1', text); }
  button2(text) { return this.add('button2', text); }
  divider() { return this.add('divider'); }
  header(text) { return this.add('header', text); }
  label(text) { return this.add('label', text); }
  toggle(text, options) { return this.add('toggle', text, options); }
  textField(text, placeholder, options) { return this.add('textField', text, placeholder, options); }
  dropdown(text, items, options) { return this.add('dropdown', text, items, options); }
  submitButton(text) { return this.add('submit', text); }
  async show(player) {
    shownForms.push({ player: player.name, kind: this.kind, title: this.titleText, parts: this.parts });
    const answer = formAnswers.shift();
    if (!answer || answer === 'close') {
      return { canceled: true, cancelationReason: 'UserClosed' };
    }
    return { canceled: false, ...answer };
  }
}

export class ActionFormData extends FakeForm { constructor() { super('action'); } }
export class ModalFormData extends FakeForm { constructor() { super('modal'); } }
export class MessageFormData extends FakeForm { constructor() { super('message'); } }

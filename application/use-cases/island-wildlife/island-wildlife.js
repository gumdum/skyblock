// Island wildlife top-ups (domain/islands/island-wildlife.js): every so often, for each player on a
// live archipelago, a few spots 24 to 48 blocks away are tried; the first that belongs to an island
// with room for more of its own animals, with ground and light they can spawn on, gets one herd.
//
// The world port:
//   players()                         -> [{ id, position, dimensionId }]
//   topBlock({ x, z })                -> { typeId, y } | null   (null where the chunk is not loaded)
//   lightAt({ x, y, z })              -> number | null
//   timeOfDay()                       -> 0..23999
//   animalsNear(position, radius, typeIds) -> [{ typeId, position }]
//   spawn(typeId, location, { event, properties, persistent }) -> true when spawned
import {
  WILDLIFE, Medium, herdFor, isDaylight, islandOwningSpot, presentOn, wildlifeTypes,
} from '../../../domain/islands/island-wildlife.js';
import { slotAt, LOBBY_SLOT } from '../../../domain/island-grid/archipelago-slots.js';
import { islandsOf, centreOf } from '../../services/archipelago-geometry.js';
import { requirePorts } from '../../ports/ports.js';

const OVERWORLD = 'minecraft:overworld';
const WORLD_METHODS = ['players', 'topBlock', 'lightAt', 'timeOfDay', 'animalsNear', 'spawn'];
// Animals are counted a little beyond the farthest spot tried, so a spot's island is counted whole
// as far as the loaded world goes.
const COUNT_REACH = WILDLIFE.farthest + 32;

export function createIslandWildlife(ports) {
  requirePorts(ports, ['archipelagos']);
  const { archipelagos, wildlifeWorld, random } = ports;
  for (const method of WORLD_METHODS) {
    if (typeof wildlifeWorld?.[method] !== 'function') {
      throw new Error(`Port wildlifeWorld is missing ${method}()`);
    }
  }
  const types = wildlifeTypes();

  const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

  // The animal types of each island of the archipelago near a position, by island id.
  function animalsByIsland(position, slot, centre, islands) {
    const byIsland = new Map();
    for (const found of wildlifeWorld.animalsNear(position, COUNT_REACH, types)) {
      if (slotAt(found.position) !== slot) {
        continue;
      }
      const island = islandOwningSpot(found.position, centre, islands);
      if (island) {
        byIsland.set(island.id, [...(byIsland.get(island.id) ?? []), found.typeId]);
      }
    }
    return byIsland;
  }

  // One look for one player: returns what was added, or null.
  function lookAround(player, everyone, daytime) {
    if (player.dimensionId !== OVERWORLD) {
      return null;
    }
    const slot = slotAt(player.position);
    if (slot === LOBBY_SLOT) {
      return null;
    }
    const archipelago = archipelagos.get(slot);
    if (!archipelago || archipelago.retired) {
      return null;
    }
    const centre = centreOf(archipelago);
    const islands = islandsOf(archipelago);
    let byIsland = null;
    for (let attempt = 0; attempt < WILDLIFE.tries; attempt += 1) {
      const angle = random.range(0, Math.PI * 2);
      const reach = random.range(WILDLIFE.nearest, WILDLIFE.farthest);
      const x = Math.floor(player.position.x + Math.cos(angle) * reach);
      const z = Math.floor(player.position.z + Math.sin(angle) * reach);
      if (slotAt({ x, z }) !== slot) {
        continue;
      }
      const top = wildlifeWorld.topBlock({ x, z });
      if (!top) {
        continue;
      }
      const island = islandOwningSpot({ x, z }, centre, islands);
      if (!island) {
        continue;
      }
      byIsland ??= animalsByIsland(player.position, slot, centre, islands);
      const present = presentOn(island.themeId, byIsland.get(island.id) ?? []);
      const inWater = top.typeId === 'minecraft:water' || top.typeId === 'minecraft:flowing_water';
      const at = { x: x + 0.5, y: inWater ? top.y : top.y + 1, z: z + 0.5 };
      if (everyone.some(other => distance(other, at) < WILDLIFE.nearest)) {
        continue;
      }
      const herd = herdFor({
        themeId: island.themeId,
        groundTypeId: top.typeId,
        daytime,
        light: wildlifeWorld.lightAt({ x, y: Math.floor(at.y), z }),
        y: Math.floor(at.y),
        present,
        random,
      });
      if (!herd || (herd.medium === Medium.WATER) !== inWater) {
        continue;
      }
      let added = 0;
      for (let index = 0; index < herd.count; index += 1) {
        if (wildlifeWorld.spawn(herd.type, at, { event: herd.event, properties: herd.properties, persistent: herd.persistent })) {
          added += 1;
        }
      }
      return added ? { playerId: player.id, slot, islandId: island.id, themeId: island.themeId, type: herd.type, count: added, at } : null;
    }
    return null;
  }

  return Object.freeze({
    // One round: a look around each player. Returns the herds added.
    tick() {
      const players = wildlifeWorld.players();
      const everyone = players.filter(player => player.dimensionId === OVERWORLD).map(player => player.position);
      const daytime = isDaylight(wildlifeWorld.timeOfDay());
      const added = [];
      for (const player of players) {
        const herd = lookAround(player, everyone, daytime);
        if (herd) {
          added.push(herd);
        }
      }
      return added;
    },
  });
}

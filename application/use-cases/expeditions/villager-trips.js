// Taking villagers home from the Village's exit pad (domain/expeditions/villager-trips.js). The
// presentation layer finds the villagers on the pad and loads the landing spot; this checks the
// count, the landing spot, and the price, and takes the payment once the villagers are moved.
import {
  checkCanPay, checkVillagerCount, fareFor, fareText, shortOf, villagerLanding,
} from '../../../domain/expeditions/villager-trips.js';
import { instanceIndexAt } from '../../../domain/expeditions/instance-pool.js';
import { isOnIsland } from '../../../domain/expeditions/expedition-island.js';
import { LOBBY_AREA } from '../../../domain/protection/lobby.js';
import { requirePorts } from '../../ports/ports.js';

const OVERWORLD = 'minecraft:overworld';

// Nowhere for villagers to live: an expedition square, Expedition Island, or the lobby.
export function isNoPlaceForVillagers(location) {
  const inLobby = ['x', 'z'].every(axis => location[axis] >= LOBBY_AREA.min[axis] && location[axis] <= LOBBY_AREA.max[axis] + 1);
  return inLobby || instanceIndexAt(location, OVERWORLD) !== null || isOnIsland(location, OVERWORLD);
}

// ports: carried { counts(playerId, items) -> { item: count }, take(playerId, [{ item, count }]) },
//        experience { levelOf(playerId), spendLevels(playerId, levels) }
export function createVillagerTrips(ports) {
  requirePorts(ports, ['carried', 'experience']);
  const { carried, experience } = ports;

  function walletOf(playerId, fare) {
    return { counts: carried.counts(playerId, fare.items.map(line => line.item)), level: experience.levelOf(playerId) };
  }

  // What the exit pad shows: how many villagers, their price, and what is still missing (null
  // when the player can pay).
  function quote({ playerId, count }) {
    const fare = fareFor(count);
    return Object.freeze({ count, fare, text: fareText(fare), short: count > 0 ? shortOf(fare, walletOf(playerId, fare)) : null });
  }

  // Before moving anyone: the count, where they land, and that the player can pay. Throws a
  // DomainError with a message for the player; returns the landing spot.
  function check({ playerId, count, spawn }) {
    checkVillagerCount(count);
    const landing = villagerLanding(spawn, isNoPlaceForVillagers);
    const fare = fareFor(count);
    checkCanPay(fare, walletOf(playerId, fare));
    return landing;
  }

  // After the villagers are moved, in the same tick as check: take the price for `count`.
  function charge({ playerId, count }) {
    if (count < 1) {
      return;
    }
    const fare = fareFor(count);
    carried.take(playerId, fare.items);
    experience.spendLevels(playerId, fare.levels);
  }

  return Object.freeze({ quote, check, charge });
}

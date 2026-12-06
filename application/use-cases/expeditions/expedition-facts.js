// The expeditions add-on's EXPEDITION_FACTs for the other companion add-ons: a player entered an
// expedition, opened the shipwreck's buried treasure chest, or took villagers home. Facts are
// sent as they happen; nothing is kept, so none are republished on a facts request.
import { EXPEDITION_FACT_ROUTE, expeditionFactOf } from '../../ports/skyblock-companion-contract.js';
import { requirePorts } from '../../ports/ports.js';

const sameBlock = (a, b) => Math.floor(a.x) === Math.floor(b.x) && Math.floor(a.y) === Math.floor(b.y) && Math.floor(a.z) === Math.floor(b.z);

// treasureAt(position, dimensionId) -> the buried chest of the copy at that spot, or null.
export function createExpeditionFacts(ports, { treasureAt }) {
  requirePorts(ports, ['companionBus']);
  const { companionBus } = ports;
  const publish = (playerId, event, expeditionId) => companionBus.publish(EXPEDITION_FACT_ROUTE, expeditionFactOf({ playerId, event, expeditionId }));

  return Object.freeze({
    entered: (playerId, expeditionId) => publish(playerId, 'entered', expeditionId),
    villagersHome: playerId => publish(playerId, 'villager', 'village'),
    // A chest a player opened: a fact when it is the buried treasure itself.
    openedChest({ playerId, position, dimensionId }) {
      const spot = treasureAt(position, dimensionId);
      if (spot && sameBlock(spot, position)) {
        publish(playerId, 'treasure', 'shipwreck');
        return true;
      }
      return false;
    },
  });
}

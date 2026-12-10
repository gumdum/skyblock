// Going home onto the home pad (domain/islands/home-pad.js): Go Home, arriving from the lobby,
// a new home island, and a respawn that would stand somewhere unsafe all land through here.
//
// An island built before pads has none until someone lands: the spot chosen then becomes the pad
// (under the planned spawn if that is still clear, otherwise the nearest safe spot), as long as
// its floor is plain ground. Once recorded, the pad never moves; when it is covered or has lava
// beside it, players land on the nearest safe spot and are told to clear it.
import { PAD_BLOCK, mayBecomePad, standOn } from '../../../domain/islands/home-pad.js';
import { withPad } from '../../../domain/ownership/archipelago.js';
import { homePadOf } from '../../services/archipelago-geometry.js';
import { LandingResult } from '../../services/landing-queue.js';
import { WriteResult, requirePorts } from '../../ports/ports.js';

export const HomeLanding = Object.freeze({
  ON_PAD: 'on_pad',         // landed on the pad
  NEW_PAD: 'new_pad',       // the pad was just placed where the player landed, away from the spawn
  BESIDE_PAD: 'beside_pad', // the pad is covered or unsafe: landed on the nearest safe spot
  NONE: 'none',             // nowhere safe near the pad: not moved
  TIMEOUT: 'timeout',       // the island did not load in time: not moved
});

export function createHomeLanding(ports, { landing }) {
  requirePorts(ports, ['archipelagos', 'blockReader', 'blockWriter']);
  const { archipelagos, blockReader, blockWriter } = ports;

  // Makes `floor` the pad of an island that has none yet; true when it now is.
  function placePad(archipelago, floor) {
    const type = blockReader.typeAt(floor);
    if (type !== PAD_BLOCK) {
      if (!mayBecomePad(type) || blockWriter.apply({ op: 'block', at: floor, block: PAD_BLOCK }) !== WriteResult.OK) {
        return false;
      }
    }
    archipelagos.save(withPad(archipelago, floor));
    return true;
  }

  function settle(slot, result) {
    if (result.status === LandingResult.TIMEOUT) {
      return Object.freeze({ outcome: HomeLanding.TIMEOUT, slot });
    }
    if (result.status !== LandingResult.FOUND) {
      return Object.freeze({ outcome: HomeLanding.NONE, slot });
    }
    const spot = standOn(result.floor);
    const archipelago = archipelagos.get(slot);
    if (archipelago && !archipelago.retired && !archipelago.pad && placePad(archipelago, result.floor)) {
      return Object.freeze({ outcome: result.onPad ? HomeLanding.ON_PAD : HomeLanding.NEW_PAD, slot, spot, padPlaced: true });
    }
    return Object.freeze({ outcome: result.onPad ? HomeLanding.ON_PAD : HomeLanding.BESIDE_PAD, slot, spot, padPlaced: false });
  }

  // Finds where `playerId` lands on the home pad of the archipelago in `slot`, then calls
  // done({ outcome, slot, spot?, padPlaced? }) from the landing queue's tick.
  function land({ playerId, slot, done }) {
    const archipelago = archipelagos.get(slot);
    if (!archipelago) {
      throw new Error(`No archipelago in slot ${slot}`);
    }
    landing.request({ key: playerId, pad: homePadOf(archipelago), done: result => done(settle(slot, result)) });
  }

  return Object.freeze({ land, padOf: slot => homePadOf(archipelagos.get(slot)) });
}

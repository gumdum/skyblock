// Main's side of the companion contract: publishes player, milestone, and archipelago facts
// whenever they change, and all of them when a companion asks.
import {
  PLAYER_FACT_ROUTE, ARCHIPELAGO_FACT_ROUTE, MILESTONE_FACT_ROUTE, playerFactOf, archipelagoFactOf, milestoneFactOf,
} from '../../ports/skyblock-companion-contract.js';
import { withHome } from '../../ports/home-pad-fact.js';
import { requirePorts } from '../../ports/ports.js';
import { isHomeBuilt } from '../../../domain/ownership/archipelago.js';
import { homePadOf } from '../../services/archipelago-geometry.js';

// The fact with its home pad, for teams' warps (home-pad-fact.js).
function factOf(archipelago) {
  const home = !archipelago.retired && isHomeBuilt(archipelago) ? homePadOf(archipelago) : null;
  return withHome(archipelagoFactOf(archipelago), home);
}

export function createFactFeed(ports) {
  requirePorts(ports, ['profiles', 'archipelagos', 'companionBus']);
  const { profiles, archipelagos, companionBus } = ports;
  if (typeof archipelagos.all !== 'function') {
    throw new Error('Port archipelagos is missing all()');
  }

  function publishPlayer(playerId) {
    const profile = profiles.get(playerId);
    if (profile) {
      companionBus.publish(PLAYER_FACT_ROUTE, playerFactOf(profile));
      const milestones = milestoneFactOf(profile);
      if (milestones) {
        companionBus.publish(MILESTONE_FACT_ROUTE, milestones);
      }
    }
  }

  function publishArchipelago(slot) {
    const archipelago = archipelagos.get(slot);
    if (archipelago) {
      companionBus.publish(ARCHIPELAGO_FACT_ROUTE, factOf(archipelago));
    }
  }

  function publishAll(onlinePlayerIds) {
    for (const archipelago of archipelagos.all()) {
      companionBus.publish(ARCHIPELAGO_FACT_ROUTE, factOf(archipelago));
    }
    for (const playerId of onlinePlayerIds) {
      publishPlayer(playerId);
    }
  }

  return Object.freeze({ publishPlayer, publishArchipelago, publishAll });
}

// Gives a frog that grew up on a player's island the colour of that island (domain/islands/frog-climate.js).
import { frogClimateOf, FrogClimate } from '../../../domain/islands/frog-climate.js';
import { islandAt } from '../../../domain/players/milestones.js';
import { slotAt, LOBBY_SLOT } from '../../../domain/island-grid/archipelago-slots.js';
import { islandsOf, centreOf } from '../../services/archipelago-geometry.js';
import { requirePorts } from '../../ports/ports.js';

export function createFrogClimate(ports) {
  requirePorts(ports, ['archipelagos']);
  const { archipelagos } = ports;

  // The frog event for a frog that grew up here, or null when it should stay as Bedrock made it
  // (outside the overworld, off every biome island, or on a temperate one, which is the default).
  function eventForGrownFrog(position, dimensionId) {
    if (dimensionId !== 'minecraft:overworld' || !position) {
      return null;
    }
    const slot = slotAt(position);
    if (slot === LOBBY_SLOT) {
      return null;
    }
    const archipelago = archipelagos.get(slot);
    if (!archipelago) {
      return null;
    }
    const island = islandAt(position, centreOf(archipelago), islandsOf(archipelago));
    const climate = island ? frogClimateOf(island.themeId) : FrogClimate.TEMPERATE;
    return climate === FrogClimate.TEMPERATE ? null : climate;
  }

  return Object.freeze({ eventForGrownFrog });
}

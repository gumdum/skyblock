// Which blueprint builds each expedition.
import { amethystGeode, trailRuins, trialChamber } from './underground.js';
import { dungeon } from './dungeon.js';
import { ancientCity, desertTemple, igloo, jungleTemple, mansion, mineshaft, monument, ruinedPortal, shipwreck, stronghold } from './copies.js';
import { pillagerOutpost } from './outpost.js';
import { village } from './village.js';

export const BLUEPRINTS = Object.freeze({
  trial_chamber: trialChamber,
  trail_ruins: trailRuins,
  amethyst_geode: amethystGeode,
  dungeon,
  ruined_portal: ruinedPortal,
  camp: igloo,
  stronghold,
  pillager_outpost: pillagerOutpost,
  village,
  shipwreck,
  mineshaft,
  desert_temple: desertTemple,
  jungle_temple: jungleTemple,
  monument,
  mansion,
  ancient_city: ancientCity,
});

export function blueprintFor(expeditionId) {
  return BLUEPRINTS[expeditionId] ?? null;
}

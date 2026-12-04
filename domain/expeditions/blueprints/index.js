// Which blueprint builds each expedition.
import { amethystGeode, dungeon, trailRuins, trialChamber } from './underground.js';
import { camp, ruinedPortal } from './surface.js';
import { stronghold } from './stronghold.js';

export const BLUEPRINTS = Object.freeze({
  trial_chamber: trialChamber,
  trail_ruins: trailRuins,
  amethyst_geode: amethystGeode,
  dungeon,
  ruined_portal: ruinedPortal,
  camp,
  stronghold,
});

export function blueprintFor(expeditionId) {
  return BLUEPRINTS[expeditionId] ?? null;
}

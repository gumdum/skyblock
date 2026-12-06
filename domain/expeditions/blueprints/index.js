// Which blueprint builds each expedition.
import { amethystGeode, trailRuins, trialChamber } from './underground.js';
import { dungeon } from './dungeon.js';
import { camp, ruinedPortal } from './surface.js';
import { stronghold } from './stronghold.js';
import { pillagerOutpost } from './outpost.js';
import { village } from './village.js';
import { shipwreck } from './shipwreck.js';
import { mineshaft } from './mineshaft.js';
import { desertTemple } from './desert-temple.js';
import { jungleTemple } from './jungle-temple.js';
import { monument } from './monument.js';

export const BLUEPRINTS = Object.freeze({
  trial_chamber: trialChamber,
  trail_ruins: trailRuins,
  amethyst_geode: amethystGeode,
  dungeon,
  ruined_portal: ruinedPortal,
  camp,
  stronghold,
  pillager_outpost: pillagerOutpost,
  village,
  shipwreck,
  mineshaft,
  desert_temple: desertTemple,
  jungle_temple: jungleTemple,
  monument,
});

export function blueprintFor(expeditionId) {
  return BLUEPRINTS[expeditionId] ?? null;
}

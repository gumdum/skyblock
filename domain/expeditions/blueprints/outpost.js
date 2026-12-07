// The pillager outpost: a copy of one Minecraft generated itself (Gumdum, 2026-12-07: "they copy the
// game image exactly"; "go with a plains biome one for the pillager outpost"). Bedrock will not
// place its outpost from a script (see PHASE-2), so a real one was generated in a normal world on a
// throwaway server, in a plains biome, and read block by block with every block's states
// (infrastructure/packaging/captures/outpost_plains.grid). The add-on places that reading as one
// structure file, real ground and all: the dark oak and birch watchtower on its hillside, the tent,
// the allay's cage and the iron golem's cage on the grass below. The captain waits on the top floor
// with the outpost's chest; an allay and an iron golem wait in their cages, as in the real one.
// Pillagers keep coming round the tower while the party is inside (MOB_RULES in expedition-mobs.js).
// Players arrive on the grass south of it, where the exit arch stands.
import { BEDROCK, exitSteps, fill, loot, mob, structure, surfaceLayout } from './blueprint-kit.js';

export const OUTPOST_STRUCTURE = 'gumdum_expeditions:capture_pillager_outpost';
// Where the reading sits in the copy: the tower's middle, (-1016, -4711) where it was generated,
// over the copy's centre, and the grass at y 71 there one block under the copy's centre (y 63).
export const CAPTURE = Object.freeze({ x: -1016, y: 72, z: -4711 });
export const CROP = Object.freeze({ from: Object.freeze([-1036, 67, -4730]), to: Object.freeze([-991, 111, -4685]) });
// Where things were in the reading (generated-world coordinates).
export const CHEST = Object.freeze([-1014, 104, -4713]);
export const CAPTAIN = Object.freeze([-1015.5, 104, -4710.5]);
export const ALLAY = Object.freeze([-1030.5, 74, -4694.5]);
export const GOLEM = Object.freeze([-996.5, 76, -4689.5]);
// Open grass round the tower, on the hillside and below it, where pillagers appear.
export const PILLAGER_SPOTS = Object.freeze([
  [-1008, 72, -4703], [-1016, 72, -4701], [-1025, 73, -4702], [-1007, 79, -4719],
  [-1028, 85, -4711], [-1003, 90, -4711], [-1023, 92, -4719],
].map(Object.freeze));
// Bedrock 1.26 refuses 'type<event>' in spawnEntity; the event goes in the spawn options.
export const CAPTAIN_EVENT = 'minecraft:spawn_as_illager_captain';
export const GROUND = 63;

// A spot of the reading, in the copy round `centre`.
export function fromCapture(centre, [x, y, z]) {
  return { x: centre.x + x - CAPTURE.x, y: centre.y + y - CAPTURE.y, z: centre.z + z - CAPTURE.z };
}

export const pillagerOutpost = Object.freeze({
  layout: centre => surfaceLayout(centre, GROUND, {
    anchors: Object.freeze(PILLAGER_SPOTS.map(spot => Object.freeze(fromCapture(centre, spot)))),
  }, { arrivalDz: 23, exitDz: 25 }),
  steps(centre) {
    const layout = this.layout(centre);
    const from = fromCapture(centre, CROP.from);
    const to = fromCapture(centre, CROP.to);
    return [
      // A floor of bedrock under the reading, then the reading itself.
      fill({ ...from, y: from.y - 1 }, { ...to, y: from.y - 1 }, BEDROCK),
      structure(from, OUTPOST_STRUCTURE),
      loot(fromCapture(centre, CHEST), 'chests/pillager_outpost'),
      ...exitSteps(layout),
      // Its own mobs last, once there is ground and cages to hold them.
      mob(fromCapture(centre, ALLAY), 'minecraft:allay'),
      mob(fromCapture(centre, GOLEM), 'minecraft:iron_golem'),
      mob(fromCapture(centre, CAPTAIN), 'minecraft:pillager', CAPTAIN_EVENT),
    ];
  },
});

// The box the reading fills in the copy round `centre`.
export const cropBox = centre => ({ min: fromCapture(centre, CROP.from), max: fromCapture(centre, CROP.to) });

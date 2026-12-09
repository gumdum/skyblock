// Copies of the game's own structures (Gumdum, 2026-12-07: "they copy the game image exactly:
// except for village which i've already approved"). Bedrock will not place most of its structures
// from a script (see PHASE-2), so each one was generated in a normal world on a throwaway server
// and read block by block, with every block's states, together with the real ground round it
// (infrastructure/packaging/captures/). The add-on places each reading as one structure file
// (infrastructure/packaging/generators/captured_structures.py) on a floor of bedrock.
//
// A reading's blocks are all there, but not what a script cannot read: what is in its chests, and
// the mobs that were in it. A copy fills its containers from the same vanilla loot tables the game
// uses, and places the structure's own mobs where they stood.
//
// Every spot below is given where it was in the generated world; `capture` is the spot that lands
// on the copy's centre.
import { BEDROCK, exitSteps, fill, item, loot, mob, structure } from './blueprint-kit.js';

const freezeSpot = spot => Object.freeze([...spot]);

// The largest structure file across: a bigger reading is cut into tiles of at most this, i along x
// and j along z, named capture_<name>_<i>_<j> (infrastructure/packaging/generators/
// captured_structures.py makes them the same way). The builder places one tile a tick, so a tile
// must place well inside the script watchdog: on BDS 1.26.70 four 64-wide Shipwreck tiles
// (536,000 blocks, mostly water) took 27 seconds in one tick and the server shut down
// (2026-12-08). A 20-wide tile is at most 20 x 20 x the reading's height (the Shipwreck's
// about 23,000 blocks). 16 and 24 would cut a Mansion double chest in two; the generator
// refuses any size that splits one.
export const CAPTURE_TILE = 20;

// The structure files of a reading and where each goes, relative to the crop's low corner.
export function captureTiles(name, crop) {
  const size = [0, 2].map(axis => crop.to[axis] - crop.from[axis] + 1);
  if (size[0] <= CAPTURE_TILE && size[1] <= CAPTURE_TILE) {
    return [{ id: `gumdum_expeditions:capture_${name}`, dx: 0, dz: 0 }];
  }
  const tiles = [];
  for (let i = 0; i * CAPTURE_TILE < size[0]; i += 1) {
    for (let j = 0; j * CAPTURE_TILE < size[1]; j += 1) {
      tiles.push({ id: `gumdum_expeditions:capture_${name}_${i}_${j}`, dx: i * CAPTURE_TILE, dz: j * CAPTURE_TILE });
    }
  }
  return tiles;
}

// A spot of the reading, in the copy round `centre`.
export function fromCapture(spec, centre, [x, y, z]) {
  return { x: centre.x + x - spec.capture[0], y: centre.y + y - spec.capture[1], z: centre.z + z - spec.capture[2] };
}

// spec:
//   name        the capture's name: the structure is gumdum_expeditions:capture_<name>
//   capture     [x, y, z] that lands on the copy's centre
//   crop        { from, to } the box the structure file holds
//   arrival     [x, y, z] where players stand on arrival (the block over their floor), and yaw
//   exitPad     three [x, y, z] cells in a row, each the block the lodestone replaces
//   containers  [{ at, table }] filled from vanilla loot tables
//   items       [{ at, item, amount, lore, slot, data }] put in containers
//   carts       [{ at, table }] chest minecarts on their rails, filled from vanilla loot tables
//   mobs        [{ at, type, event }] the structure's own mobs
//   walls       the block of the walls round it (barrier, invisible, unless one deep underground
//               is to stay dark: bedrock, as rock would be)
//   roof        a block laid over the whole reading, one above its top, or none
//   spots       { <layout key>: [[x, y, z], ...] } where its monsters (or sea life) appear
//   layoutExtra(centre, seed, at) and stepsExtra(centre, seed, at): anything else, with `at`
//               mapping a reading spot into the copy
export function capturedBlueprint(spec) {
  const frozen = Object.freeze({
    ...spec,
    capture: freezeSpot(spec.capture),
    crop: Object.freeze({ from: freezeSpot(spec.crop.from), to: freezeSpot(spec.crop.to) }),
  });
  const tiles = captureTiles(frozen.name, frozen.crop);
  return Object.freeze({
    spec: frozen,
    tiles,
    at: (centre, spot) => fromCapture(frozen, centre, spot),
    cropBox(centre) {
      return Object.freeze({ min: fromCapture(frozen, centre, frozen.crop.from), max: fromCapture(frozen, centre, frozen.crop.to) });
    },
    layout(centre, seed) {
      const at = spot => Object.freeze(fromCapture(frozen, centre, spot));
      const arrival = at(frozen.arrival);
      const spots = Object.fromEntries(Object.entries(frozen.spots ?? {}).map(([key, list]) => [key, Object.freeze(list.map(at))]));
      return Object.freeze({
        arrival: Object.freeze({ x: arrival.x + 0.5, y: arrival.y, z: arrival.z + 0.5, yaw: frozen.yaw ?? 180 }),
        exitPad: Object.freeze(frozen.exitPad.map(at)),
        anchors: Object.freeze([]),
        ...spots,
        ...(frozen.layoutExtra ? frozen.layoutExtra(centre, seed, at) : {}),
      });
    },
    steps(centre, expedition, seed) {
      const layout = this.layout(centre, seed);
      const at = spot => fromCapture(frozen, centre, spot);
      const { min, max } = this.cropBox(centre);
      const steps = [
        // A floor of bedrock under the reading, then the reading itself.
        fill({ ...min, y: min.y - 1 }, { ...max, y: min.y - 1 }, BEDROCK),
      ];
      // Walls round it, so no water in the reading (a sea, a pond, a spring in a cave) pours off its
      // edges into the void, and nobody walks off one. They are invisible barrier, or, round a
      // reading deep underground, bedrock, so no daylight comes in at caves its edges cut open.
      steps.push(...ring({ ...min, x: min.x - 1, z: min.z - 1 }, { ...max, x: max.x + 1, z: max.z + 1 }, frozen.walls ?? 'minecraft:barrier'));
      if (frozen.roof) {
        steps.push(...layer({ ...min, x: min.x - 1, y: max.y + 1, z: min.z - 1 }, { ...max, x: max.x + 1, y: max.y + 1, z: max.z + 1 }, frozen.roof));
      }
      for (const tile of tiles) {
        steps.push(structure({ ...min, x: min.x + tile.dx, z: min.z + tile.dz }, tile.id));
      }
      for (const { at: spot, table } of frozen.containers ?? []) {
        steps.push(loot(at(spot), table));
      }
      for (const entry of frozen.items ?? []) {
        steps.push(item(at(entry.at), entry.item, entry.amount ?? 1, entry.lore, entry));
      }
      steps.push(...(frozen.stepsExtra ? frozen.stepsExtra(centre, seed, at) : []));
      steps.push(...exitSteps(layout));
      for (const { at: spot, table } of frozen.carts ?? []) {
        steps.push({ op: 'cart', at: at(spot), table });
      }
      // Its own mobs last, once there is ground and walls to hold them.
      for (const entry of frozen.mobs ?? []) {
        steps.push(mob(at(entry.at), entry.type, entry.event));
      }
      return steps;
    },
  });
}

// One layer, in fills Bedrock accepts (at most 32768 blocks each): split along z.
function layer(lo, hi, id) {
  const rows = Math.max(1, Math.floor(32768 / (hi.x - lo.x + 1)));
  const steps = [];
  for (let z = lo.z; z <= hi.z; z += rows) {
    steps.push(fill({ ...lo, z }, { ...hi, z: Math.min(hi.z, z + rows - 1) }, id));
  }
  return steps;
}

// The four sides of a box, one block thick, in fills Bedrock accepts.
function ring(lo, hi, id) {
  const sides = [
    [{ ...lo }, { ...hi, x: lo.x }],
    [{ ...lo, x: hi.x }, { ...hi }],
    [{ ...lo }, { ...hi, z: lo.z }],
    [{ ...lo, z: hi.z }, { ...hi }],
  ];
  const steps = [];
  for (const [from, to] of sides) {
    // At most 32768 blocks a fill: split along y.
    const length = Math.max(to.x - from.x, to.z - from.z) + 1;
    const rows = Math.max(1, Math.floor(32768 / length));
    for (let y = from.y; y <= to.y; y += rows) {
      steps.push(fill({ ...from, y }, { ...to, y: Math.min(to.y, y + rows - 1) }, id));
    }
  }
  return steps;
}

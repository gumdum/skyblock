// Who may change what in the Trading Hall. The hall belongs to nobody: its frame (bridge, plaza,
// streets, walls, plot floors) can't be broken or built on. A plot's build space belongs to its
// owner alone. Everyone may open doors and gates and press buttons on a plot, so a storefront
// works; nothing else on a plot is theirs to use, and a shop chest opens its Buy page instead.
import { hallZoneAt } from './trading-hall.js';

export const HallDecision = Object.freeze({
  OUTSIDE: 'outside', // not the hall's business
  OWNER: 'owner',     // the plot's owner, inside its build space
  DENIED: 'denied',   // anyone else, or the frame
});

// plotOwnerOf(index) -> the owner's id, or '' for a plot nobody owns.
export function decideHallAlteration({ actorId, position, dimensionId, plotOwnerOf }) {
  const zone = hallZoneAt(position, dimensionId);
  if (!zone) {
    return HallDecision.OUTSIDE;
  }
  if (zone.kind !== 'plot' || !zone.buildable) {
    return HallDecision.DENIED;
  }
  const ownerId = plotOwnerOf(zone.index);
  return ownerId && ownerId === actorId ? HallDecision.OWNER : HallDecision.DENIED;
}

// Blocks a visitor may use on someone's plot.
const VISITOR_USABLE = [/_door$/, /^minecraft:(wooden_)?door$/, /trapdoor$/, /fence_gate$/, /_button$/, /^minecraft:(wooden|stone)_button$/];
export function visitorMayUse(blockTypeId) {
  const id = String(blockTypeId ?? '');
  return VISITOR_USABLE.some(pattern => pattern.test(id));
}

// Containers that can be shops.
export const SHOP_CONTAINERS = Object.freeze(['minecraft:chest', 'minecraft:trapped_chest', 'minecraft:barrel']);
export const isShopContainer = typeId => SHOP_CONTAINERS.includes(typeId);

// Item frames, which show what a shop sells.
export const FRAME_BLOCKS = Object.freeze(['minecraft:frame', 'minecraft:glow_frame']);
export const isFrameBlock = typeId => FRAME_BLOCKS.includes(typeId);

// Nothing that burns, blows up, or moves blocks off a plot, for anyone, anywhere in the hall: fire
// and lava would spread to other shops, and pistons and dispensers could push or pour into them.
export const BANNED_IN_HALL = Object.freeze([
  'minecraft:lava_bucket', 'minecraft:flint_and_steel', 'minecraft:fire_charge', 'minecraft:tnt', 'minecraft:tnt_minecart',
  'minecraft:end_crystal', 'minecraft:respawn_anchor', 'minecraft:piston', 'minecraft:sticky_piston', 'minecraft:dispenser',
]);
export const isBannedInHall = typeId => BANNED_IN_HALL.includes(typeId);

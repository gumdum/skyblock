// The shipwreck's treasure map: the add-on's own item, found in the ship's map chest. Used on the
// shipwreck's island, it tells the holder how far the X is, north or south and east or west, from
// where they stand. Elsewhere it shows nothing useful.
export const TREASURE_MAP_ITEM = 'gumdum_expeditions:treasure_map';
export const TREASURE_MAP_LORE = Object.freeze(['X marks the spot.', 'Use it on the shipwreck\'s beach.']);

// From a player's position to the X: how many blocks north (negative z) or south, and east
// (positive x) or west; `here` once they stand on it.
export function bearingTo(from, spot) {
  const dx = Math.floor(spot.x) - Math.floor(from.x);
  const dz = Math.floor(spot.z) - Math.floor(from.z);
  return Object.freeze({
    north: Math.max(0, -dz),
    south: Math.max(0, dz),
    east: Math.max(0, dx),
    west: Math.max(0, -dx),
    here: dx === 0 && dz === 0,
  });
}

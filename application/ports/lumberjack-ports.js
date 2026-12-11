// Ports the lumberjack add-on needs. Kept in their own file so adding them does not change what
// the other add-ons ship.
//
// forest      blockAt(dimensionId, position) -> { typeId, states } | null
// woodcutter  fell(dimensionId, positions) -> how many came down (each drops as if chopped)
// axes        held(playerId) -> { damage, max, unbreaking } | null   (the item in the main hand
//                               now; max null when it never wears)
//             wear(playerId, damage)
// random      next() -> number in [0, 1)

export const LUMBERJACK_PORT_METHODS = Object.freeze({
  forest: ['blockAt'],
  woodcutter: ['fell'],
  axes: ['held', 'wear'],
  random: ['next'],
});

export function requireLumberjackPorts(ports) {
  for (const [name, methods] of Object.entries(LUMBERJACK_PORT_METHODS)) {
    for (const method of methods) {
      if (typeof ports[name]?.[method] !== 'function') {
        throw new Error(`Port ${name} is missing ${method}()`);
      }
    }
  }
  return ports;
}

// Ports the economy add-on (the Trading Hall) needs. Kept in their own file, like the generators'
// ports, so adding them does not change what the other companion add-ons ship.
//
// accounts      get(playerId) -> account | null;  save(account);  all()
// plots         get(index) -> plot | null;  save(plot);  all()
// returnPoints  get(playerId) -> return point | null;  save(point)
// hallState     get() -> the signature of the frame last built;  save(signature)
// carried       counts(playerId, itemIds) -> {itemId: count} of plain stacks (no name, enchantment,
//               damage, or lore);  take(playerId, [{item, count}]) plain stacks only, all or
//               nothing;  give(playerId, [{item, count}]) dropping what does not fit
// shopChests    stock(at, itemId) -> count of that item in the container at `at` (any stack);
//               moveBundle({ at, item, count, playerId }) -> how many moved, whole stacks with
//               everything on them, into the player's inventory (dropped at their feet if full)
// builder       enqueue({ key, kind, tiles, onDone, onFailed }) -> queued?;  tick()
// time          now() -> milliseconds
// reporter      report(event)                                           (a report line)

export const ECONOMY_PORT_METHODS = Object.freeze({
  accounts: ['get', 'save', 'all'],
  plots: ['get', 'save', 'all'],
  returnPoints: ['get', 'save'],
  hallState: ['get', 'save'],
  carried: ['counts', 'take', 'give'],
  shopChests: ['stock', 'moveBundle'],
  builder: ['enqueue'],
  time: ['now'],
  reporter: ['report'],
});

export function requireEconomyPorts(ports) {
  for (const [name, methods] of Object.entries(ECONOMY_PORT_METHODS)) {
    for (const method of methods) {
      if (typeof ports[name]?.[method] !== 'function') {
        throw new Error(`Port ${name} is missing ${method}()`);
      }
    }
  }
  return ports;
}

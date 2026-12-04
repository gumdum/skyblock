// Ports the ore generators add-on needs beyond the shared ones in ports.js. Kept in their own file
// so adding them does not change what the other companion add-ons ship.
//
// generatorRecords  get(playerId) -> generator record | null;  save(record)
// playerFacts       get(playerId) -> player fact | null;  save(fact)        (from main)
// claims            get(slot) -> archipelago fact | null;  save(fact)       (from main)
// carried           counts(playerId, itemIds) -> {itemId: count};  take(playerId, [{item, count}])
// random            next() -> number in [0, 1)
// reporter          report(event)                                           (a report line)

export const GENERATOR_PORT_METHODS = Object.freeze({
  generatorRecords: ['get', 'save'],
  playerFacts: ['get', 'save'],
  claims: ['get', 'save'],
  carried: ['counts', 'take'],
  random: ['next'],
  reporter: ['report'],
});

export function requireGeneratorPorts(ports) {
  for (const [name, methods] of Object.entries(GENERATOR_PORT_METHODS)) {
    for (const method of methods) {
      if (typeof ports[name]?.[method] !== 'function') {
        throw new Error(`Port ${name} is missing ${method}()`);
      }
    }
  }
  return ports;
}

// Ports the island downloads add-on needs. Kept in their own file, like the economy's and the
// generators' ports, so adding them does not change what the other companion add-ons ship.
//
// downloadRecords  get(playerId) -> download record | null;  save(record)
// teamFacts        save(fact);  all() -> team facts                       (from protection)
// playerFacts      get(playerId) -> player fact | null;  save(fact)        (from main)
// random           next() -> number in [0, 1)
// time             now() -> milliseconds
// hasher           sha256(text) -> 64 lowercase hex digits
// reporter         report(event)                                           (a report line)

export const ISLAND_DOWNLOAD_PORT_METHODS = Object.freeze({
  downloadRecords: ['get', 'save'],
  teamFacts: ['save', 'all'],
  playerFacts: ['get', 'save'],
  random: ['next'],
  time: ['now'],
  hasher: ['sha256'],
  reporter: ['report'],
});

export function requireIslandDownloadPorts(ports) {
  for (const [name, methods] of Object.entries(ISLAND_DOWNLOAD_PORT_METHODS)) {
    for (const method of methods) {
      if (typeof ports[name]?.[method] !== 'function') {
        throw new Error(`Port ${name} is missing ${method}()`);
      }
    }
  }
  return ports;
}

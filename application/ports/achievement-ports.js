// Ports the achievements add-on needs beyond the shared ones in ports.js. Kept in their own file
// so adding them does not change what the other companion add-ons ship.
//
// achievementRecords  get(playerId) -> achievement record | null;  save(record);  all()
// playerFacts         get(playerId) -> player fact | null;  save(fact)          (from main)
// claims              get(slot) -> archipelago fact | null;  save(fact)         (from main)
// rosters             get(ownerId) -> team fact | null;  save(fact)            (from protection)
// milestoneFacts      get(playerId) -> milestone fact | null;  save(fact)       (from main)
// time                now() -> milliseconds since 1970
// experience          give(playerId, points) -> true when given (the player is online)
// announcements       earned(playerId, [achievement])  (tells the player, and everyone for Gold)
// reporter            report(event)                                            (a report line)

export const ACHIEVEMENT_PORT_METHODS = Object.freeze({
  achievementRecords: ['get', 'save', 'all'],
  playerFacts: ['get', 'save'],
  claims: ['get', 'save'],
  rosters: ['get', 'save'],
  milestoneFacts: ['get', 'save'],
  time: ['now'],
  experience: ['give'],
  announcements: ['earned'],
  reporter: ['report'],
});

export function requireAchievementPorts(ports) {
  for (const [name, methods] of Object.entries(ACHIEVEMENT_PORT_METHODS)) {
    for (const method of methods) {
      if (typeof ports[name]?.[method] !== 'function') {
        throw new Error(`Port ${name} is missing ${method}()`);
      }
    }
  }
  return ports;
}

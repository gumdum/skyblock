// Port contracts the application layer depends on. Infrastructure supplies the real adapters;
// tests supply fakes. Each port is a plain object with these methods.
//
// profiles       get(playerId) -> profile | null;  save(profile)
// archipelagos   get(slot) -> archipelago | null;  save(archipelago);  listUnfinished() -> archipelago[]
// slots          allocate() -> slot                 (monotonic; never returns a used slot)
// areaLoader     request(bounds);  isReady(bounds) -> boolean;  release()
// blockWriter    apply(step) -> 'ok' | 'skipped' | 'unloaded'
// players        isOnline(playerId) -> boolean;  teleport(playerId, location);
//                setSpawnPoint(playerId, location);  notify(playerId, text)
// clock          day() -> number (fractional in-game days);  tick() -> number
// time           now() -> number                    (real time, ms; archive and cooldown periods)
// touchedAreas   get(slot) -> touched area | null;  save(area)
// purgeLoader    request(bounds);  isReady(bounds) -> boolean;  release()   (its own ticking area)
// creatures      clear(volume) -> 'ok' | 'unloaded'   (removes every non-player entity in it)
// presence       positions() -> [{x, y, z, dimensionId}]   (online players)
// reporter       report(event)                      (writes a GUMDUM_SKYBLOCK_REPORT line)
// log            info(text);  warn(text)
// companionBus   publish(route, payload)            (script event to the companion add-ons)
// claims         get(slot) -> archipelago fact | null;  save(fact);  all()  (protection replica)
// rosters        get(ownerId) -> team roster | null;  save(roster);  all()
// islandSettings get(ownerId) -> island settings | null;  save(settings);  all()   (teams)
// chatChoices    get(playerId) -> { playerId, ownerId } | null;  save(choice)        (teams)
// waypointBooks  get(playerId) -> waypoint book | null;  save(book)
// playerFacts    get(playerId) -> player fact | null;  save(fact)           (companion replica)
// challengeRecords get(playerId) -> challenge record | null;  save(record);  all() (optional:
//                  publishAll uses it to answer FACTS_REQUEST with every CHALLENGE_FACT)
// calendar       today() -> whole day number (daily-reward days)
// inventories    counts(playerId, itemIds) -> {itemId: count};  give(playerId, [{item, count}])
// surroundings   blockCounts(playerId, blockIds) -> {counts, position, dimensionId} | null
// experience     levelOf(playerId) -> whole experience level;  spendLevels(playerId, levels)
// ticker         tick() -> number                   (server ticks; the expedition builder)
// instances      get(index) -> instance | null;  save(instance);  all();  remove(index)   (expeditions)
// returnPoints   get(playerId) -> return point | null;  save(point);  remove(playerId)   (expeditions)
// challengeFacts get(playerId) -> challenge fact | null;  save(fact)     (companion replica)
// islandState    get() -> signature | null;  save(signature)  (the Expedition Island last built)
// builder        enqueue(job);  tick();  progressOf(key);  waitingAhead(key)   (instance builder)
// blockReader    typeAt({x, y, z}) -> block type id | null   (null where the chunk is not loaded;
//                  home pad landings)

export const PORT_METHODS = Object.freeze({
  profiles: ['get', 'save'],
  archipelagos: ['get', 'save', 'listUnfinished'],
  slots: ['allocate'],
  areaLoader: ['request', 'isReady', 'release'],
  blockWriter: ['apply'],
  players: ['isOnline', 'teleport', 'setSpawnPoint', 'notify'],
  clock: ['day', 'tick'],
  time: ['now'],
  touchedAreas: ['get', 'save'],
  purgeLoader: ['request', 'isReady', 'release'],
  creatures: ['clear'],
  presence: ['positions'],
  reporter: ['report'],
  log: ['info', 'warn'],
  companionBus: ['publish'],
  claims: ['get', 'save', 'all'],
  rosters: ['get', 'save', 'all'],
  islandSettings: ['get', 'save', 'all'],
  chatChoices: ['get', 'save'],
  waypointBooks: ['get', 'save'],
  playerFacts: ['get', 'save'],
  challengeRecords: ['get', 'save'],
  calendar: ['today'],
  inventories: ['counts', 'give'],
  surroundings: ['blockCounts'],
  experience: ['levelOf', 'spendLevels'],
  ticker: ['tick'],
  instances: ['get', 'save', 'all', 'remove'],
  returnPoints: ['get', 'save', 'remove'],
  challengeFacts: ['get', 'save'],
  islandState: ['get', 'save'],
  builder: ['enqueue', 'tick', 'progressOf', 'waitingAhead'],
  blockReader: ['typeAt'],
});

export const WriteResult = Object.freeze({ OK: 'ok', SKIPPED: 'skipped', UNLOADED: 'unloaded' });

// Fails fast at wiring time if an adapter is missing a method.
export function requirePorts(ports, names) {
  for (const name of names) {
    const port = ports[name];
    for (const method of PORT_METHODS[name] ?? []) {
      if (typeof port?.[method] !== 'function') {
        throw new Error(`Port ${name} is missing ${method}()`);
      }
    }
  }
  return ports;
}

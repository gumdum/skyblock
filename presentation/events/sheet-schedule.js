// When an add-on reports its part of players' score sheets (Gumdum, 2026-12-09; the website wants a
// fresh file on every join and leave and at least every 5 minutes while anyone is online):
//
//   * at startup, every player the add-on knows, one every few ticks, so offline players' sheets
//     reach the Herald too;
//   * a few seconds after a player joins, and as they leave;
//   * every 5 minutes for everyone online, spread over a few ticks.
//
// `live` (main only) reads the player while they are here: { read(player) -> live data }. A leaving
// player is read in the before-event, which is read-only, and reported once they have gone.
// `seen(playerId)` (main only) is told whenever a report is made with the player present.
export const SHEET_EVERY_TICKS = 6000;
export const JOIN_DELAY_TICKS = 100;
export const SWEEP_START_TICKS = 200;
export const SWEEP_STEP_TICKS = 2;
export const SPREAD_TICKS = 2;

export function scheduleSheets({ world, system, publisher, log, live = null, seen = null }) {
  const read = player => {
    if (!live) {
      return null;
    }
    try {
      return live.read(player);
    } catch (error) {
      log.warn(`Could not read ${player.name} for their score sheet: ${error}`);
      return null;
    }
  };
  const report = (playerId, data, present) => {
    try {
      if (present && seen) {
        seen(playerId);
      }
      publisher.report(playerId, data);
    } catch (error) {
      log.warn(`Could not report the ${publisher.part} score sheet of ${playerId}: ${error?.stack ?? error}`);
    }
  };
  const reportPlayer = player => {
    if (player?.isValid !== false) {
      report(player.id, read(player), true);
    }
  };

  system.runTimeout(() => {
    let queue = [];
    try {
      queue = publisher.knownIds();
    } catch (error) {
      log.warn(`Could not list players for the ${publisher.part} score sheets: ${error}`);
    }
    const job = system.runInterval(() => {
      const playerId = queue.shift();
      if (playerId === undefined) {
        system.clearRun(job);
        return;
      }
      const player = world.getPlayers().find(candidate => candidate.id === playerId);
      if (player) {
        reportPlayer(player);
      } else {
        report(playerId, null, false);
      }
    }, SWEEP_STEP_TICKS);
  }, SWEEP_START_TICKS);

  world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
    if (initialSpawn) {
      system.runTimeout(() => reportPlayer(player), JOIN_DELAY_TICKS);
    }
  });

  const leaving = new Map();
  if (live) {
    world.beforeEvents.playerLeave?.subscribe(({ player }) => {
      leaving.set(player.id, read(player));
    });
  }
  world.afterEvents.playerLeave.subscribe(({ playerId }) => {
    const data = leaving.get(playerId) ?? null;
    leaving.delete(playerId);
    report(playerId, data, Boolean(live));
  });

  system.runInterval(() => {
    world.getPlayers().forEach((player, index) => system.runTimeout(() => reportPlayer(player), index * SPREAD_TICKS));
  }, SHEET_EVERY_TICKS);

  return Object.freeze({ report: player => reportPlayer(player) });
}

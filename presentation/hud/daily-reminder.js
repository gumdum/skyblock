// When to tell a player their daily reward is waiting. The reminder waits until the player has
// been on their island for a moment (arrival brings its own messages and forms), then shows once
// per session in chat and as a line on the on-screen display for a while, or until they claim.
export const REMINDER_DELAY_TICKS = 200;
export const REMINDER_SHOW_TICKS = 600;

export function createDailyReminder({ delayTicks = REMINDER_DELAY_TICKS, showTicks = REMINDER_SHOW_TICKS } = {}) {
  const sessions = new Map();

  // What to do for one player at tick `now`:
  // { announce: true } the first time, { hud: true } while the line should show,
  // { clear: true } once when it should go away.
  function check(playerId, now, { hasIsland, dailyAvailable }) {
    let session = sessions.get(playerId);
    if (!session) {
      session = { since: null, shownAt: null, showing: false };
      sessions.set(playerId, session);
    }
    if (!hasIsland) {
      session.since = null;
      return stop(session);
    }
    if (session.since === null) {
      session.since = now;
    }
    if (session.shownAt === null) {
      if (dailyAvailable && now - session.since >= delayTicks) {
        session.shownAt = now;
        session.showing = true;
        return { announce: true, hud: true, clear: false };
      }
      return { announce: false, hud: false, clear: false };
    }
    if (session.showing && dailyAvailable && now - session.shownAt < showTicks) {
      return { announce: false, hud: true, clear: false };
    }
    return stop(session);
  }

  function stop(session) {
    const clear = session.showing;
    session.showing = false;
    return { announce: false, hud: false, clear };
  }

  return Object.freeze({
    check,
    forget: playerId => sessions.delete(playerId),
  });
}

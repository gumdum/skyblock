// In-game time: fractional days since the world began, and the current server tick.

const TICKS_PER_DAY = 24000;

export function createWorldClock({ world, system }) {
  return Object.freeze({
    day() {
      try {
        return world.getAbsoluteTime() / TICKS_PER_DAY;
      } catch {
        return 0;
      }
    },
    tick: () => system.currentTick ?? 0,
  });
}

// Real time, for periods that must not stretch or shrink with server uptime (archive, cooldowns).
export function createRealTime({ now = () => Date.now() } = {}) {
  return Object.freeze({ now });
}

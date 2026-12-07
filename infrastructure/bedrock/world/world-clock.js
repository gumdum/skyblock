// In-game time: fractional days on the world's day cycle, and the current server tick.
//
// The day cycle, not absolute time (Gumdum, 2026-12-07: "When I sleep it is not auto updating to
// the next day"). Sleeping jumps the time of day to morning without adding to the world's absolute
// tick count, so days read from absolute time never counted a night slept through. The day number
// plus the time of day moves forward when players sleep, the same as the sky.

const TICKS_PER_DAY = 24000;

export function createWorldClock({ world, system }) {
  return Object.freeze({
    day() {
      try {
        return world.getDay() + world.getTimeOfDay() / TICKS_PER_DAY;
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

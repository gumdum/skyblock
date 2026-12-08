// Sleeping for yourself (Gumdum, 2026-12-07): "if a person sleeps just their instance cycles".
// Minecraft keeps one sky for the whole world, so the night itself is skipped only when everyone
// on the server is asleep (the playerssleepingpercentage game rule at 100). A player who sleeps
// while others are awake is woken after a short rest with the night counted for them alone
// (withNightSlept), night vision until sunrise, and word that it is still night on the server.

export const TICKS_PER_DAY = 24000;

// The playerssleepingpercentage game rule this needs: everyone on the server asleep to skip a night.
export const EVERYONE_SLEEPS_PERCENT = 100;

// The night: from sunset (time of day 12000) until the next morning (the next whole world day).
const NIGHT_STARTS = 0.5;

// How long a player lies in bed before being woken alone. Longer than Minecraft's own wait before
// it skips the night, so a night that everyone sleeps through is always the game's to skip.
export const SLEEP_WAKE_AFTER_TICKS = 160;

// The world day of the morning that ends the night at `worldDay`; null by day (a thunderstorm
// lets players sleep by day, which is no night slept through).
export function nightMorning(worldDay) {
  if (!Number.isFinite(worldDay) || worldDay < 0) {
    return null;
  }
  const whole = Math.floor(worldDay);
  return worldDay - whole >= NIGHT_STARTS ? whole + 1 : null;
}

// Ticks from `worldDay` until the morning: how long the night vision lasts.
export function ticksUntil(morningDay, worldDay) {
  if (!Number.isFinite(morningDay) || !Number.isFinite(worldDay)) {
    return 0;
  }
  return Math.max(0, Math.round((morningDay - worldDay) * TICKS_PER_DAY));
}

// Whether a player in bed since `sinceTick` is woken alone now: they have rested long enough, the
// night is not over, and someone on the server is still awake.
export function shouldWakeAlone({ sinceTick, nowTick, morningDay, worldDay, everyoneAsleep }) {
  return !everyoneAsleep
    && nowTick - sinceTick >= SLEEP_WAKE_AFTER_TICKS
    && Number.isFinite(morningDay) && worldDay < morningDay;
}

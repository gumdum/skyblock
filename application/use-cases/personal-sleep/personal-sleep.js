// Sleeping for yourself (Gumdum, 2026-12-07). Watches who is in bed; a player who rests while others
// are awake is woken alone with the night counted for them, and a night the whole server sleeps
// through counts the same way for everyone who slept.
import { withNightSlept, islandDayOf, ProfileState } from '../../../domain/players/player-profile.js';
import { nightMorning, shouldWakeAlone, ticksUntil } from '../../../domain/players/personal-sleep.js';
import { requirePorts } from '../../ports/ports.js';

export function createPersonalSleep(ports) {
  requirePorts(ports, ['profiles', 'clock']);
  const { profiles, clock } = ports;
  const inBed = new Map(); // playerId -> { sinceTick, bedtimePlayed, morningDay, woken }

  function credit(playerId, rest) {
    const profile = profiles.get(playerId);
    if (profile?.state !== ProfileState.ACTIVE) {
      return null;
    }
    const slept = withNightSlept(profile, rest);
    if (slept !== profile) {
      profiles.save(slept);
    }
    return slept;
  }

  // `players`: everyone online, as { playerId, sleeping }. Returns the players to wake alone, each
  // with their island day now and how many ticks are left until the morning.
  function tick(players) {
    const nowTick = clock.tick();
    const worldDay = clock.day();
    const online = new Set(players.map(player => player.playerId));
    for (const playerId of [...inBed.keys()]) {
      if (!online.has(playerId)) {
        inBed.delete(playerId);
      }
    }
    const everyoneAsleep = players.length > 0 && players.every(player => player.sleeping);
    const toWake = [];
    for (const { playerId, sleeping } of players) {
      const rest = inBed.get(playerId);
      if (!sleeping) {
        if (rest) {
          inBed.delete(playerId);
          // Out of bed after the morning came: the whole server slept the night through.
          if (!rest.woken && worldDay >= rest.morningDay) {
            credit(playerId, rest);
          }
        }
        continue;
      }
      if (!rest) {
        const morningDay = nightMorning(worldDay);
        const profile = profiles.get(playerId);
        if (morningDay !== null && profile?.state === ProfileState.ACTIVE) {
          inBed.set(playerId, { sinceTick: nowTick, bedtimePlayed: profile.playedDays, morningDay, woken: false });
        }
        continue;
      }
      if (rest.woken || !shouldWakeAlone({ sinceTick: rest.sinceTick, nowTick, morningDay: rest.morningDay, worldDay, everyoneAsleep })) {
        continue;
      }
      rest.woken = true;
      const before = profiles.get(playerId);
      const slept = credit(playerId, rest);
      if (slept) {
        // `counted` is false for a second sleep the same night: woken, but no new day.
        toWake.push({ playerId, islandDay: islandDayOf(slept), counted: !(Number.isFinite(before?.restedUntil) && before.restedUntil >= rest.morningDay), nightTicks: ticksUntil(rest.morningDay, worldDay) });
      }
    }
    return toWake;
  }

  return Object.freeze({ tick });
}

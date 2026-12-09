// Main's part of a player's score sheet: identity, mode, days, runs, milestones, islands, the best
// Hardcore run, and (while the player is online) experience level and gear. A player who switched
// "Show me on gumdum.com" off sends only that they are hidden.
import { BIOME_THEMES } from '../islands/biome-themes.js';
import { HARDCORE_STREAKS, ITEM_MILESTONES, islandsReached } from '../players/milestones.js';
import { ProfileState, bestHardcoreDaysOf, runDaysOf } from '../players/player-profile.js';
import { normalizeSettings } from '../players/player-settings.js';

export const ISLANDS_TOTAL = BIOME_THEMES.length;
// Every milestone there is: each biome island, every island, the key items, and the Hardcore streaks.
export const MILESTONES_TOTAL = BIOME_THEMES.length + 1 + ITEM_MILESTONES.length + HARDCORE_STREAKS.length;

const clampCount = (value, total) => Math.max(0, Math.min(value, total));

export function isHidden(profile) {
  return normalizeSettings(profile?.settings).showOnWebsite === false;
}

// `live`: { xpLevel, gear } read from the player while they are on the server, or null.
export function mainSheet(profile, live = null) {
  if (!profile?.playerId || !profile.name) {
    return null;
  }
  if (isHidden(profile)) {
    return { name: profile.name, hidden: true };
  }
  const milestones = profile.milestones ?? [];
  const sheet = {
    name: profile.name,
    hidden: false,
    mode: profile.state === ProfileState.ACTIVE ? profile.mode : profile.lastMode,
    active: profile.state === ProfileState.ACTIVE,
    played_days: Math.max(0, Math.floor(runDaysOf(profile) ?? 0)),
    runs: profile.runs,
    hardcore_deaths: profile.hardcoreDeaths,
    start_overs: profile.startOvers,
    milestones: { earned: clampCount(milestones.length, MILESTONES_TOTAL), total: MILESTONES_TOTAL },
    islands: { reached: clampCount(islandsReached(milestones), ISLANDS_TOTAL), total: ISLANDS_TOTAL },
    best_hardcore_days: Math.max(0, Math.floor(bestHardcoreDaysOf(profile))),
    last_seen_at: profile.lastSeenAt ?? null,
    // The player was on the server when this was written (joining, playing, or leaving).
    seen_now: Boolean(live),
  };
  if (live) {
    sheet.xp_level = Number.isInteger(live.xpLevel) && live.xpLevel >= 0 ? live.xpLevel : 0;
    sheet.gear = live.gear ?? null;
  }
  return sheet;
}

// Player-facing text and the on-screen display line. Formatting only; no game rules here.
import { PlayMode } from '../../domain/players/play-mode.js';

export const BRAND = '§6[Skyblock]§r';
export const HARDCORE_MARK = '☠';

export const say = text => `${BRAND} ${text}`;

const THEMES = Object.freeze({
  gold: { label: '§6', value: '§f' },
  aqua: { label: '§b', value: '§f' },
  white: { label: '§f', value: '§7' },
});

const DIMENSIONS = Object.freeze({ overworld: 'Overworld', nether: 'Nether', the_end: 'The End' });

export function dimensionLabel(dimensionId) {
  const id = String(dimensionId ?? '').replace('minecraft:', '');
  return DIMENSIONS[id] ?? (id || 'Unknown');
}

export function modeLabel(mode) {
  return mode === PlayMode.HARDCORE ? `§c${HARDCORE_MARK} Hardcore§r` : '§aSurvival§r';
}

// Builds the action-bar text for one player, or '' when there is nothing to show.
// `extras` are lines handed over by companion add-ons (a waypoint tracker, for example).
export function hudText({ settings, location, dimensionId, status, buildProgress, extras = [] }) {
  const colors = THEMES[settings.colorTheme] ?? THEMES.gold;
  const parts = [];
  if (buildProgress !== null && buildProgress !== undefined) {
    parts.push(`§eBuilding your island… ${buildProgress}%§r`);
  }
  if (settings.showCoordinates && location) {
    parts.push(`${colors.label}XYZ ${colors.value}${Math.floor(location.x)}, ${Math.floor(location.y)}, ${Math.floor(location.z)}§r`);
  }
  if (settings.showIslandDay && status?.active) {
    parts.push(`${colors.label}Island Day ${colors.value}${status.islandDay}§r`);
  }
  if (settings.showDimension) {
    parts.push(`${colors.label}World ${colors.value}${dimensionLabel(dimensionId)}§r`);
  }
  // Hardcore is always shown: it is the badge players earned.
  if (status?.active && status.mode === PlayMode.HARDCORE) {
    parts.push(`§c${HARDCORE_MARK} Hardcore §fDay ${status.hardcoreDays}§r`);
  }
  parts.push(...extras.filter(Boolean));
  return parts.join(settings.style === 'stacked' ? '\n' : ' §8|§r ');
}

export function nameTagFor(name, mode) {
  return mode === PlayMode.HARDCORE ? `§c${HARDCORE_MARK}§r ${name}` : name;
}

export function deathAnnouncement({ name, outcome, hardcoreDays }) {
  if (outcome === 'retire_and_restart') {
    return say(`§c${HARDCORE_MARK} ${name}'s Hardcore run ended on day ${hardcoreDays}.§r Fresh islands await.`);
  }
  return null;
}

// Waking alone after sleeping while others were awake (Gumdum, 2026-12-07). `counted` is false for a
// second sleep the same night, which adds no day.
export function wakeMessage({ islandDay, counted }) {
  const lines = counted
    ? [
      say(`§fYou slept. Day ${islandDay} has begun for you.`),
      "§7It's still night on the server: the sun comes up for everyone at once.",
      '§fReset:§7 your spawn point is set at this bed, and your day is counted.',
    ]
    : [
      say('§fYou rested, but this night is already counted for you.'),
      "§7It's still night on the server: the sun comes up for everyone at once.",
    ];
  return [
    ...lines,
    '§fNight vision§7 lasts until sunrise.',
    '§fMonsters still roam the night.§7 Stay near your torches.',
  ].join('\n');
}

export const WAKE_HUD_TEXT = '§fStill night on the server§7 · Night vision until sunrise';

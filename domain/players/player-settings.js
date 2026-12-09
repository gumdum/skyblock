// Per-player display preferences shown in the Realm Book's Skyblock settings.
// Coordinates and island day default on: getting home across the void without them is miserable.
// `showOnWebsite` is whether the player's score sheet appears on gumdum.com (Gumdum, 2026-12-09:
// a switch in the Skyblock settings, on by default; off leaves only "hidden" in the exported file).

export const DISPLAY_STYLES = Object.freeze(['condensed', 'stacked']);
export const COLOR_THEMES = Object.freeze(['gold', 'aqua', 'white']);
export const UPDATE_SPEEDS = Object.freeze({ smooth: 10, balanced: 20, relaxed: 40 });

export const DEFAULT_SETTINGS = Object.freeze({
  showCoordinates: true,
  showIslandDay: true,
  showDimension: false,
  style: 'condensed',
  colorTheme: 'gold',
  updateSpeed: 'balanced',
  showOnWebsite: true,
});

export function normalizeSettings(source) {
  const input = source && typeof source === 'object' ? source : {};
  const bool = (value, fallback) => (typeof value === 'boolean' ? value : fallback);
  return Object.freeze({
    showCoordinates: bool(input.showCoordinates, DEFAULT_SETTINGS.showCoordinates),
    showIslandDay: bool(input.showIslandDay, DEFAULT_SETTINGS.showIslandDay),
    showDimension: bool(input.showDimension, DEFAULT_SETTINGS.showDimension),
    style: DISPLAY_STYLES.includes(input.style) ? input.style : DEFAULT_SETTINGS.style,
    colorTheme: COLOR_THEMES.includes(input.colorTheme) ? input.colorTheme : DEFAULT_SETTINGS.colorTheme,
    updateSpeed: Object.prototype.hasOwnProperty.call(UPDATE_SPEEDS, input.updateSpeed) ? input.updateSpeed : DEFAULT_SETTINGS.updateSpeed,
    showOnWebsite: bool(input.showOnWebsite, DEFAULT_SETTINGS.showOnWebsite),
  });
}

export function updateIntervalTicks(settings) {
  return UPDATE_SPEEDS[normalizeSettings(settings).updateSpeed];
}

// Frog colours by island (Gumdum, 2026-12-06). Bedrock picks a frog's colour from the biome it is
// born in, but the whole void world is one plains biome, so every frog that grows from a tadpole
// would be orange. A theme stands in for the biome: a frog grown on a warm island turns white, one
// on a cold island turns green, and any other island keeps the orange temperate frog. The names
// are the frog's own spawn events.
export const FrogClimate = Object.freeze({
  WARM: 'spawn_warm',
  COLD: 'spawn_cold',
  TEMPERATE: 'spawn_temperate',
});

// The same biomes Bedrock treats as warm or cold for frogs.
export const WARM_THEMES = Object.freeze(['desert', 'badlands', 'jungle', 'bamboo_jungle', 'savanna', 'mangrove_swamp']);
export const COLD_THEMES = Object.freeze(['snowy_tundra', 'ice_spikes']);

export function frogClimateOf(themeId) {
  if (WARM_THEMES.includes(themeId)) {
    return FrogClimate.WARM;
  }
  if (COLD_THEMES.includes(themeId)) {
    return FrogClimate.COLD;
  }
  return FrogClimate.TEMPERATE;
}

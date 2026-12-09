// Skyblock milestones. Bedrock scripts cannot see vanilla achievements, so Skyblock defines its
// own: reaching each biome island, key items, and Hardcore day streaks.
import { BIOME_THEMES } from '../islands/biome-themes.js';
import { maxExtent } from '../islands/island-shape.js';

export const ITEM_MILESTONES = Object.freeze([
  { id: 'item:iron_ingot', item: 'minecraft:iron_ingot', title: 'Smelted their first iron' },
  { id: 'item:lava_bucket', item: 'minecraft:lava_bucket', title: 'Bottled the volcano (first lava bucket)' },
  { id: 'item:diamond', item: 'minecraft:diamond', title: 'Found a diamond in the sky' },
  { id: 'item:ender_pearl', item: 'minecraft:ender_pearl', title: 'Got their hands on an ender pearl' },
]);

export const HARDCORE_STREAKS = Object.freeze([7, 30, 100]);
export const ALL_ISLANDS_MILESTONE = 'visit:all';

const VISIT_PREFIX = 'visit:';
const VERTICAL_REACH = 12;

export function visitMilestoneId(themeId) {
  return `${VISIT_PREFIX}${themeId}`;
}

export function milestoneTitle(id) {
  if (id === ALL_ISLANDS_MILESTONE) {
    // A run has 21 to 25 biome islands, by when it began (layouts 1 to 4) and any it was given since.
    return 'Set foot on every biome island';
  }
  if (id.startsWith(VISIT_PREFIX)) {
    const theme = BIOME_THEMES.find(candidate => visitMilestoneId(candidate.id) === id);
    return theme ? `Reached the ${theme.name} island` : id;
  }
  if (id.startsWith('hardcore:')) {
    return `Survived ${id.slice('hardcore:'.length)} days in Hardcore`;
  }
  return ITEM_MILESTONES.find(milestone => milestone.id === id)?.title ?? id;
}

// Which biome island (if any) a position stands on, given the archipelago's laid-out islands.
export function islandAt(position, archipelagoCenter, islands) {
  for (const island of islands) {
    if (island.id === 'home') {
      continue;
    }
    const cx = archipelagoCenter.x + island.offset.dx;
    const cy = archipelagoCenter.y + island.offset.dy;
    const cz = archipelagoCenter.z + island.offset.dz;
    const horizontal = Math.hypot(position.x - cx, position.z - cz);
    if (horizontal <= maxExtent(island.radius) && Math.abs(position.y - cy) <= VERTICAL_REACH) {
      return island;
    }
  }
  return null;
}

// New milestones earned by standing at `position` and carrying `itemIds`, given those already held.
// `islandThemeIds` are the run's own biome islands (every theme when not given).
export function earnedMilestones({ held, standingOnThemeId, itemIds, hardcoreDays, islandThemeIds = BIOME_THEMES.map(theme => theme.id) }) {
  const owned = new Set(held);
  const earned = [];
  const award = id => {
    if (!owned.has(id)) {
      owned.add(id);
      earned.push(id);
    }
  };

  if (standingOnThemeId) {
    award(visitMilestoneId(standingOnThemeId));
  }
  if (islandThemeIds.length && islandThemeIds.every(themeId => owned.has(visitMilestoneId(themeId)))) {
    award(ALL_ISLANDS_MILESTONE);
  }
  const items = new Set(itemIds ?? []);
  for (const milestone of ITEM_MILESTONES) {
    if (items.has(milestone.item)) {
      award(milestone.id);
    }
  }
  if (Number.isFinite(hardcoreDays)) {
    for (const streak of HARDCORE_STREAKS) {
      if (hardcoreDays >= streak) {
        award(`hardcore:${streak}`);
      }
    }
  }
  return earned;
}

// How many biome islands a run's milestones say the player reached.
export function islandsReached(milestones) {
  return (milestones ?? []).filter(id => typeof id === 'string' && id.startsWith(VISIT_PREFIX) && id !== ALL_ISLANDS_MILESTONE).length;
}

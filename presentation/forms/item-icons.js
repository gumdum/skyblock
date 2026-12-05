// Pictures for reward items on form buttons, so a challenge reads like a trade: what you bring,
// then the picture and name of what you get. Paths are the vanilla resource pack's own textures
// (checked against Mojang's bedrock-samples), because forms take a texture path, not an item id.
const ICONS = Object.freeze({
  'minecraft:apple': 'textures/items/apple',
  'minecraft:beetroot_seeds': 'textures/items/seeds_beetroot',
  'minecraft:bone': 'textures/items/bone',
  'minecraft:bone_meal': 'textures/items/dye_powder_white',
  'minecraft:carrot': 'textures/items/carrot',
  'minecraft:coal': 'textures/items/coal',
  'minecraft:cocoa_beans': 'textures/items/dye_powder_brown',
  'minecraft:dirt': 'textures/blocks/dirt',
  'minecraft:ender_pearl': 'textures/items/ender_pearl',
  'minecraft:experience_bottle': 'textures/items/experience_bottle',
  'minecraft:flint_and_steel': 'textures/items/flint_and_steel',
  'minecraft:golden_apple': 'textures/items/apple_golden',
  'minecraft:golden_carrot': 'textures/items/carrot_golden',
  'minecraft:grass_block': 'textures/blocks/grass_side_carried',
  'minecraft:hopper': 'textures/items/hopper',
  'minecraft:iron_ingot': 'textures/items/iron_ingot',
  'minecraft:lantern': 'textures/items/lantern',
  'minecraft:lava_bucket': 'textures/items/bucket_lava',
  'minecraft:lead': 'textures/items/lead',
  'minecraft:leather': 'textures/items/leather',
  'minecraft:name_tag': 'textures/items/name_tag',
  'minecraft:nether_wart': 'textures/items/nether_wart',
  'minecraft:painting': 'textures/items/painting',
  'minecraft:podzol': 'textures/blocks/dirt_podzol_side',
  'minecraft:potato': 'textures/items/potato',
  'minecraft:pumpkin_seeds': 'textures/items/seeds_pumpkin',
  'minecraft:sand': 'textures/blocks/sand',
});

// The picture for an item, or undefined when there is none (the button then has no picture).
export function itemIcon(id) {
  return ICONS[id];
}

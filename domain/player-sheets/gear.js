// "Last seen wearing": the six equipment slots as the score sheet shows them (Gumdum, 2026-12-09).
// Never inventory, and never a custom anvil name: an item's name comes from its id alone, in the
// game's standard English ("minecraft:diamond_helmet" is "Diamond Helmet").

export const GEAR_SLOTS = Object.freeze(['head', 'chest', 'legs', 'feet', 'mainhand', 'offhand']);
export const MAX_ENCHANTMENTS = 16;

const SMALL_WORDS = new Set(['of', 'the', 'on', 'a', 'and', 'with', 'o']);

// Ids whose English name is not the id's own words.
const ITEM_NAMES = Object.freeze({
  'minecraft:turtle_helmet': 'Turtle Shell',
  'minecraft:tnt': 'TNT',
  'minecraft:carrot_on_a_stick': 'Carrot on a Stick',
  'minecraft:warped_fungus_on_a_stick': 'Warped Fungus on a Stick',
  'minecraft:filled_map': 'Map',
  'minecraft:empty_map': 'Empty Map',
  'minecraft:skull': 'Skull',
  'minecraft:lit_pumpkin': "Jack o'Lantern",
  'minecraft:appleenchanted': 'Enchanted Golden Apple',
  'minecraft:enchanted_golden_apple': 'Enchanted Golden Apple',
  'minecraft:totem_of_undying': 'Totem of Undying',
});

const ENCHANTMENT_NAMES = Object.freeze({
  binding: 'Curse of Binding',
  vanishing: 'Curse of Vanishing',
});

function words(id) {
  const name = String(id).split(':').pop().replace(/[^a-z0-9_]/gi, '_');
  return name.split('_').filter(Boolean).map((word, index) => (
    index > 0 && SMALL_WORDS.has(word.toLowerCase()) ? word.toLowerCase() : word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()
  )).join(' ');
}

export function itemName(typeId) {
  return ITEM_NAMES[typeId] ?? (words(typeId) || 'Unknown Item');
}

export function enchantmentName(enchantmentId) {
  const id = String(enchantmentId ?? '').split(':').pop();
  return ENCHANTMENT_NAMES[id] ?? (words(id) || 'Unknown Enchantment');
}

const isWhole = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;

// `raw`: { typeId, amount, enchantments: [{ id, level }], damage, maxDurability } from the player's
// equipment, or null for an empty slot. Returns the sheet's item, or null.
export function gearItem(raw) {
  const typeId = String(raw?.typeId ?? '').toLowerCase();
  if (!/^[a-z0-9_.-]+:[a-z0-9_./-]+$/.test(typeId) || typeId === 'minecraft:air') {
    return null;
  }
  const enchantments = (Array.isArray(raw.enchantments) ? raw.enchantments : [])
    .filter(entry => entry && isWhole(entry.level, 1, 255))
    .slice(0, MAX_ENCHANTMENTS)
    .map(entry => ({ name: enchantmentName(entry.id), level: entry.level }));
  const max = raw.maxDurability;
  const durability = isWhole(max, 1, 100000) && Number.isFinite(raw.damage)
    ? { remaining: Math.max(0, Math.min(max, max - Math.floor(raw.damage))), max }
    : null;
  return {
    id: typeId,
    name: itemName(typeId),
    count: Math.max(1, Math.min(255, Number.isInteger(raw.amount) ? raw.amount : 1)),
    enchantments,
    durability,
  };
}

// The six slots from what the adapter read: every slot present, null when empty.
export function gearOf(rawSlots) {
  const gear = {};
  for (const slot of GEAR_SLOTS) {
    gear[slot] = gearItem(rawSlots?.[slot] ?? null);
  }
  return gear;
}

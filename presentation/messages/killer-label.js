// What killed a player, in words for the Herald (Gumdum, 2026-12-06: "have the Herald say why they
// died"). A player is named; a mob gets its name tag, or its kind with an article ("a Zombie",
// "an Enderman", "the Ender Dragon").
const THE = new Set(['minecraft:ender_dragon', 'minecraft:wither', 'minecraft:elder_guardian']);

export function readableType(typeId) {
  return String(typeId ?? '')
    .replace(/^[a-z0-9_.-]+:/, '')
    .split('_')
    .filter(Boolean)
    .map(word => word[0].toUpperCase() + word.slice(1))
    .join(' ');
}

export function mobLabel(typeId, nameTag) {
  if (nameTag) {
    return String(nameTag);
  }
  const kind = readableType(typeId);
  if (!kind) {
    return null;
  }
  if (THE.has(typeId)) {
    return `the ${kind}`;
  }
  return `${/^[AEIOU]/.test(kind) ? 'an' : 'a'} ${kind}`;
}

// { killer, killerIsPlayer } for a death's damage source, or {} when nothing living did it.
export function killerOf(damageSource) {
  try {
    const attacker = damageSource?.damagingEntity;
    if (attacker?.typeId === 'minecraft:player') {
      return attacker.name ? { killer: attacker.name, killerIsPlayer: true } : {};
    }
    const source = attacker ?? damageSource?.damagingProjectile;
    const label = source ? mobLabel(source.typeId, source.nameTag) : null;
    return label ? { killer: label, killerIsPlayer: false } : {};
  } catch {
    return {};
  }
}

// The home pad in ARCHIPELAGO_FACT (main 0.1.36 and teams 0.2.0): main adds `home`, the pad's block
// { x, y, z } (domain/islands/home-pad.js), to every archipelago fact once the home island is
// built, and null before then or once the islands are retired. Teams lands visitors' warps there.
//
// It lives beside skyblock-companion-contract.js rather than in it so the add-ons that never read
// the pad ship unchanged; they parse the fact as before and ignore the extra field.
const isPad = home => Boolean(home) && ['x', 'y', 'z'].every(axis => Number.isInteger(home[axis]));

export function withHome(fact, home) {
  return { ...fact, home: isPad(home) ? { x: home.x, y: home.y, z: home.z } : null };
}

// The pad from an ARCHIPELAGO_FACT message, or null (none yet, or main older than 0.1.36).
export function parseArchipelagoHome(message) {
  let fact;
  try {
    fact = JSON.parse(String(message ?? ''));
  } catch {
    return null;
  }
  const home = fact && typeof fact === 'object' && !fact.retired ? fact.home : null;
  return isPad(home) ? Object.freeze({ x: home.x, y: home.y, z: home.z }) : null;
}

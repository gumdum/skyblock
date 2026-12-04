// The shared Gumdum Realm Book contract, copied intentionally from gumdum/smp
// (addons/gumdum-smp/BP/scripts/shared/gumdum-shell-contract.js, revision 1.0.0) so any Gumdum
// add-on that announces itself the SMP way also appears in the Skyblock Realm Book.

export const SHELL_CONTRACT_REVISION = '1.0.0';
export const CANONICAL_REALM_BOOK_ITEM_ID = 'gumdum:realm_book';
export const REALM_BOOK_NAME = '§6Gumdum Realm Book§r';
export const MODULE_DISCOVERY_ROUTE = 'gumdum:discover_modules';
export const MODULE_REGISTRATION_ROUTE = 'gumdum:module_registration';
export const SKYBLOCK_MODULE_ID = 'skyblock';
export const SKYBLOCK_OPEN_ROUTE = 'gumdum:skyblock_open';
export const MODULE_REGISTRATION_MAX_AGE_TICKS = 1200;

// Normalizes one public module descriptor without reading another add-on's private state.
export function normalizeModuleDescriptor(source, currentTick = 0) {
  const module = source && typeof source === 'object' ? source : {};
  const id = String(module.id ?? '').trim();
  if (!id) {
    return null;
  }
  return {
    ...module,
    id,
    title: String(module.title ?? id).trim(),
    buttonLabel: String(module.buttonLabel ?? module.tabLabel ?? module.title ?? id).trim(),
    version: String(module.version ?? 'unknown').trim(),
    availability: String(module.availability ?? module.status ?? 'loaded').trim(),
    lastSeenTick: Number.isFinite(Number(module.lastSeenTick)) ? Number(module.lastSeenTick) : currentTick,
  };
}

export function moduleLooksLoaded(module) {
  const availability = String(module?.availability ?? module?.status ?? '').toLowerCase();
  return Boolean(module?.id)
    && !availability.includes('disabled')
    && !availability.includes('planned')
    && !availability.includes('not_installed')
    && !availability.includes('unavailable');
}

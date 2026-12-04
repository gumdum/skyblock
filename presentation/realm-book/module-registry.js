// The Realm Book's list of installed Gumdum modules. Skyblock is always first; other add-ons
// announce themselves over script events (the shared Gumdum shell contract) and drop off the
// list if their heartbeat stops.
import {
  MODULE_DISCOVERY_ROUTE,
  MODULE_REGISTRATION_ROUTE,
  MODULE_REGISTRATION_MAX_AGE_TICKS,
  SKYBLOCK_MODULE_ID,
  SKYBLOCK_OPEN_ROUTE,
  moduleLooksLoaded,
  normalizeModuleDescriptor,
} from '../../application/ports/gumdum-shell-contract.js';
import { isFromScript } from '../../application/ports/skyblock-companion-contract.js';

export function createModuleRegistry({ system, version, log }) {
  const discovered = new Map();

  const skyblock = Object.freeze({
    id: SKYBLOCK_MODULE_ID,
    module_id: 'gumdum:skyblock',
    addon_id: 'gumdum.skyblock_main',
    title: 'Gumdum Skyblock',
    buttonLabel: 'Skyblock',
    version,
    availability: 'loaded',
    summary: 'Your island, your mode, and your on-screen display.',
    route: { scriptEventId: SKYBLOCK_OPEN_ROUTE, message: 'open' },
  });

  function announce() {
    try {
      system.sendScriptEvent(MODULE_REGISTRATION_ROUTE, JSON.stringify({ ...skyblock, lastSeenTick: system.currentTick }));
    } catch (error) {
      log.warn(`Could not announce Skyblock module: ${error}`);
    }
  }

  function requestDiscovery() {
    try {
      system.sendScriptEvent(MODULE_DISCOVERY_ROUTE, 'refresh');
    } catch {}
  }

  // Handles a registration script event; returns true when it was one.
  function accept(event) {
    if (event?.id !== MODULE_REGISTRATION_ROUTE) {
      return false;
    }
    if (!isFromScript(event)) {
      return true;
    }
    try {
      const module = normalizeModuleDescriptor(JSON.parse(String(event.message ?? '')), system.currentTick);
      if (!module || module.id === SKYBLOCK_MODULE_ID || !moduleLooksLoaded(module)) {
        return true;
      }
      if (!discovered.has(module.id)) {
        log.info(`Realm Book module discovered: ${module.buttonLabel} v${module.version}`);
      }
      discovered.set(module.id, { ...module, observedAtTick: system.currentTick });
    } catch (error) {
      log.warn(`Ignoring invalid module registration: ${error}`);
    }
    return true;
  }

  function modules() {
    const now = system.currentTick;
    for (const [id, module] of discovered) {
      if (now - module.observedAtTick > MODULE_REGISTRATION_MAX_AGE_TICKS) {
        discovered.delete(id);
      }
    }
    const others = [...discovered.values()].sort((a, b) => a.buttonLabel.localeCompare(b.buttonLabel));
    return [skyblock, ...others];
  }

  return Object.freeze({ skyblock, announce, requestDiscovery, accept, modules, isDiscovery: event => event?.id === MODULE_DISCOVERY_ROUTE });
}

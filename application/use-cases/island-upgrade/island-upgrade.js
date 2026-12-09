// Operator: adds the islands a newer layout brings to one player's live run, without a reset
// (Gumdum, 2026-12-09: Dappled Forest and Pale Garden for IWCDrizille's Hardcore run and
// Gumdum1975's run, and "every island they lack"). Found by the player's name, like set-days.
//
// plan() changes nothing: it says which islands would be added, where, and whether any of them
// would land on a chunk the player has already built in or stood in (the slot's touched area),
// where building it would overwrite their work. apply() refuses in that case; otherwise it saves
// the upgraded run and the build worker builds the new islands like any other.
import { islandsToAdd, upgradeArchipelago } from '../../../domain/ownership/archipelago.js';
import { LAYOUT_VERSION } from '../../../domain/islands/archipelago-layout.js';
import { ProfileState } from '../../../domain/players/player-profile.js';
import { chunkKey, chunkOf } from '../../../domain/island-reset/purge-plan.js';
import { DomainError } from '../../../domain/shared/errors/domain-error.js';
import { requirePorts } from '../../ports/ports.js';

export function createIslandUpgrade(ports, geometry) {
  requirePorts(ports, ['profiles', 'archipelagos', 'touchedAreas']);
  const { profiles, archipelagos, touchedAreas } = ports;
  const { blueprintOf } = geometry;

  // The one live run whose owner has this name (case ignored).
  function runOf(name) {
    const wanted = String(name ?? '').trim().toLowerCase();
    const matches = archipelagos.all().filter(archipelago => {
      if (archipelago.retired) {
        return false;
      }
      const profile = profiles.get(archipelago.ownerId);
      const owner = (profile?.name || archipelago.ownerName).toLowerCase();
      return profile?.state === ProfileState.ACTIVE && profile.slot === archipelago.slot && owner === wanted;
    });
    if (matches.length !== 1) {
      throw new DomainError('unknown_player', `No single live run belongs to ${name}.`);
    }
    return matches[0];
  }

  // Chunks the island's blocks stand in, that the player has touched.
  function clashes(archipelago, blueprint) {
    const area = touchedAreas.get(archipelago.slot);
    if (!area) {
      return [];
    }
    if (area.all) {
      return ['the whole slot'];
    }
    const touched = new Set(area.chunks);
    const found = [];
    const { min, max } = blueprint.bounds;
    for (let cx = chunkOf(min.x); cx <= chunkOf(max.x); cx += 1) {
      for (let cz = chunkOf(min.z); cz <= chunkOf(max.z); cz += 1) {
        if (touched.has(chunkKey(cx, cz))) {
          found.push(chunkKey(cx, cz));
        }
      }
    }
    return found;
  }

  function plan(name) {
    const archipelago = runOf(name);
    const upgraded = upgradeArchipelago(archipelago);
    const islands = islandsToAdd(archipelago).map(id => {
      const blueprint = blueprintOf(upgraded, id);
      return { id, spawn: blueprint.spawn, bounds: blueprint.bounds, clashes: clashes(archipelago, blueprint) };
    });
    return {
      name: profiles.get(archipelago.ownerId)?.name || archipelago.ownerName,
      slot: archipelago.slot,
      from: archipelago.layout,
      to: islands.length ? LAYOUT_VERSION : archipelago.layout,
      islands,
    };
  }

  function apply(name) {
    const planned = plan(name);
    const blocked = planned.islands.filter(island => island.clashes.length);
    if (blocked.length) {
      throw new DomainError('islands_clash', `${planned.name}: ${blocked.map(island => island.id).join(', ')} would land where the player has built; nothing changed.`);
    }
    if (planned.islands.length) {
      archipelagos.save(upgradeArchipelago(archipelagos.get(planned.slot)));
    }
    return planned;
  }

  return Object.freeze({ plan, apply });
}

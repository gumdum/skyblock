// Remembers where players changed a live slot (a placed block, or standing on the ground there) so
// that clearing it later covers more than the generated islands.
import { claimSlotAt } from '../../../domain/protection/island-claims.js';
import { emptyTouchedArea, touch } from '../../../domain/island-reset/touched-area.js';
import { requirePorts } from '../../ports/ports.js';

export function createTouchTracker(ports) {
  requirePorts(ports, ['archipelagos', 'touchedAreas']);
  const { archipelagos, touchedAreas } = ports;

  // Returns true when the record changed.
  function record({ position, dimensionId }) {
    const slot = claimSlotAt(position, dimensionId);
    if (slot === null) {
      return false;
    }
    const archipelago = archipelagos.get(slot);
    if (!archipelago || archipelago.retired) {
      return false;
    }
    const current = touchedAreas.get(slot) ?? emptyTouchedArea(slot);
    const updated = touch(current, position);
    if (updated === current) {
      return false;
    }
    touchedAreas.save(updated);
    return true;
  }

  return Object.freeze({ record });
}

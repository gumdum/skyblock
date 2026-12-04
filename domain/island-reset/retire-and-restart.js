// Ends a run after a Hardcore death: the archipelago is retired in place (never cleared, never
// reused) and the player must start again on a brand-new slot.
import { applyDeath } from '../players/player-profile.js';
import { DeathOutcome } from '../players/play-mode.js';
import { retire } from '../ownership/archipelago.js';

export function resolveDeath(profile, archipelago) {
  const result = applyDeath(profile);
  if (result.outcome !== DeathOutcome.RETIRE_AND_RESTART) {
    return { ...result, archipelago };
  }
  return { ...result, archipelago: archipelago && archipelago.slot === result.retiredSlot ? retire(archipelago) : archipelago };
}

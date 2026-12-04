// Ends a run: after a Hardcore death, or when the player chooses Start Over. The islands are
// retired in place (locked, never reused, cleared after the archive period) and the player
// starts again on a brand-new slot.
import { applyDeath, startOver } from '../players/player-profile.js';
import { DeathOutcome } from '../players/play-mode.js';
import { retire } from '../ownership/archipelago.js';

const retireIfOwned = (archipelago, slot, now) => (archipelago && archipelago.slot === slot ? retire(archipelago, now) : archipelago);

export function resolveDeath(profile, archipelago, now = null) {
  const result = applyDeath(profile);
  if (result.outcome !== DeathOutcome.RETIRE_AND_RESTART) {
    return { ...result, archipelago };
  }
  return { ...result, archipelago: retireIfOwned(archipelago, result.retiredSlot, now) };
}

export function resolveStartOver(profile, archipelago, now) {
  const result = startOver(profile, now);
  return { ...result, archipelago: retireIfOwned(archipelago, result.retiredSlot, now) };
}

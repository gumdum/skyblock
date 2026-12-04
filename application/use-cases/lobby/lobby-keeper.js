// Makes sure the lobby pad exists: keeps its chunks loaded (a permanent ticking area), waits
// until they are, then writes (or repairs) the pad. Runs once per server start.
import { LOBBY_AREA, lobbyPadSteps } from '../../../domain/protection/lobby.js';
import { WriteResult } from '../../ports/ports.js';

export const LOBBY_LOAD_TIMEOUT_TICKS = 1200;

export function createLobbyKeeper({ areaLoader, blockWriter, clock, log }) {
  let state = 'start';
  let requestedAt = 0;

  // Returns true once the pad is in place; call every tick until then.
  function tick() {
    if (state === 'done') {
      return true;
    }
    if (state === 'start') {
      areaLoader.request(LOBBY_AREA);
      requestedAt = clock.tick();
      state = 'loading';
    }
    if (!areaLoader.isReady(LOBBY_AREA)) {
      if (clock.tick() - requestedAt > LOBBY_LOAD_TIMEOUT_TICKS) {
        log.warn('Lobby area did not load; retrying.');
        state = 'start';
      }
      return false;
    }
    for (const step of lobbyPadSteps()) {
      if (blockWriter.apply(step) === WriteResult.UNLOADED) {
        return false;
      }
    }
    state = 'done';
    log.info('Lobby pad ready.');
    return true;
  }

  return Object.freeze({ tick });
}

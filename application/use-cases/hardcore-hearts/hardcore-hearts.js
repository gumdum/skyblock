// Hardcore hearts use cases: remember each player's mode from main's facts, and work out the
// heart row to draw for them (or null for vanilla hearts).
import { heartRow } from '../../../domain/hardcore-hearts/heart-row.js';
import { requirePorts } from '../../ports/ports.js';

export function createHardcoreHearts(ports) {
  requirePorts(ports, ['playerFacts']);
  const { playerFacts } = ports;

  return Object.freeze({
    recordPlayer: fact => playerFacts.save(fact),
    rowFor(playerId, vitals) {
      const fact = playerFacts.get(playerId);
      return heartRow({ mode: fact?.active ? fact.mode : null, vitals });
    },
  });
}

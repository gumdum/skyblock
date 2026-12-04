// Lines that companion add-ons hand to main's on-screen display, one per add-on per player.
// A line disappears when its add-on clears it or stops refreshing it.
import { HUD_SEGMENT_MAX_AGE_TICKS } from '../../application/ports/skyblock-companion-contract.js';

export function createHudSegments({ maxAgeTicks = HUD_SEGMENT_MAX_AGE_TICKS } = {}) {
  const byPlayer = new Map();

  function accept({ playerId, source, text }, tick) {
    const lines = byPlayer.get(playerId) ?? new Map();
    if (text) {
      lines.set(source, { text, tick });
    } else {
      lines.delete(source);
    }
    if (lines.size) {
      byPlayer.set(playerId, lines);
    } else {
      byPlayer.delete(playerId);
    }
  }

  function textsFor(playerId, now) {
    const lines = byPlayer.get(playerId);
    if (!lines) {
      return [];
    }
    for (const [source, line] of lines) {
      if (now - line.tick > maxAgeTicks) {
        lines.delete(source);
      }
    }
    return [...lines.keys()].sort().map(source => lines.get(source).text);
  }

  return Object.freeze({ accept, textsFor, forget: playerId => byPlayer.delete(playerId) });
}

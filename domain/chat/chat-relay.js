// Which in-game chat lines go to the Discord chat channel, and how they read there
// (Gumdum, 2026-12-08: chat goes both ways between the game and #skyblock).

export const CHAT_RELAY_MAX_LENGTH = 500;
// A player may send at most this many lines to Discord within the window; the rest stay in game.
export const CHAT_BURST_LIMIT = 5;
export const CHAT_BURST_WINDOW_MS = 10_000;

// The text to relay, or null when the line stays in the game: whispers and other lines aimed
// at chosen players, and lines that are empty once colour codes and control characters go.
export function relayableChat({ message, direct = false }) {
  if (direct) {
    return null;
  }
  const text = String(message ?? '')
    .replace(/§./gsu, '')
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  if (!text) {
    return null;
  }
  return text.length <= CHAT_RELAY_MAX_LENGTH ? text : `${text.slice(0, CHAT_RELAY_MAX_LENGTH - 1).trimEnd()}…`;
}

// Burst limit: `recent` holds the times (ms) of a player's last relayed lines.
export function admitChat(recent, now) {
  const kept = (recent ?? []).filter(at => now - at < CHAT_BURST_WINDOW_MS);
  if (kept.length >= CHAT_BURST_LIMIT) {
    return { admitted: false, recent: kept };
  }
  return { admitted: true, recent: [...kept, now] };
}

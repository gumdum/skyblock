// The hidden title that tells the resource pack which hearts to draw. The pack's ui/ files test
// for these exact fragments (see infrastructure/packaging/generators/hardcore_hearts_ui.py).
// The title is made only of formatting codes (§ and one character), which Minecraft never
// draws, so it shows nothing even for a player who declined the resource pack; with the pack,
// the pack also hides any title carrying TITLE_MARKER.
//
//   §s§b§h§0§n§1§n...§9§e       hearts on; one fragment per heart: §<slot>§<code>
//   §s§b§o                      hearts off; vanilla hearts come back
//
// Slots are digits and codes are letters, so a fragment can only match at its own heart. No
// code may be 'k' (obfuscated text).
import { HeartKind, HeartFill } from '../../domain/hardcore-hearts/heart-row.js';

export const TITLE_MARKER = '§s§b';
export const HEARTS_MARKER = `${TITLE_MARKER}§h`;
export const HEARTS_OFF = `${TITLE_MARKER}§o`;

export const FILL_CODES = Object.freeze({
  [HeartKind.NORMAL]: Object.freeze({ [HeartFill.FULL]: 'n', [HeartFill.HALF]: 'm' }),
  [HeartKind.POISON]: Object.freeze({ [HeartFill.FULL]: 'p', [HeartFill.HALF]: 'q' }),
  [HeartKind.WITHER]: Object.freeze({ [HeartFill.FULL]: 'w', [HeartFill.HALF]: 'x' }),
});
export const EMPTY_CODE = 'e';

export function slotFragment(slot, code) {
  return `§${slot}§${code}`;
}

export function encodeHeartRow(row) {
  if (!row) {
    return HEARTS_OFF;
  }
  const codes = FILL_CODES[row.kind] ?? FILL_CODES[HeartKind.NORMAL];
  return `${HEARTS_MARKER}${row.slots.map((fill, slot) => slotFragment(slot, fill === HeartFill.EMPTY ? EMPTY_CODE : codes[fill])).join('')}`;
}

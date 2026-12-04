// The hidden title that tells the resource pack which hearts to draw. The pack's ui/ files test
// for these exact fragments (see infrastructure/packaging/generators/hardcore_hearts_ui.py); the
// title itself is never shown, because the pack hides any title carrying TITLE_MARKER.
//
//   §s§b§h;h0n;h1n;...;h9e;     hearts on; one fragment per heart: h<slot><code>;
//   §s§b§o                      hearts off; vanilla hearts come back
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
  return `h${slot}${code};`;
}

export function encodeHeartRow(row) {
  if (!row) {
    return HEARTS_OFF;
  }
  const codes = FILL_CODES[row.kind] ?? FILL_CODES[HeartKind.NORMAL];
  return `${HEARTS_MARKER};${row.slots.map((fill, slot) => slotFragment(slot, fill === HeartFill.EMPTY ? EMPTY_CODE : codes[fill])).join('')}`;
}

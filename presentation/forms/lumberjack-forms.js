// The Lumberjack page in the Gumdum Realm Book: how felling a whole tree works.
import { FELLING_LIMITS } from '../../domain/lumberjack/tree-felling.js';

export const LUMBERJACK_BRAND = '§7[Lumberjack]§r';
export const sayLumberjack = text => `${LUMBERJACK_BRAND} ${text}`;

export const LUMBERJACK_PAGE = Object.freeze([
  '§fChop one log of a tree with an axe and the whole tree comes down.§r',
  '',
  '§7- §fCrouch§7 while you chop to take just the one log.',
  '§7- Your axe wears as if you chopped every log by hand. Unbreaking helps as usual.',
  '§7- A worn axe stops one use short of breaking and fells only what it can.',
  '§7- The leaves fall away by themselves, saplings and apples included.',
  `§7- Up to §f${FELLING_LIMITS.maxLogs}§7 logs a chop, of the wood you chopped, with leaves on.`,
  '§7- Log builds without natural leaves are never felled. Crouch to be safe beside one.',
  '§7- On your own and your team\'s islands, in expeditions, and in the Nether; not in the lobby.',
].join('\n'));

export function createLumberjackForms({ ui, forms, module }) {
  const { ActionFormData } = ui;

  async function open(player) {
    const response = await forms.show(player, () => new ActionFormData()
      .title('§l§6Lumberjack')
      .body(LUMBERJACK_PAGE)
      .divider()
      .button('Back'));
    if (response && !response.canceled && response.selection === 0) {
      module.backToBook(player);
    }
  }

  return Object.freeze({ open });
}

// The Island Protection page in the Gumdum Realm Book: who may build on your islands, trusting an
// online player, and removing trust.
import { MAX_TRUSTED } from '../../domain/protection/trust-list.js';

export const PROTECTION_BRAND = '§a[Protection]§r';
export const sayProtection = text => `${PROTECTION_BRAND} ${text}`;

const ICON = Object.freeze({
  trust: 'textures/ui/friend_glyph',
  remove: 'textures/ui/icon_trash',
});

export function createProtectionForms({ ui, forms, system, world, protection, module }) {
  const { ActionFormData, ModalFormData, MessageFormData } = ui;
  const later = fn => system.run(fn);
  const say = sayProtection;

  async function open(player) {
    const list = protection.trustListOf(player.id);
    const buttons = [
      ...(list.trusted.length < MAX_TRUSTED ? [{ label: '§lTrust a Player§r\n§8Let a friend build with you', icon: ICON.trust, run: () => trustSomeone(player) }] : []),
      ...list.trusted.map(entry => ({ label: `§lRemove ${entry.name}§r\n§8Trusted`, icon: ICON.remove, run: () => confirmRemove(player, entry) })),
      { label: 'Back', run: () => module.backToBook(player) },
    ];
    const body = [
      '§fYour islands are protected.',
      '§7Only you and the players you trust can build, break, or use',
      '§7blocks (chests, doors, furnaces…) anywhere around your archipelago.',
      '',
      `§7Trusted  §f${list.trusted.length}§8/§f${MAX_TRUSTED}`,
      ...(list.trusted.length ? list.trusted.map(entry => `§a• §f${entry.name}`) : ['§8Nobody yet.']),
    ].join('\n');
    const response = await forms.show(player, () => {
      const form = new ActionFormData().title('§l§aIsland Protection').body(body).divider();
      for (const button of buttons) {
        if (button.icon) {
          form.button(button.label, button.icon);
        } else {
          form.button(button.label);
        }
      }
      return form;
    });
    if (response && !response.canceled) {
      buttons[response.selection] && later(buttons[response.selection].run);
    }
  }

  async function trustSomeone(player) {
    const trusted = new Set(protection.trustListOf(player.id).trusted.map(entry => entry.playerId));
    const candidates = world.getPlayers().filter(other => other.id !== player.id && !trusted.has(other.id));
    if (!candidates.length) {
      player.sendMessage(say('§7Nobody else online to trust right now. They need to be online when you add them.'));
      later(() => open(player));
      return;
    }
    const response = await forms.show(player, () => new ModalFormData()
      .title('§l§aTrust a Player')
      .label('§7They will be able to build, break, and open containers on all your islands.')
      .dropdown('Player', candidates.map(other => other.name), { defaultValueIndex: 0 })
      .submitButton('Trust'));
    if (response && !response.canceled) {
      const [index] = (response.formValues ?? []).filter(value => typeof value === 'number');
      const chosen = candidates[index ?? 0];
      if (chosen) {
        try {
          protection.trust(player.id, { playerId: chosen.id, name: chosen.name });
          player.sendMessage(say(`§aYou now trust §f${chosen.name}§a with your islands.`));
          if (chosen.isValid) {
            chosen.sendMessage(say(`§f${player.name}§a trusts you with their islands. Build away!`));
          }
        } catch (error) {
          player.sendMessage(say(`§c${error.message}`));
        }
      }
    }
    later(() => open(player));
  }

  async function confirmRemove(player, entry) {
    const response = await forms.show(player, () => new MessageFormData()
      .title('§l§cRemove Trust?')
      .body(`§f${entry.name} will no longer be able to build on your islands.`)
      .button1('§cRemove')
      .button2('Keep'));
    if (response && !response.canceled && response.selection === 0) {
      try {
        protection.untrust(player.id, entry.playerId);
        player.sendMessage(say(`§f${entry.name}§7 is no longer trusted.`));
      } catch (error) {
        player.sendMessage(say(`§c${error.message}`));
      }
    }
    later(() => open(player));
  }

  return Object.freeze({ open });
}

// The Download My Islands page in the Gumdum Realm Book: the code in force, making a new one
// (whose islands, Survival or Hardcore, which night's copy), and withdrawing it.
import { CODES_PER_DAY } from '../../domain/island-export/download-request.js';

export const DOWNLOAD_BRAND = '§a[Downloads]§r';
export const sayDownloads = text => `${DOWNLOAD_BRAND} ${text}`;
const say = sayDownloads;

const ICON = Object.freeze({
  code: 'textures/items/map_filled',
  cancel: 'textures/ui/icon_trash',
});
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MODE_LABEL = Object.freeze({ survival: 'Survival', hardcore: 'Hardcore' });

export function dayLabel(day) {
  const [, month, date] = String(day).split('-').map(Number);
  return `${MONTHS[month - 1] ?? '?'} ${date}`;
}

export function nightLabel(night) {
  const when = night.back === 0 ? 'Newest copy' : night.back === 1 ? 'The night before' : `${night.back} nights before the newest`;
  return `${when} · taken early ${dayLabel(night.day)}`;
}

const whose = (request, playerId) => (request.ownerId === playerId ? 'your islands' : `${request.ownerName}'s islands`);

export function hoursLeft(request, now) {
  return Math.max(1, Math.ceil((request.expiresAt - now) / (60 * 60 * 1000)));
}

export function codeLines(request, playerId, now) {
  return [
    `§7Your code  §l§a${request.code}§r`,
    `§7For  §f${whose(request, playerId)} §7as §f${MODE_LABEL[request.mode] ?? request.mode}`,
    `§7Copy  §f${dayLabel(request.day)}`,
    `§7Good for  §f${hoursLeft(request, now)} more hour${hoursLeft(request, now) === 1 ? '' : 's'}`,
  ];
}

export function createIslandDownloadForms({ ui, forms, system, downloads, module, log }) {
  const { ActionFormData, ModalFormData } = ui;
  const later = fn => system.run(fn);

  async function open(player) {
    let status;
    try {
      status = downloads.status(player);
    } catch (error) {
      log.warn(`Download page failed for ${player.name}: ${error}`);
      player.sendMessage(say('§cThe download page is not available right now.'));
      return;
    }
    const { live, codesLeft, now } = status;
    const buttons = [
      ...(codesLeft > 0
        ? [{ label: live ? '§lNew Code§r\n§8Replaces the code you have' : '§lGet a Download Code§r\n§8Pick the islands, mode, and night', icon: ICON.code, run: () => choose(player) }]
        : []),
      ...(live ? [{ label: '§lWithdraw This Code§r\n§8It stops working at once', icon: ICON.cancel, run: () => withdraw(player) }] : []),
      { label: 'Back', run: () => module.backToBook(player) },
    ];
    const body = [
      ...(live
        ? [...codeLines(live, player.id, now), '', '§7Enter it on §fgumdum.com§7 to get your world as a .mcworld file.']
        : ['§7Take your islands home: a copy of them as a .mcworld world to play on your own.', '',
          '§7Get a code here, then enter it on §fgumdum.com§7 to download the file.']),
      '',
      `§8Copies are made every night and kept for a week. ${codesLeft} of ${CODES_PER_DAY} codes left today.`,
    ].join('\n');
    const response = await forms.show(player, () => {
      const form = new ActionFormData().title('§l§aDownload My Islands').body(body).divider();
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

  async function choose(player) {
    const { choices, modes, nights } = downloads.status(player);
    const response = await forms.show(player, () => {
      const form = new ModalFormData().title('§l§aGet a Download Code');
      if (choices.length > 1) {
        form.dropdown('Whose islands', choices.map(choice => (choice.own ? 'My islands' : `${choice.ownerName}'s islands (co-owner)`)), { defaultValueIndex: 0 });
      }
      form
        .dropdown('Play it as', modes.offered.map(mode => MODE_LABEL[mode] ?? mode), { defaultValueIndex: Math.max(0, modes.offered.indexOf(modes.chosen)) })
        .dropdown('Which copy', nights.map(nightLabel), { defaultValueIndex: 0 })
        .label('§8Hardcore is one life: die in it and that world is over. Your islands here are not changed.')
        .submitButton('Get Code');
      return form;
    });
    if (!response || response.canceled) {
      later(() => open(player));
      return;
    }
    const values = (response.formValues ?? []).filter(value => typeof value === 'number');
    const [ownerIndex, modeIndex, nightIndex] = choices.length > 1 ? values : [0, ...values];
    try {
      const made = downloads.request(player, {
        ownerId: choices[ownerIndex]?.ownerId,
        mode: modes.offered[modeIndex],
        day: nights[nightIndex]?.day,
      });
      player.sendMessage(say(`§aYour download code is §l${made.code}§r§a. Enter it on §fgumdum.com§a within a day.`));
    } catch (error) {
      player.sendMessage(say(`§c${error.message}`));
    }
    later(() => open(player));
  }

  function withdraw(player) {
    try {
      const cancelled = downloads.cancel(player);
      player.sendMessage(say(cancelled ? `Code §f${cancelled.code}§r withdrawn.` : 'You have no code to withdraw.'));
    } catch (error) {
      player.sendMessage(say(`§c${error.message}`));
    }
    later(() => open(player));
  }

  return Object.freeze({ open });
}

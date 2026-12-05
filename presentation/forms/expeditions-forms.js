// The Expeditions page in the Gumdum Realm Book, the menu a gate opens when you stand on its pad,
// the warning before a first entry binds a player to a copy, and the question the exit pad asks.
import { InstanceState } from '../../domain/expeditions/instance-pool.js';

export const EXPEDITIONS_BRAND = '§d[Expeditions]§r';
export const sayExpeditions = text => `${EXPEDITIONS_BRAND} ${text}`;

const ICON = Object.freeze({
  travel: 'textures/items/compass_item',
  back: 'textures/ui/arrow_dark_left_stretch',
  leave: 'textures/blocks/lodestone_top',
  enter: 'textures/items/ender_eye',
  team: 'textures/ui/icon_multiplayer',
  start: 'textures/items/map_filled',
});

const percent = progress => `${Math.round((progress ?? 0) * 100)}%`;

// Whose copy a team's is, as a gate or the Realm Book names it.
export const copyLabel = ({ own, ownerName }, title) => (own ? `Your ${title}` : `${ownerName || 'Your team'}'s ${title}`);

// The warning shown before the entry that binds a player to a copy, unless they turned it off.
export function bindingWarning({ title, label, hardcore }) {
  return [
    `§fYou are going into §e${label}§f. Your first time in binds you to it for good:`,
    '',
    `§f- It is your team's one ${title}. It is never reset: looted chests stay looted, and what you leave stays.`,
    `§f- You will never get a fresh ${title}, even if you leave the team or Start Over.`,
    '§f- If you leave the team or are removed, you cannot go back in unless you are invited back.',
    hardcore ? '§f- In Hardcore, only death sets you free.' : '§f- A Hardcore death is the only thing that sets anyone free.',
    '',
    `§7For better or worse: till death do you part in Hardcore, or till you have looted everything in Survival.`,
  ].join('\n');
}

// controls: { travel(player), returnBack(player), leave(player), start(player, gateId, ownerId),
//             sendVillagersHome(player),
//             enter(player, index, { skipWarning }) }
export function createExpeditionsForms({ ui, forms, system, expeditions, controls, module }) {
  const { ActionFormData, ModalFormData, MessageFormData } = ui;
  const later = fn => system.run(fn);

  async function menu(player, title, body, buttons) {
    const response = await forms.show(player, () => {
      const form = new ActionFormData().title(title).body(body).divider();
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

  function boundLines(bound) {
    if (!bound.length) {
      return ['§7You have not gone into an expedition yet.'];
    }
    return bound.map(entry => {
      const label = copyLabel(entry, entry.expedition.title);
      return entry.mayEnter ? `§a✔ §f${label}` : `§c✖ ${label}§7: you are no longer on that team`;
    });
  }

  // The Realm Book page.
  async function open(player) {
    const status = expeditions.statusOf(player.id, player.location, player.dimension.id);
    const buttons = [];
    if (status.inside) {
      buttons.push({ label: '§lLeave Expedition§r\n§8Back to its gate', icon: ICON.leave, run: () => controls.leave(player) });
    } else if (status.onIsland) {
      if (status.canReturn) {
        buttons.push({ label: '§lReturn§r\n§8To where you left from', icon: ICON.back, run: () => controls.returnBack(player) });
      }
    } else {
      buttons.push({ label: '§lTravel to Expedition Island§r\n§8You can come back here', icon: ICON.travel, run: () => controls.travel(player) });
    }
    buttons.push({ label: 'Back', run: () => module.backToBook(player) });
    const gates = status.gates.map(({ expedition, unlocked, requirement }) => (unlocked
      ? `§a✔ §f${expedition.title}`
      : `§8✖ ${expedition.title}§7: ${requirement}`));
    const body = [
      '§fExpeditions take your team to a structure of its own: a dungeon, a trial chamber, a stronghold, and more.',
      '§7Each team gets one copy of each, kept just as you leave it. The first copy you go into is yours for good; only a Hardcore death sets you free. Hardcore deaths count inside.',
      '',
      '§fYour expeditions:',
      ...boundLines(status.bound),
      '',
      '§fGates:',
      ...gates,
    ].join('\n');
    await menu(player, '§lExpeditions', body, buttons);
  }

  function buildingLine(label, entry) {
    return entry.queued > 0
      ? `§e${label} is waiting to be built (${entry.queued} ahead of it).`
      : `§e${label} is being built: ${percent(entry.progress)}. You will be told when it is ready.`;
  }

  // Before the entry that binds: the warning, unless turned off. Closing it goes nowhere.
  async function warnThenEnter(player, view, index, label) {
    if (view.skipWarning) {
      controls.enter(player, index, { skipWarning: false });
      return;
    }
    const response = await forms.show(player, () => new ModalFormData()
      .title('§lBefore You Go In')
      .label(bindingWarning({ title: view.expedition.title, label, hardcore: view.hardcore }))
      .toggle("Don't show this again", { defaultValue: false })
      .submitButton('Go In'));
    if (!response || response.canceled) {
      return;
    }
    const [skipWarning] = (response.formValues ?? []).filter(value => value !== undefined && value !== null);
    later(() => controls.enter(player, index, { skipWarning: skipWarning === true }));
  }

  // The menu a gate's pad opens.
  async function openGate(player, gateId) {
    const view = expeditions.gateView(player.id, gateId, player.name);
    const title = view.expedition?.title ?? 'A Closed Gate';
    if (!view.expedition) {
      await menu(player, `§l${title}`, `§7${view.requirement}`, [{ label: 'Close', run: () => {} }]);
      return;
    }
    const lines = [`§f${view.expedition.blurb}`, ''];
    const buttons = [];
    if (!view.active) {
      lines.push('§cStart your island first: open the Realm Book and pick Survival or Hardcore.');
    } else if (!view.unlocked) {
      lines.push(`§7This gate is closed for you. ${view.requirement}`);
    } else if (view.bound) {
      const label = copyLabel(view.bound, title);
      if (!view.bound.mayEnter) {
        lines.push(`§cYou are bound to ${label}, but you are no longer on that team. You can go back in if you are invited back.`);
      } else if (view.bound.instance.state === InstanceState.OPEN) {
        lines.push(`§7You are bound to ${label}. It is just as you left it.`);
        buttons.push({ label: `§lEnter ${label}`, icon: ICON.enter, run: () => controls.enter(player, view.bound.instance.index, { skipWarning: false }) });
      } else {
        lines.push(buildingLine(label, view.bound));
      }
    } else {
      lines.push(`§7Each team has one ${title}, kept just as you leave it. The first one you go into is yours for good.`);
      for (const choice of view.choices) {
        const label = copyLabel(choice, title);
        if (!choice.copy) {
          buttons.push({ label: `§lStart ${label}§r\n§8Built just for ${choice.own ? 'you and your team' : 'that team'}`, icon: choice.own ? ICON.start : ICON.team, run: () => controls.start(player, gateId, choice.ownerId) });
        } else if (choice.copy.state === InstanceState.OPEN) {
          buttons.push({ label: `§lEnter ${label}`, icon: choice.own ? ICON.enter : ICON.team, run: () => warnThenEnter(player, view, choice.copy.index, label) });
        } else {
          lines.push(buildingLine(label, choice));
        }
      }
    }
    buttons.push({ label: 'Close', run: () => {} });
    await menu(player, `§l${title}`, lines.join('\n'), buttons);
  }

  // In the Village, `villagers` is the quote for the villagers on the pad (see villager-trips.js).
  async function openExit(player, villagers = null) {
    if (villagers) {
      await openVillageExit(player, villagers);
      return;
    }
    const response = await forms.show(player, () => new MessageFormData()
      .title('§lLeave Expedition')
      .body('§fGo back to Expedition Island? Your expedition stays just as you leave it, and you can come back any time.')
      .button1('Leave')
      .button2('Stay'));
    if (response && !response.canceled && response.selection === 0) {
      later(() => controls.leave(player));
    }
  }

  function missingText(short) {
    const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
    return [
      ...short.items.map(({ item, count }) => plural(count, item.replace('minecraft:', '').replace(/_/g, ' '))),
      ...(short.levels ? [plural(short.levels, 'level')] : []),
    ].join(' and ');
  }

  async function openVillageExit(player, quote) {
    const lines = ['§fGo back to Expedition Island? Your village stays just as you leave it.', ''];
    const buttons = [];
    if (quote.count === 0) {
      lines.push('§7To take villagers home, bring up to two onto the exit pad (two in a boat works). Each costs 64 emeralds, 1 diamond, and 10 levels, and lands at your spawn point.');
    } else if (quote.count > 2) {
      lines.push(`§eThere are ${quote.count} villagers on the exit pad. Two at a time.`);
    } else {
      const who = quote.count === 1 ? 'the villager' : 'both villagers';
      lines.push(`§fTake ${who} on the exit pad to your spawn point for §e${quote.text}§f.`);
      if (quote.short) {
        lines.push(`§cYou need ${missingText(quote.short)} more.`);
      } else {
        buttons.push({ label: `§lSend ${quote.count === 1 ? 'Villager' : 'Villagers'} Home§r\n§8${quote.text}`, icon: ICON.start, run: () => controls.sendVillagersHome(player) });
      }
    }
    buttons.push({ label: 'Leave', icon: ICON.leave, run: () => controls.leave(player) });
    buttons.push({ label: 'Stay', run: () => {} });
    await menu(player, '§lLeave the Village', lines.join('\n'), buttons);
  }

  return Object.freeze({ open, openGate, openExit });
}

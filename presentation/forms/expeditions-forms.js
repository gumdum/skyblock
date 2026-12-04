// The Expeditions page in the Gumdum Realm Book, the menu a gate opens when you stand on its pad,
// and the question the exit pad asks.
import { EMPTY_MS, InstanceState } from '../../domain/expeditions/instance-pool.js';

export const EXPEDITIONS_BRAND = '§d[Expeditions]§r';
export const sayExpeditions = text => `${EXPEDITIONS_BRAND} ${text}`;

const ICON = Object.freeze({
  travel: 'textures/items/compass_item',
  back: 'textures/ui/arrow_dark_left_stretch',
  leave: 'textures/blocks/lodestone_top',
  end: 'textures/ui/icon_trash',
  enter: 'textures/items/ender_eye',
  team: 'textures/ui/icon_multiplayer',
  start: 'textures/items/map_filled',
});
const EMPTY_MINUTES = Math.round(EMPTY_MS / 60000);

const percent = progress => `${Math.round((progress ?? 0) * 100)}%`;

// controls: { travel(player), returnBack(player), leave(player), end(player), start(player, gateId),
//             enter(player, index) }
export function createExpeditionsForms({ ui, forms, system, expeditions, controls, module }) {
  const { ActionFormData, MessageFormData } = ui;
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

  function ownLine(own) {
    if (!own) {
      return '§7You have no expedition going.';
    }
    const title = own.expedition?.title ?? own.instance.expeditionId;
    return own.instance.state === InstanceState.BUILDING
      ? `§eYour ${title} is being built: ${percent(own.progress)}.`
      : `§aYour ${title} is ready. Step on its gate to go in.`;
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
    if (status.own?.instance.state === InstanceState.OPEN && !status.inside) {
      buttons.push({ label: '§lEnd My Expedition§r\n§8Clears it for a fresh one', icon: ICON.end, run: () => controls.end(player) });
    }
    buttons.push({ label: 'Back', run: () => module.backToBook(player) });
    const gates = status.gates.map(({ expedition, unlocked, requirement }) => (unlocked
      ? `§a✔ §f${expedition.title}`
      : `§8✖ ${expedition.title}§7: ${requirement}`));
    const body = [
      '§fExpeditions take your team to a structure of its own: a dungeon, a trial chamber, a stronghold, and more.',
      '§7Travel to Expedition Island, stand on a gate, and start an expedition. Your team can join you there.',
      `§7An expedition is cleared once nobody has been in it for ${EMPTY_MINUTES} minutes. Hardcore deaths count inside.`,
      '',
      ownLine(status.own),
      '',
      '§fGates:',
      ...gates,
    ].join('\n');
    await menu(player, '§lExpeditions', body, buttons);
  }

  // The menu a gate's pad opens.
  async function openGate(player, gateId) {
    const view = expeditions.gateView(player.id, gateId);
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
    } else if (view.own && view.own.instance.expeditionId === gateId) {
      if (view.own.instance.state === InstanceState.OPEN) {
        buttons.push({ label: '§lEnter Your Expedition', icon: ICON.enter, run: () => controls.enter(player, view.own.instance.index) });
      } else {
        lines.push(view.own.queued > 0
          ? `§eYour ${title} is waiting to be built (${view.own.queued} ahead of it).`
          : `§eYour ${title} is being built: ${percent(view.own.progress)}. You will be told when it is ready.`);
      }
    } else if (view.own) {
      lines.push('§7You already have another expedition going. Finish it first, or end it from the Realm Book.');
    } else {
      buttons.push({ label: `§lStart a New ${title}§r\n§8Built just for your team`, icon: ICON.start, run: () => controls.start(player, gateId) });
    }
    if (view.active && view.unlocked) {
      for (const instance of view.joinable) {
        buttons.push({ label: `§lJoin ${instance.ownerName || 'your team'}'s ${title}`, icon: ICON.team, run: () => controls.enter(player, instance.index) });
      }
    }
    buttons.push({ label: 'Close', run: () => {} });
    await menu(player, `§l${title}`, lines.join('\n'), buttons);
  }

  async function openExit(player) {
    const response = await forms.show(player, () => new MessageFormData()
      .title('§lLeave Expedition')
      .body('§fGo back to Expedition Island? You can come back while your expedition is still open.')
      .button1('Leave')
      .button2('Stay'));
    if (response && !response.canceled && response.selection === 0) {
      later(() => controls.leave(player));
    }
  }

  return Object.freeze({ open, openGate, openExit });
}

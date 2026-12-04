// The Ore Generator page in the Gumdum Realm Book: your tier and its odds, the next upgrade's
// cost against what you carry, and every tier at a glance.
import { GENERATOR_TIERS, ODDS_SCALE, BASE } from '../../domain/generators/generator-tiers.js';
import { itemLabel } from './challenges-forms.js';

export const GENERATORS_BRAND = '§7[Generator]§r';
export const sayGenerators = text => `${GENERATORS_BRAND} ${text}`;

const ICON = Object.freeze({ upgrade: 'textures/items/diamond_pickaxe', tiers: 'textures/blocks/diamond_ore' });

// 5 -> '0.5%', 120 -> '12%'
export function percent(weight) {
  const value = (weight * 100) / ODDS_SCALE;
  return `${Number.isInteger(value) ? value : value.toFixed(1)}%`;
}

export function oddsLines(tier) {
  return Object.entries(tier.odds).map(([block, weight]) => `${block === BASE ? 'Cobblestone or stone' : itemLabel(block)} §f${percent(weight)}`);
}

export function createGeneratorsForms({ ui, forms, system, world, generators, module }) {
  const { ActionFormData, MessageFormData } = ui;
  const later = fn => system.run(fn);
  const say = sayGenerators;

  async function showButtons(player, title, body, buttons) {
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

  async function open(player) {
    const view = generators.overview(player.id);
    const { tier, progress } = view;
    const body = [
      `§7Your generator  §fTier ${tier.tier} §6${tier.name}§8 of ${view.maxTier}`,
      ...oddsLines(tier).map(line => `§8• §7${line}`),
      '',
      ...(progress
        ? [`§7Next: §fTier ${progress.next.tier} §6${progress.next.name}§7 costs`,
          ...progress.lines.map(line => `${line.have >= line.need ? '§a' : '§c'}• ${itemLabel(line.item)} ${line.have}/${line.need}`)]
        : ['§aTop tier reached. Happy mining!']),
      ...(view.hasIsland ? [] : ['', '§cStart your island first: pick Survival or Hardcore.']),
      '',
      '§8Mine cobblestone or stone from a lava-and-water generator on your',
      '§8islands; sometimes the next block is an ore.',
    ].join('\n');
    const buttons = [
      ...(progress
        ? [{
          label: progress.ready ? `§lUpgrade to ${progress.next.name}§r\n§aYou have everything` : `§lUpgrade to ${progress.next.name}§r\n§8Not enough yet`,
          icon: ICON.upgrade,
          run: () => confirmUpgrade(player),
        }]
        : []),
      { label: '§lAll Tiers§r\n§8Odds and costs', icon: ICON.tiers, run: () => allTiers(player) },
      { label: 'Back', run: () => module.backToBook(player) },
    ];
    await showButtons(player, '§l§6Ore Generator', body, buttons);
  }

  async function confirmUpgrade(player) {
    const { progress } = generators.overview(player.id);
    if (!progress) {
      later(() => open(player));
      return;
    }
    const cost = progress.lines.map(line => `${itemLabel(line.item)} ×${line.need}`).join(', ');
    const response = await forms.show(player, () => new MessageFormData()
      .title(`§l§6Upgrade to ${progress.next.name}?`)
      .body(`§fThis takes §e${cost}§f from your inventory.`)
      .button1('§aUpgrade')
      .button2('Not yet'));
    if (response && !response.canceled && response.selection === 0) {
      try {
        const reached = generators.upgrade(player.id);
        player.sendMessage(say(`§aYour generator is now §fTier ${reached.tier} §6${reached.name}§a!`));
        if (reached.tier === GENERATOR_TIERS.length) {
          world.sendMessage(say(`§f${player.name} §7reached the top generator tier, §6${reached.name}§7!`));
        }
      } catch (error) {
        player.sendMessage(say(`§c${error.message}`));
      }
    }
    later(() => open(player));
  }

  async function allTiers(player) {
    const body = GENERATOR_TIERS.map(tier => [
      `§lTier ${tier.tier} §6${tier.name}§r`,
      `§8${oddsLines(tier).join('§8, ').replace(/§f/g, '§7')}`,
      tier.cost.length ? `§7Costs: ${tier.cost.map(line => `${itemLabel(line.item)} ×${line.count}`).join(', ')}` : '§7Free: every generator starts here',
    ].join('\n')).join('\n\n');
    await showButtons(player, '§l§6Generator Tiers', body, [{ label: 'Back', run: () => open(player) }]);
  }

  return Object.freeze({ open });
}

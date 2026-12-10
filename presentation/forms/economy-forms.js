// The Trading Hall page in the Gumdum Realm Book: coins and the Shop Till, travel to the hall and
// back, the Exchange counter, buying a plot, your plot's shops, sending coins, and the forms a
// shop chest opens: Set Up Shop for its owner, Buy for everyone else.
import { MAX_BUNDLES } from '../../domain/economy/exchange-catalog.js';
import { MAX_BUNDLE, MAX_COIN_PRICE, MAX_ITEM_PRICE } from '../../domain/economy/chest-shop.js';
import { SHOPS_PER_PLOT } from '../../domain/economy/plots.js';
import { isAtExchange, isInHall } from '../../domain/economy/trading-hall.js';
import { SEND_MAX } from '../../domain/economy/wallet.js';
import { itemLabel } from './challenges-forms.js';
import { itemIcon } from './item-icons.js';
import { coinsText, goodsText, priceText, sayEconomy } from './economy-text.js';

const ICON = Object.freeze({
  coins: 'textures/items/emerald',
  travel: 'textures/items/compass_item',
  exchange: 'textures/items/emerald',
  plot: 'textures/items/sign',
  till: 'textures/items/paper',
  send: 'textures/ui/friend_glyph',
  help: 'textures/items/book_normal',
  buy: 'textures/items/gold_ingot',
});

// controls: travel(player), returnBack(player), chestKinds(at), plainKinds(playerId),
// plainCount(playerId, item), signNear(at), refreshSign(shop), clearSign(shop), online(playerId)
export function createEconomyForms({ ui, forms, system, world, economy, module, controls }) {
  const { ActionFormData, ModalFormData, MessageFormData } = ui;
  const later = fn => system.run(fn);
  const say = sayEconomy;
  const where = player => ({ playerId: player.id, position: player.location, dimensionId: player.dimension.id });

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

  async function confirm(player, title, body, yes) {
    const response = await forms.show(player, () => new MessageFormData().title(title).body(body).button1(yes).button2('Not now'));
    return Boolean(response && !response.canceled && response.selection === 0);
  }

  function attempt(player, action) {
    try {
      return action() ?? true;
    } catch (error) {
      player.sendMessage(say(`§c${error.message}`));
      return null;
    }
  }

  const tillLines = till => Object.entries(till).map(([item, count]) => `§8• §f${itemLabel(item)} §7×${count}`);

  // ---- The Trading Hall page -----------------------------------------------------------------
  async function open(player) {
    const { account, plot, hasReturn, plotPrice } = economy.overview(player.id);
    const here = where(player);
    const inHall = isInHall(here.position, here.dimensionId);
    const standing = economy.plotHere(here);
    const tillKinds = Object.keys(account.till).length;
    const body = [
      `§7Coins  §e${account.coins}`,
      tillKinds ? `§7Shop Till  §f${tillKinds} kind${tillKinds === 1 ? '' : 's'} of item waiting` : '§7Shop Till  §8empty',
      plot ? `§7Your plot  §fPlot ${plot.index + 1}§7, ${plot.shops.length}/${SHOPS_PER_PLOT} shops` : `§7Your plot  §8none yet (§e${plotPrice} coins§8)`,
      '',
      inHall ? '§8Stand on the emerald pad to trade at the Exchange.' : '§8The Trading Hall is south of the lobby, over the bridge.',
    ].join('\n');
    const buttons = [];
    if (inHall) {
      if (hasReturn) {
        buttons.push({ label: '§lReturn§r\n§8Back to where you came from', icon: ICON.travel, run: () => controls.returnBack(player) });
      }
    } else {
      buttons.push({ label: '§lTravel to the Trading Hall§r\n§8You can come back here', icon: ICON.travel, run: () => controls.travel(player) });
    }
    if (isAtExchange(here.position, here.dimensionId)) {
      buttons.push({ label: '§lExchange§r\n§8Sell produce, buy seeds and more', icon: ICON.exchange, run: () => exchange(player) });
    }
    if (standing && !standing.plot.ownerId && !plot) {
      buttons.push({ label: `§lBuy Plot ${standing.index + 1}§r\n§8${coinsText(standing.price)}`, icon: ICON.plot, run: () => buyPlot(player) });
    }
    if (plot) {
      buttons.push({ label: `§lMy Plot§r\n§8Plot ${plot.index + 1}: your shops`, icon: ICON.plot, run: () => myPlot(player) });
    }
    if (tillKinds) {
      buttons.push({ label: '§lCollect Shop Till§r\n§8What your shops were paid', icon: ICON.till, run: () => collect(player) });
    }
    buttons.push({ label: '§lSend Coins§r\n§8To a player online now', icon: ICON.send, run: () => sendCoins(player) });
    buttons.push({ label: '§lHow It Works§r', icon: ICON.help, run: () => howItWorks(player) });
    buttons.push({ label: 'Back', run: () => module.backToBook(player) });
    await menu(player, '§l§6Trading Hall', body, buttons);
  }

  // ---- The Exchange --------------------------------------------------------------------------
  async function exchange(player) {
    const here = where(player);
    if (!isAtExchange(here.position, here.dimensionId)) {
      player.sendMessage(say('§7The Exchange is the counter on the Trading Hall\'s plaza. Stand on its emerald pad.'));
      later(() => open(player));
      return;
    }
    const { coins } = economy.exchangeOffers(player.id);
    await menu(player, '§l§6Exchange', `§7Coins  §e${coins}\n\n§8Fixed prices. The Exchange never sells ores, ingots, or gems.`, [
      { label: '§lSell§r\n§8Produce for coins', icon: ICON.coins, run: () => sellPage(player) },
      { label: '§lBuy§r\n§8Seeds, saplings, flowers, and more', icon: ICON.buy, run: () => buyPage(player) },
      { label: 'Back', run: () => open(player) },
    ]);
  }

  async function chooseLots(player, title, describe, max) {
    const choices = Array.from({ length: Math.min(max, MAX_BUNDLES) }, (_, index) => index + 1);
    const response = await forms.show(player, () => new ModalFormData()
      .title(title)
      .dropdown('How many', choices.map(describe), { defaultValueIndex: 0 })
      .submitButton('OK'));
    if (!response || response.canceled) {
      return 0;
    }
    const [index] = (response.formValues ?? []).filter(value => typeof value === 'number');
    return choices[index ?? 0] ?? 0;
  }

  async function sellPage(player) {
    const { sell } = economy.exchangeOffers(player.id);
    const ready = sell.filter(entry => entry.bundles > 0);
    const body = ready.length
      ? '§7Pick what to sell. Only plain items count: nothing named or enchanted.'
      : `§7You carry nothing the Exchange buys yet. It buys: ${sell.slice(0, 8).map(entry => itemLabel(entry.line.item)).join(', ')}, and more.`;
    const buttons = ready.map(({ line, have, bundles }) => ({
      label: `§l${line.bundle} ${itemLabel(line.item)} = ${coinsText(line.coins)}§r\n§8You carry ${have}`,
      icon: itemIcon(line.item),
      run: async () => {
        const lots = await chooseLots(player, `§lSell ${itemLabel(line.item)}`, n => `${n * line.bundle} for ${coinsText(n * line.coins)}`, bundles);
        if (lots) {
          const done = attempt(player, () => economy.sellAtExchange({ playerId: player.id, name: player.name, item: line.item, bundles: lots }));
          if (done) {
            player.sendMessage(say(`§aSold ${done.take.count} ${itemLabel(line.item)} for §e${coinsText(done.coins)}§a. You have §e${done.account.coins}§a.`));
          }
        }
        later(() => sellPage(player));
      },
    }));
    await menu(player, '§l§6Sell to the Exchange', body, [...buttons, { label: 'Back', run: () => exchange(player) }]);
  }

  async function buyPage(player) {
    const { buy, coins } = economy.exchangeOffers(player.id);
    const buttons = buy.map(({ line, affordable }) => ({
      label: `§l${line.bundle} ${itemLabel(line.item)} for ${coinsText(line.coins)}§r\n${affordable ? '§8Tap to buy' : '§cNot enough coins'}`,
      icon: itemIcon(line.item),
      run: async () => {
        if (!affordable) {
          player.sendMessage(say(`§cThat costs ${coinsText(line.coins)}; you have ${coins}.`));
          later(() => buyPage(player));
          return;
        }
        const lots = await chooseLots(player, `§lBuy ${itemLabel(line.item)}`, n => `${n * line.bundle} for ${coinsText(n * line.coins)}`, affordable);
        if (lots) {
          const done = attempt(player, () => economy.buyAtExchange({ playerId: player.id, name: player.name, item: line.item, bundles: lots }));
          if (done) {
            player.sendMessage(say(`§aBought ${done.give.count} ${itemLabel(line.item)} for §e${coinsText(done.coins)}§a. You have §e${done.account.coins}§a.`));
          }
        }
        later(() => buyPage(player));
      },
    }));
    await menu(player, '§l§6Buy from the Exchange', `§7Coins  §e${coins}`, [...buttons, { label: 'Back', run: () => exchange(player) }]);
  }

  // ---- Plots ---------------------------------------------------------------------------------
  async function buyPlot(player) {
    const standing = economy.plotHere(where(player));
    if (!standing) {
      player.sendMessage(say('§7Stand on a free plot to buy it.'));
      return;
    }
    const yes = await confirm(player, `§l§6Buy Plot ${standing.index + 1}?`,
      `§fThis takes §e${coinsText(standing.price)}§f from your wallet. The plot is yours for good, as long as you play at least once every 30 days.\n\n§7Build up to 20 blocks high. Only you can build or open things on it.`,
      '§aBuy');
    if (yes) {
      const done = attempt(player, () => economy.buyPlot({ ...where(player), name: player.name }));
      if (done) {
        player.sendMessage(say(`§aPlot ${done.plot.index + 1} is yours! §7Put a chest on it, an item frame and a sign on the chest, then crouch and tap the chest with an empty hand to set up a shop.`));
      }
    }
    later(() => open(player));
  }

  async function myPlot(player) {
    const { plot } = economy.overview(player.id);
    if (!plot) {
      later(() => open(player));
      return;
    }
    const lines = plot.shops.length
      ? plot.shops.map(shop => `§8• §f${goodsText(shop)} §7for §e${priceText(shop.price)}`)
      : ['§8No shops yet.'];
    const body = [
      `§fPlot ${plot.index + 1}  §7${plot.shops.length}/${SHOPS_PER_PLOT} shops`,
      ...lines,
      '',
      '§7To set up a shop: put a chest on your plot with what you sell inside, hang an item frame and a sign on it, then crouch and tap the chest with an empty hand.',
      '§7Other chests on your plot are your own storage: nobody else can open them.',
    ].join('\n');
    await menu(player, '§l§6My Plot', body, [{ label: 'Back', run: () => open(player) }]);
  }

  // ---- Shop chests ---------------------------------------------------------------------------
  async function setUpShop(player, at) {
    const dimensionId = player.dimension.id;
    const kinds = controls.chestKinds(at);
    const existing = economy.shopAt(at, dimensionId)?.shop ?? null;
    if (!kinds.length && !existing) {
      player.sendMessage(say('§7Put what you want to sell in the chest first, then crouch and tap it again.'));
      return;
    }
    const sells = existing && !kinds.includes(existing.item) ? [existing.item, ...kinds] : kinds;
    const payKinds = controls.plainKinds(player.id);
    if (existing?.price.item && !payKinds.includes(existing.price.item)) {
      payKinds.unshift(existing.price.item);
    }
    const paidIn = ['Coins', ...payKinds.map(itemLabel)];
    const priceIndex = existing?.price.item ? payKinds.indexOf(existing.price.item) + 1 : 0;
    const response = await forms.show(player, () => {
      const form = new ModalFormData()
        .title(existing ? '§l§6Change Shop' : '§l§6Set Up Shop')
        .label('§7Choose what this chest sells and its price. To be paid in an item, carry one of it now.')
        .dropdown('Sells', sells.map(itemLabel), { defaultValueIndex: Math.max(0, sells.indexOf(existing?.item)) })
        .textField(`How many per sale (1 to ${MAX_BUNDLE})`, '1', { defaultValue: String(existing?.bundle ?? 1) })
        .dropdown('Paid in', paidIn, { defaultValueIndex: Math.max(0, priceIndex) })
        .textField('Price: how many coins or items', '10', { defaultValue: String(existing ? (existing.price.coins ?? existing.price.count) : '') });
      if (existing) {
        form.toggle('Close this shop', { defaultValue: false });
      }
      return form.submitButton('Save');
    });
    if (!response || response.canceled) {
      return;
    }
    const values = response.formValues ?? [];
    const numbers = values.filter(value => typeof value === 'number');
    const texts = values.filter(value => typeof value === 'string');
    const close = values.find(value => typeof value === 'boolean') === true;
    if (close) {
      const removed = attempt(player, () => economy.removeShop({ playerId: player.id, at, dimensionId }));
      if (removed) {
        controls.clearSign(removed);
        player.sendMessage(say('§7This chest is no longer a shop. It is your own storage again.'));
      }
      return;
    }
    const item = sells[numbers[0] ?? 0];
    const payIndex = numbers[1] ?? 0;
    const amount = Number.parseInt(String(texts[1] ?? '').trim(), 10);
    const price = payIndex === 0 ? { coins: amount } : { item: payKinds[payIndex - 1], count: amount };
    const shop = attempt(player, () => economy.setUpShop({
      playerId: player.id, at, dimensionId, item, bundle: Number.parseInt(String(texts[0] ?? '').trim(), 10), price, signAt: controls.signNear(at),
    }));
    if (shop) {
      controls.refreshSign(shop);
      player.sendMessage(say(`§aShop open: §f${goodsText(shop)}§a for §e${priceText(shop.price)}§a.${shop.signAt ? '' : ' §7Hang a sign on the chest to show the price.'}`));
    }
  }

  async function buyFromShop(player, at) {
    const dimensionId = player.dimension.id;
    const view = economy.shopView({ at, dimensionId });
    if (!view) {
      player.sendMessage(say('§7This shop is closed.'));
      return;
    }
    const { shop, plot, bundles } = view;
    const { account } = economy.overview(player.id);
    const youHave = shop.price.item
      ? `§7You carry §f${controls.plainCount(player.id, shop.price.item)} ${itemLabel(shop.price.item)}`
      : `§7You have §e${coinsText(account.coins)}`;
    const body = [
      `§f${plot.ownerName || 'Someone'}'s shop`,
      '',
      `§7Sells  §f${goodsText(shop)}`,
      `§7Price  §e${priceText(shop.price)}`,
      bundles > 0 ? `§7Left   §f${bundles}` : '§cSold out',
      '',
      youHave,
    ].join('\n');
    if (!bundles) {
      await menu(player, '§l§6Shop', body, [{ label: 'OK', run: () => {} }]);
      return;
    }
    const yes = await confirm(player, `§l§6Buy ${goodsText(shop)}?`, body, '§aBuy');
    if (!yes) {
      return;
    }
    const sale = attempt(player, () => economy.buyFromShop({
      buyerId: player.id, buyerName: player.name, at, dimensionId, ownerOnline: Boolean(controls.online(plot.ownerId)),
    }));
    if (!sale || sale === true) {
      return;
    }
    player.sendMessage(say(`§aBought ${sale.moved} ${itemLabel(sale.shop.item)} for §e${priceText(sale.paid)}§a.`));
    controls.online(plot.ownerId)?.sendMessage(say(`§f${player.name}§a bought ${sale.moved} ${itemLabel(sale.shop.item)} for §e${priceText(sale.paid)}§a.${sale.paid.item ? ' §7It is in your Shop Till.' : ''}`));
    controls.refreshSign(sale.shop);
    if (sale.stockLeft >= sale.shop.bundle) {
      later(() => buyFromShop(player, at));
    }
  }

  // ---- Till, coins, help ---------------------------------------------------------------------
  async function collect(player) {
    const items = attempt(player, () => economy.collect(player.id, player.name));
    if (items && items !== true) {
      player.sendMessage(say(`§aCollected: §f${items.map(({ item, count }) => `${count} ${itemLabel(item)}`).join(', ')}§a. §7Anything that did not fit is at your feet.`));
    }
    later(() => open(player));
  }

  async function sendCoins(player) {
    const candidates = world.getPlayers().filter(other => other.id !== player.id && other.isValid !== false);
    if (!candidates.length) {
      player.sendMessage(say('§7Nobody else is online right now. They need to be online to get coins.'));
      later(() => open(player));
      return;
    }
    const response = await forms.show(player, () => new ModalFormData()
      .title('§l§6Send Coins')
      .label(`§7You have §e${economy.overview(player.id).account.coins}§7 coins.`)
      .dropdown('To', candidates.map(other => other.name), { defaultValueIndex: 0 })
      .textField(`How many (1 to ${SEND_MAX})`, '10')
      .submitButton('Next'));
    if (!response || response.canceled) {
      later(() => open(player));
      return;
    }
    const values = response.formValues ?? [];
    const [index] = values.filter(value => typeof value === 'number');
    const [text] = values.filter(value => typeof value === 'string');
    const to = candidates[index ?? 0];
    const amount = Number.parseInt(String(text ?? '').trim(), 10);
    if (!to?.isValid) {
      later(() => open(player));
      return;
    }
    if (await confirm(player, '§l§6Send Coins?', `§fSend §e${Number.isFinite(amount) ? coinsText(amount) : '?'}§f to §f${to.name}§f? This cannot be undone.`, '§aSend')) {
      const done = attempt(player, () => economy.sendCoins({ fromId: player.id, fromName: player.name, toId: to.id, toName: to.name, amount }));
      if (done && done !== true) {
        player.sendMessage(say(`§aSent §e${coinsText(amount)}§a to §f${to.name}§a. You have §e${done.from.coins}§a.`));
        to.sendMessage(say(`§f${player.name}§a sent you §e${coinsText(amount)}§a.`));
      }
    }
    later(() => open(player));
  }

  async function howItWorks(player) {
    const body = [
      '§l§6Coins§r',
      '§7Sell produce at the Exchange counter on the hall\'s plaza. Coins are yours for life: Start Over and Hardcore deaths keep them.',
      '',
      '§l§6Plots§r',
      `§7Buy one plot with coins and build your shop on it, up to 20 blocks high. If you do not play for 30 days, it is cleared and sold again; plain items in its chests wait in your Shop Till.`,
      '',
      '§l§6Shops§r',
      `§7Put a chest on your plot with what you sell inside. Hang an item frame on it to show the goods and a sign for the price. Crouch and tap the chest with an empty hand to choose the price: coins, or an item such as wheat (carry one to pick it). Up to ${SHOPS_PER_PLOT} shops a plot.`,
      '',
      '§l§6Buying§r',
      '§7Tap someone\'s shop chest. Coins go to the owner; items you pay go to their Shop Till, even while they are away. Payment items must be plain: nothing named or enchanted.',
      '',
      `§8Prices: up to ${MAX_COIN_PRICE} coins or ${MAX_ITEM_PRICE} items a sale.`,
    ].join('\n');
    await menu(player, '§l§6How It Works', body, [{ label: 'Back', run: () => open(player) }]);
  }

  return Object.freeze({ open, exchange, setUpShop, buyFromShop });
}

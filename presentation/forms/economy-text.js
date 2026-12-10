// Words for the economy: prices, shop lines on screen, and price signs.
import { itemLabel } from './challenges-forms.js';

export const ECONOMY_BRAND = '§6[Trading Hall]§r';
export const sayEconomy = text => `${ECONOMY_BRAND} ${text}`;

export const coinsText = coins => `${coins} coin${coins === 1 ? '' : 's'}`;

// { coins: 200 } -> '200 coins'; { item, count: 64 } -> '64 Wheat'
export function priceText(price) {
  return price?.item ? `${price.count} ${itemLabel(price.item)}` : coinsText(price?.coins ?? 0);
}

// What a shop sells, per sale: '1 Diamond Pickaxe', '8 Cooked Beef'
export const goodsText = shop => `${shop.bundle} ${itemLabel(shop.item)}`;

// The line on screen while looking at a shop: 'Diamond Pickaxe ×1 → 64 Wheat · 3 left'
export function lookLine(shop, bundles) {
  const left = bundles > 0 ? `§7· ${bundles} left` : '§c· SOLD OUT';
  return `§f${itemLabel(shop.item)} ×${shop.bundle} §7→ §e${priceText(shop.price)} ${left}`;
}

// The shop's price sign: four short lines.
export function signText(shop, bundles) {
  return [
    `§l${goodsText(shop)}`,
    `§rfor ${priceText(shop.price)}`,
    bundles > 0 ? `${bundles} left` : '§4SOLD OUT',
    '§8tap the chest',
  ].join('\n');
}

// Chest shops on Trading Hall plots. The owner chooses what a chest sells (one kind of item, in
// bundles) and its price: coins, or a number of one item (barter, such as 64 wheat). A buyer's
// coins go straight to the owner's wallet; items they pay go to the owner's Shop Till. Stock stays
// real in the chest, so enchanted and named goods keep everything when they move to the buyer;
// payment items must be plain, which is what lets the Till keep them as counts (Gumdum,
// 2026-12-10).
import { DomainError } from '../shared/errors/domain-error.js';
import { plotBounds } from './trading-hall.js';
import { isItemId } from './wallet.js';

export const SHOPS_PER_PLOT = 8;
export const MAX_BUNDLE = 9 * 64;
export const MAX_COIN_PRICE = 1_000_000;
export const MAX_ITEM_PRICE = 9 * 64;

const isWhole = (value, max) => Number.isInteger(value) && value >= 1 && value <= max;
const point = at => (at && ['x', 'y', 'z'].every(axis => Number.isFinite(at[axis]))
  ? Object.freeze({ x: Math.floor(at.x), y: Math.floor(at.y), z: Math.floor(at.z) })
  : null);
const samePoint = (a, b) => Boolean(a && b) && a.x === b.x && a.y === b.y && a.z === b.z;

function normalizePrice(source) {
  if (!source || typeof source !== 'object') {
    return null;
  }
  if (isWhole(source.coins, MAX_COIN_PRICE)) {
    return Object.freeze({ coins: source.coins });
  }
  if (isItemId(source.item) && isWhole(source.count, MAX_ITEM_PRICE)) {
    return Object.freeze({ item: source.item, count: source.count });
  }
  return null;
}

export function normalizeShop(source) {
  if (!source || typeof source !== 'object') {
    return null;
  }
  const at = point(source.at);
  const price = normalizePrice(source.price);
  if (!at || !price || !isItemId(source.item) || !isWhole(source.bundle, MAX_BUNDLE)) {
    return null;
  }
  return Object.freeze({ at, item: source.item, bundle: source.bundle, price, signAt: point(source.signAt) });
}

export const isBarter = shop => Boolean(shop?.price?.item);

function insidePlot(index, at) {
  const bounds = plotBounds(index);
  return Boolean(bounds) && ['x', 'y', 'z'].every(axis => at[axis] >= bounds.min[axis] && at[axis] <= bounds.max[axis]);
}

// Returns the plot's new list of shops. Setting up a chest that is already a shop replaces it.
export function setUpShop(plot, { actorId, at, item, bundle, price, signAt = null }) {
  if (!plot || plot.state !== 'owned' || plot.ownerId !== actorId) {
    throw new DomainError('not_yours', 'Only the plot\'s owner can set up a shop here.');
  }
  const spot = point(at);
  if (!spot || !insidePlot(plot.index, spot)) {
    throw new DomainError('outside', 'A shop chest must stand on your plot.');
  }
  if (!isItemId(item)) {
    throw new DomainError('no_item', 'Put what you want to sell in the chest first.');
  }
  if (!isWhole(bundle, MAX_BUNDLE)) {
    throw new DomainError('bad_bundle', `Sell between 1 and ${MAX_BUNDLE} at a time.`);
  }
  const cleanPrice = normalizePrice(price);
  if (!cleanPrice) {
    throw new DomainError('bad_price', price?.item !== undefined
      ? `Ask for between 1 and ${MAX_ITEM_PRICE} of one item.`
      : `Ask for between 1 and ${MAX_COIN_PRICE} coins.`);
  }
  const others = plot.shops.filter(shop => !samePoint(shop.at, spot));
  if (others.length >= SHOPS_PER_PLOT) {
    throw new DomainError('too_many', `A plot holds ${SHOPS_PER_PLOT} shop chests. Remove one first.`);
  }
  const shop = normalizeShop({ at: spot, item, bundle, price: cleanPrice, signAt });
  return Object.freeze([...others, shop]);
}

export function removeShop(plot, { actorId, at }) {
  if (!plot || plot.ownerId !== actorId) {
    throw new DomainError('not_yours', 'Only the plot\'s owner can close a shop.');
  }
  const spot = point(at);
  return Object.freeze(plot.shops.filter(shop => !samePoint(shop.at, spot)));
}

// The shop a chest block belongs to: the shop at that block, or, for the other half of a double
// chest, the shop beside it.
export function findShop(plot, at) {
  const spot = point(at);
  if (!plot || !spot) {
    return null;
  }
  const exact = plot.shops.find(shop => samePoint(shop.at, spot));
  if (exact) {
    return exact;
  }
  return plot.shops.find(shop => shop.at.y === spot.y && Math.abs(shop.at.x - spot.x) + Math.abs(shop.at.z - spot.z) === 1) ?? null;
}

// The shop whose price sign stands at a block.
export const shopWithSign = (plot, at) => plot?.shops.find(shop => samePoint(shop.signAt, point(at))) ?? null;

// One purchase of one bundle. stock: how many of the shop's item the chest holds now. buyer:
// { id, coins, count } where count is how many plain price items they carry.
// Returns { pay: { coins } | { item, count }, move: { item, count }, credit: same as pay }.
export function purchase({ plot, shop, buyer, stock }) {
  if (!plot || plot.state !== 'owned' || !shop) {
    throw new DomainError('closed', 'This shop is closed.');
  }
  if (plot.ownerId === buyer.id) {
    throw new DomainError('own_shop', 'This is your own shop. Crouch and tap it with an empty hand to change it.');
  }
  if (stock < shop.bundle) {
    throw new DomainError('sold_out', 'This shop is sold out.');
  }
  if (isBarter(shop)) {
    if (buyer.count < shop.price.count) {
      throw new DomainError('not_enough', `You need ${shop.price.count} and carry ${buyer.count} (plain ones only: no names or enchantments).`);
    }
  } else if (buyer.coins < shop.price.coins) {
    throw new DomainError('not_enough', `You need ${shop.price.coins} coins and have ${buyer.coins}.`);
  }
  const pay = Object.freeze({ ...shop.price });
  return Object.freeze({ pay, move: Object.freeze({ item: shop.item, count: shop.bundle }), credit: pay });
}

// How many whole bundles a chest's stock makes.
export const bundlesLeft = (shop, stock) => Math.floor(Math.max(0, stock) / shop.bundle);

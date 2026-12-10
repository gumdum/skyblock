// Plots in the Trading Hall. A player buys one plot, once, with coins, and keeps it for life
// (Hardcore deaths and Start Over included). A plot whose owner has not played for 30 days is
// cleared and goes back on sale; the plain items in its chests go to the owner's Shop Till first
// (Gumdum, 2026-12-10).
import { DomainError } from '../shared/errors/domain-error.js';
import { isValidPlotIndex } from './trading-hall.js';
import { debit } from './wallet.js';
import { SHOPS_PER_PLOT, normalizeShop } from './chest-shop.js';

export { SHOPS_PER_PLOT };

export const PLOT_PRICE = 1000;
export const PLOTS_PER_PLAYER = 1;
export const IDLE_RECLAIM_MS = 30 * 24 * 60 * 60 * 1000;

export const PlotState = Object.freeze({ OWNED: 'owned', CLEARING: 'clearing' });

export function normalizePlot(source) {
  if (!source || typeof source !== 'object' || !isValidPlotIndex(source.index)) {
    return null;
  }
  const ownerId = String(source.ownerId ?? '').trim();
  const state = ownerId && source.state === PlotState.CLEARING ? PlotState.CLEARING : (ownerId ? PlotState.OWNED : null);
  return Object.freeze({
    index: source.index,
    ownerId,
    ownerName: ownerId ? String(source.ownerName ?? '').slice(0, 32) : '',
    boughtAt: ownerId && Number.isFinite(source.boughtAt) ? source.boughtAt : 0,
    state,
    // While clearing: whether the owner's chests have been counted into their till yet.
    drained: state === PlotState.CLEARING && source.drained === true,
    shops: Object.freeze(state === PlotState.OWNED
      ? (Array.isArray(source.shops) ? source.shops : []).map(normalizeShop).filter(Boolean).slice(0, SHOPS_PER_PLOT)
      : []),
  });
}

export const freePlot = index => normalizePlot({ index });
export const isOwned = plot => plot?.state === PlotState.OWNED;
export const isFree = plot => !plot || !plot.ownerId;

// The plot a player owns (or is having cleared), from every plot record.
export const plotOf = (plots, playerId) => plots.find(plot => plot?.ownerId === playerId && plot.state === PlotState.OWNED) ?? null;

// plots: every plot record; plot: the one being bought (or null when nobody ever owned it).
// Returns { plot, account }.
export function buyPlot({ plots, index, plot, account, buyer, now, price = PLOT_PRICE }) {
  if (!isValidPlotIndex(index)) {
    throw new DomainError('no_plot', 'Stand on a plot to buy it.');
  }
  if (plot?.state === PlotState.CLEARING) {
    throw new DomainError('clearing', 'That plot is being cleared. It goes on sale again soon.');
  }
  if (plot?.ownerId === buyer.id) {
    throw new DomainError('yours', 'This plot is already yours.');
  }
  if (!isFree(plot)) {
    throw new DomainError('taken', `This plot belongs to ${plot.ownerName || 'someone else'}.`);
  }
  if (plots.filter(other => other?.ownerId === buyer.id).length >= PLOTS_PER_PLAYER) {
    throw new DomainError('has_plot', 'You already have a plot. Everyone gets one.');
  }
  if (account.coins < price) {
    throw new DomainError('not_enough', `A plot costs ${price} coins and you have ${account.coins}. Sell produce at the Exchange to earn more.`);
  }
  return {
    account: debit(account, price),
    plot: normalizePlot({ index, ownerId: buyer.id, ownerName: buyer.name, boughtAt: now, state: PlotState.OWNED, shops: [] }),
  };
}

export const renameOwner = (plot, name) => (plot && name && plot.ownerName !== name ? normalizePlot({ ...plot, ownerName: name }) : plot);

// Whether an owned plot's owner has been away long enough to lose it. lastSeen 0 (never seen since
// the add-on arrived) counts from when they bought it.
export function isReclaimable(plot, lastSeen, now) {
  if (!isOwned(plot)) {
    return false;
  }
  const since = Math.max(lastSeen || 0, plot.boughtAt || 0);
  return since > 0 && now - since >= IDLE_RECLAIM_MS;
}

export const startReclaim = plot => normalizePlot({ ...plot, state: PlotState.CLEARING, drained: false, shops: [] });
export const markDrained = plot => normalizePlot({ ...plot, drained: true });
export const finishReclaim = plot => freePlot(plot.index);

export function withShops(plot, shops) {
  return normalizePlot({ ...plot, shops });
}

// The economy add-on's saved data: one account per player, one record per plot that has ever
// been owned, each player's way back from the Trading Hall, and the frame last built.
import { keyedRepository } from './companion-repositories.js';
import { normalizeAccount } from '../../../domain/economy/wallet.js';
import { normalizePlot } from '../../../domain/economy/plots.js';
import { normalizeReturnPoint } from '../../../domain/expeditions/expedition-trips.js';

const ACCOUNT_PREFIX = 'gsb_economy:account:';
const PLOT_PREFIX = 'gsb_economy:plot:';
const RETURN_PREFIX = 'gsb_economy:return:';
const HALL_KEY = 'gsb_economy:hall';

const safeReturnPoint = source => {
  try {
    return normalizeReturnPoint(source);
  } catch {
    return null;
  }
};

export const createAccountRepository = (store, log) => keyedRepository(store, ACCOUNT_PREFIX, account => account.playerId, normalizeAccount, log);
export const createPlotRepository = (store, log) => keyedRepository(store, PLOT_PREFIX, plot => plot.index, normalizePlot, log);
export const createHallReturnRepository = (store, log) => keyedRepository(store, RETURN_PREFIX, point => point.playerId, safeReturnPoint, log);

export function createHallStateRepository(store) {
  return Object.freeze({
    get: () => store.read(HALL_KEY)?.signature ?? null,
    save: signature => store.write(HALL_KEY, { signature }),
  });
}

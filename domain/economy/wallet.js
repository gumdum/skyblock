// A player's account: their coins, their Shop Till (items other players paid for their shop
// goods, waiting to be collected), when they were last seen, and what sold while they were away.
// Accounts belong to the player for life: a Hardcore death or Start Over never touches them
// (Gumdum, 2026-12-10).
import { DomainError } from '../shared/errors/domain-error.js';

export const COIN_CAP = 1_000_000_000;
export const TILL_ITEM_CAP = 10_000_000;
export const TILL_KINDS_MAX = 64;
export const AWAY_LOG_MAX = 12;
export const SEND_MAX = 1_000_000;

const ITEM_ID = /^[a-z0-9_.-]+:[a-z0-9_./-]+$/;
export const isItemId = id => typeof id === 'string' && ITEM_ID.test(id);

const whole = (value, cap) => {
  const number = Math.floor(Number(value));
  return Number.isFinite(number) && number > 0 ? Math.min(number, cap) : 0;
};

function normalizeTill(source) {
  const till = {};
  for (const [item, count] of Object.entries(source && typeof source === 'object' ? source : {})) {
    const amount = whole(count, TILL_ITEM_CAP);
    if (isItemId(item) && amount > 0 && Object.keys(till).length < TILL_KINDS_MAX) {
      till[item] = amount;
    }
  }
  return Object.freeze(till);
}

function normalizeAwayEntry(source) {
  if (!source || typeof source !== 'object' || !isItemId(source.item)) {
    return null;
  }
  return Object.freeze({
    buyer: String(source.buyer ?? '').slice(0, 32),
    item: source.item,
    count: whole(source.count, TILL_ITEM_CAP) || 1,
    paid: String(source.paid ?? '').slice(0, 48),
  });
}

export function normalizeAccount(source) {
  if (!source || typeof source !== 'object') {
    return null;
  }
  const playerId = String(source.playerId ?? '').trim();
  if (!playerId) {
    return null;
  }
  return Object.freeze({
    playerId,
    name: String(source.name ?? '').slice(0, 32),
    coins: whole(source.coins, COIN_CAP),
    till: normalizeTill(source.till),
    lastSeen: Number.isFinite(source.lastSeen) && source.lastSeen > 0 ? source.lastSeen : 0,
    awayLog: Object.freeze((Array.isArray(source.awayLog) ? source.awayLog : []).map(normalizeAwayEntry).filter(Boolean).slice(-AWAY_LOG_MAX)),
  });
}

export const emptyAccount = (playerId, name = '') => normalizeAccount({ playerId, name });

const update = (account, changes) => normalizeAccount({ ...account, ...changes });

export function seenAt(account, { name, now }) {
  return update(account, { name: name || account.name, lastSeen: now });
}

export function credit(account, coins) {
  const amount = whole(coins, COIN_CAP);
  if (amount <= 0) {
    return account;
  }
  return update(account, { coins: Math.min(COIN_CAP, account.coins + amount) });
}

export function debit(account, coins) {
  const amount = whole(coins, COIN_CAP);
  if (amount > account.coins) {
    throw new DomainError('not_enough', `You need ${amount} coins and have ${account.coins}.`);
  }
  return update(account, { coins: account.coins - amount });
}

// Moves coins from one account to another. Returns { from, to }.
export function transfer(from, to, coins) {
  const amount = Math.floor(Number(coins));
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new DomainError('bad_amount', 'Choose how many coins to send: a whole number above 0.');
  }
  if (amount > SEND_MAX) {
    throw new DomainError('bad_amount', `You can send at most ${SEND_MAX} coins at a time.`);
  }
  if (from.playerId === to.playerId) {
    throw new DomainError('self', 'You cannot send coins to yourself.');
  }
  return { from: debit(from, amount), to: credit(to, amount) };
}

export function addToTill(account, item, count) {
  const amount = whole(count, TILL_ITEM_CAP);
  if (!isItemId(item) || amount <= 0) {
    return account;
  }
  if (!(item in account.till) && Object.keys(account.till).length >= TILL_KINDS_MAX) {
    throw new DomainError('till_full', 'Your Shop Till is full: collect it first.');
  }
  return update(account, { till: { ...account.till, [item]: Math.min(TILL_ITEM_CAP, (account.till[item] ?? 0) + amount) } });
}

// Adds a whole set of counts, as many as there is room for; returns { account, kept, lost }.
export function addAllToTill(account, counts) {
  let next = account;
  const kept = {};
  const lost = {};
  for (const [item, count] of Object.entries(counts)) {
    try {
      next = addToTill(next, item, count);
      kept[item] = count;
    } catch {
      lost[item] = count;
    }
  }
  return { account: next, kept, lost };
}

export const tillIsEmpty = account => Object.keys(account.till).length === 0;

// Empties the till: returns { account, items: [{ item, count }] } for the caller to give.
export function collectTill(account) {
  const items = Object.entries(account.till).map(([item, count]) => Object.freeze({ item, count }));
  if (!items.length) {
    throw new DomainError('till_empty', 'Your Shop Till is empty.');
  }
  return { account: update(account, { till: {} }), items };
}

// Puts back what could not be given (the player left mid-collection).
export const returnToTill = (account, items) => items.reduce((next, { item, count }) => addToTill(next, item, count), account);

export function noteAwaySale(account, entry) {
  const normalized = normalizeAwayEntry(entry);
  return normalized ? update(account, { awayLog: [...account.awayLog, normalized].slice(-AWAY_LOG_MAX) }) : account;
}

// Returns { account, entries } with the log emptied.
export function takeAwayLog(account) {
  return { account: account.awayLog.length ? update(account, { awayLog: [] }) : account, entries: account.awayLog };
}

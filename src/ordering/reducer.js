// Pure reducer for the ordering state.
//
// CONVENTION
//   reduce(state, action, env?) -> { state, result }
//   - state is never mutated. When nothing changes (an idempotent repeat, a join of an already open table,
//     a prune with nothing to prune) the SAME state object comes back, so callers can skip a write and a render.
//   - Any invalid action throws an OrderingError (see errors.js) with a stable `code` and a friendly `message`.
//     The state is untouched in that case.
//   - env = { now?: number (ms), newId?: (prefix) => string } keeps the reducer pure and testable. Defaults
//     are Date.now() and a random id.
//   - `version` is bumped on every real change.
//
// ACTIONS
//   JOIN_TABLE       { table }                                  -> { session, created }
//   PLACE_ORDER      { key, items:[{itemId,qty,note?}], customerName?, note?, source?,
//                      and exactly one of: sessionId | table | takeout:true } -> { order, session, duplicate }
//   SET_ORDER_STATUS { orderId, status }                        -> { order }   (forward one step, or cancelled)
//   CANCEL_ORDER     { orderId }                                -> { order }
//   FINISH_ORDERING  { sessionId, by? }                         -> { session }  (guest is done, tab is ready to pay)
//   REOPEN_ORDERING  { sessionId }                              -> { session }  (undo FINISH_ORDERING)
//   PAY_SESSION      { sessionId, method?, tendered? }          -> { session, total, change }
//   SET_SETTINGS     { tableCount?, pin?, currentHash? }        -> { settings }  (changing an existing PIN needs currentHash)
//   PRUNE            {}                                         -> { removedSessions, removedOrders }

import {
  DEFAULT_TABLE_COUNT,
  LIMITS,
  MAX_TABLES,
  MIN_TABLES,
  PAYMENT_METHODS,
  PRUNE_AFTER_MS,
  STALE_EMPTY_SESSION_MS,
  SCHEMA_VERSION,
  TAKEOUT_LABEL,
} from './config.js';
import { OrderingError } from './errors.js';
import { buildOrder, canTransition, cleanText, dayKey, priceLines, validateSource } from './orders.js';
import { openSessionForTable, sessionOrders, sessionTotal } from './selectors.js';
import { roundMoney } from './money.js';

export function initialState(settings = {}) {
  return {
    v: SCHEMA_VERSION,
    settings: { tableCount: DEFAULT_TABLE_COUNT, pin: null, ...settings },
    counters: {},
    sessions: {},
    orders: {},
    version: 0,
  };
}

const randomId = (prefix) => {
  const rand =
    typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : Math.random().toString(36).slice(2, 14).padEnd(12, '0');
  return `${prefix}${rand}`;
};

const bump = (state, patch) => ({ ...state, ...patch, version: state.version + 1 });

function validTable(value, state, { allowOpenAboveCount = false } = {}) {
  if (!Number.isInteger(value) || value < MIN_TABLES) {
    throw new OrderingError('INVALID_TABLE', 'Please enter a valid table number.');
  }
  const inRange = value <= state.settings.tableCount;
  if (!inRange && !(allowOpenAboveCount && openSessionForTable(state, value))) {
    throw new OrderingError('INVALID_TABLE', `We have tables 1 to ${state.settings.tableCount}. Please check the number.`);
  }
  return value;
}

function getSession(state, sessionId) {
  const session = typeof sessionId === 'string' ? state.sessions[sessionId] : undefined;
  if (!session) throw new OrderingError('SESSION_NOT_FOUND', 'We could not find that table. Please choose your table again.');
  return session;
}

function getOpenSession(state, sessionId) {
  const session = getSession(state, sessionId);
  if (session.status !== 'open') {
    throw new OrderingError('SESSION_CLOSED', 'This table has been closed. Please choose your table again to start a new order.');
  }
  return session;
}

function getOrder(state, orderId) {
  const order = typeof orderId === 'string' ? state.orders[orderId] : undefined;
  if (!order) throw new OrderingError('ORDER_NOT_FOUND', 'We could not find that order.');
  return order;
}

function newTableSession(state, table, env) {
  return {
    id: env.newId('s_'),
    kind: 'table',
    table,
    label: `Table ${table}`,
    status: 'open',
    openedAt: env.now,
    closedAt: null,
    payment: null,
    doneAt: null,
    doneBy: null,
  };
}

function joinTable(state, action, env) {
  const table = validTable(action.table, state, { allowOpenAboveCount: true });
  const existing = openSessionForTable(state, table);
  if (existing) return { state, result: { session: existing, created: false } };
  const session = newTableSession(state, table, env);
  return { state: bump(state, { sessions: { ...state.sessions, [session.id]: session } }), result: { session, created: true } };
}

function findOrderByKey(state, key) {
  return Object.values(state.orders).find((o) => o.key === key) ?? null;
}

function resolveTarget(state, action, env, no) {
  const modes = [action.sessionId !== undefined, action.table !== undefined, action.takeout === true].filter(Boolean).length;
  if (modes !== 1) {
    throw new OrderingError('INVALID_ACTION', 'Choose a table or takeout for this order.');
  }
  if (action.sessionId !== undefined) return { session: getOpenSession(state, action.sessionId), created: false };
  if (action.table !== undefined) {
    const table = validTable(action.table, state, { allowOpenAboveCount: true });
    const existing = openSessionForTable(state, table);
    return existing ? { session: existing, created: false } : { session: newTableSession(state, table, env), created: true };
  }
  return {
    session: {
      id: env.newId('s_'),
      kind: 'takeout',
      table: null,
      label: `${TAKEOUT_LABEL} #${no}`,
      status: 'open',
      openedAt: env.now,
      closedAt: null,
      payment: null,
      doneAt: null,
      doneBy: null,
    },
    created: true,
  };
}

function placeOrder(state, action, env) {
  const key = action.key;
  if (typeof key !== 'string' || !key || key.length > LIMITS.keyMax) {
    throw new OrderingError('INVALID_ACTION', 'Missing order key.');
  }
  const prior = findOrderByKey(state, key);
  if (prior) return { state, result: { order: prior, session: state.sessions[prior.sessionId], duplicate: true } };

  const source = validateSource(action.source);
  const customerName = cleanText(action.customerName, LIMITS.nameMax, 'Name');
  const note = cleanText(action.note, LIMITS.noteMax, 'Order note');
  const items = priceLines(action.items);

  const day = dayKey(env.now);
  const no = (state.counters[day] ?? 0) + 1;
  const target = resolveTarget(state, action, env, no);
  const { created } = target;
  if (target.session.doneAt && source === 'customer') {
    throw new OrderingError('ORDERING_DONE', 'This table has finished ordering. Tap Order more to add to your tab.');
  }
  // A cashier order on a finished tab means the guest wants more, so the tab is no longer ready to pay.
  const session = target.session.doneAt ? { ...target.session, doneAt: null, doneBy: null } : target.session;

  const order = { ...buildOrder({ id: env.newId('o_'), no, session, source, customerName, note, items, now: env.now }), key };
  const next = bump(state, {
    counters: { ...state.counters, [day]: no },
    sessions: created || session !== target.session ? { ...state.sessions, [session.id]: session } : state.sessions,
    orders: { ...state.orders, [order.id]: order },
  });
  return { state: next, result: { order, session, duplicate: false } };
}

function moveOrder(state, order, status, env) {
  const updated = {
    ...order,
    status,
    updatedAt: env.now,
    history: [...order.history, { status, at: env.now }],
  };
  return { state: bump(state, { orders: { ...state.orders, [order.id]: updated } }), result: { order: updated } };
}

function cancelOrder(state, orderId, env) {
  const order = getOrder(state, orderId);
  if (state.sessions[order.sessionId]?.status !== 'open') {
    throw new OrderingError('SESSION_CLOSED', 'This table has already been paid, so the order cannot be cancelled.');
  }
  if (!canTransition(order.status, 'cancelled')) {
    throw new OrderingError('ILLEGAL_TRANSITION', 'This order can no longer be cancelled.');
  }
  return moveOrder(state, order, 'cancelled', env);
}

function setOrderStatus(state, action, env) {
  if (action.status === 'cancelled') return cancelOrder(state, action.orderId, env);
  const order = getOrder(state, action.orderId);
  if (!canTransition(order.status, action.status)) {
    throw new OrderingError('ILLEGAL_TRANSITION', 'That status change is not allowed for this order.');
  }
  return moveOrder(state, order, action.status, env);
}

function finishOrdering(state, action, env) {
  const session = getOpenSession(state, action.sessionId);
  if (session.doneAt) return { state, result: { session } };
  const by = cleanText(action.by, LIMITS.nameMax, 'Name');
  if (!sessionOrders(state, session.id).some((o) => o.status !== 'cancelled')) {
    throw new OrderingError('NO_ORDERS', 'There is nothing to finish yet. Place an order first.');
  }
  const done = { ...session, doneAt: env.now, doneBy: by || null };
  return { state: bump(state, { sessions: { ...state.sessions, [session.id]: done } }), result: { session: done } };
}

function reopenOrdering(state, action) {
  const session = getOpenSession(state, action.sessionId);
  if (!session.doneAt) return { state, result: { session } };
  const reopened = { ...session, doneAt: null, doneBy: null };
  return { state: bump(state, { sessions: { ...state.sessions, [session.id]: reopened } }), result: { session: reopened } };
}

function paySession(state, action, env) {
  const session = getOpenSession(state, action.sessionId);
  const total = sessionTotal(state, session.id);
  const { method, tendered } = action;
  if (action.expectedTotal !== undefined && roundMoney(action.expectedTotal) !== total) {
    throw new OrderingError('BILL_CHANGED', 'The bill changed while you were closing it. Please review the new total and try again.');
  }
  let change = null;
  let paidTendered = null;

  if (total > 0 || method !== undefined) {
    if (!PAYMENT_METHODS.includes(method)) {
      throw new OrderingError('INVALID_PAYMENT', 'Choose how the guest is paying.');
    }
  }
  if (method === 'Cash') {
    if (typeof tendered !== 'number' || !Number.isFinite(tendered) || tendered < 0 || tendered > LIMITS.maxCash) {
      throw new OrderingError('INVALID_PAYMENT', 'Enter the cash amount received.');
    }
    if (roundMoney(tendered) < total) {
      throw new OrderingError('INSUFFICIENT_CASH', 'The cash received is less than the total.');
    }
    paidTendered = roundMoney(tendered);
    change = roundMoney(paidTendered - total);
  }

  const paid = {
    ...session,
    status: 'paid',
    closedAt: env.now,
    payment: { method: method ?? null, total, tendered: paidTendered, change, paidAt: env.now },
  };
  return {
    state: bump(state, { sessions: { ...state.sessions, [session.id]: paid } }),
    result: { session: paid, total, change },
  };
}

function setSettings(state, action) {
  const next = { ...state.settings };
  let touched = false;
  if (action.tableCount !== undefined) {
    const n = action.tableCount;
    if (!Number.isInteger(n) || n < MIN_TABLES || n > MAX_TABLES) {
      throw new OrderingError('INVALID_SETTINGS', `Table count must be a whole number from ${MIN_TABLES} to ${MAX_TABLES}.`);
    }
    next.tableCount = n;
    touched = true;
  }
  if (action.pin !== undefined) {
    const p = action.pin;
    const ok = p === null || (p && typeof p === 'object' && typeof p.salt === 'string' && typeof p.hash === 'string' && p.salt && p.hash);
    if (!ok) throw new OrderingError('INVALID_SETTINGS', 'The PIN could not be saved.');
    if (state.settings.pin && action.currentHash !== state.settings.pin.hash) {
      throw new OrderingError('INVALID_SETTINGS', 'A PIN is already set. Unlock with the current PIN to change it.');
    }
    next.pin = p === null ? null : { salt: p.salt, hash: p.hash };
    touched = true;
  }
  if (!touched) throw new OrderingError('INVALID_SETTINGS', 'Nothing to change.');
  return { state: bump(state, { settings: next }), result: { settings: next } };
}

function prune(state, env) {
  const cutoff = env.now - PRUNE_AFTER_MS;
  const emptyCutoff = env.now - STALE_EMPTY_SESSION_MS;
  const hasOrders = new Set(Object.values(state.orders).map((o) => o.sessionId));
  const stalePaid = (s) => s.status === 'paid' && s.closedAt !== null && s.closedAt < cutoff;
  const staleEmpty = (s) => s.status === 'open' && !hasOrders.has(s.id) && s.openedAt < emptyCutoff;
  const doomed = new Set(
    Object.values(state.sessions)
      .filter((s) => stalePaid(s) || staleEmpty(s))
      .map((s) => s.id),
  );
  const oldDay = dayKey(cutoff);
  const staleDays = Object.keys(state.counters).filter((d) => d < oldDay);
  if (!doomed.size && !staleDays.length) return { state, result: { removedSessions: 0, removedOrders: 0 } };

  const sessions = Object.fromEntries(Object.entries(state.sessions).filter(([id]) => !doomed.has(id)));
  const orders = Object.fromEntries(Object.entries(state.orders).filter(([, o]) => !doomed.has(o.sessionId)));
  const counters = Object.fromEntries(Object.entries(state.counters).filter(([d]) => d >= oldDay));
  return {
    state: bump(state, { sessions, orders, counters }),
    result: {
      removedSessions: doomed.size,
      removedOrders: Object.keys(state.orders).length - Object.keys(orders).length,
    },
  };
}

export function reduce(state, action, env = {}) {
  if (!action || typeof action !== 'object' || typeof action.type !== 'string') {
    throw new OrderingError('INVALID_ACTION', 'Unknown action.');
  }
  const e = { now: env.now ?? Date.now(), newId: env.newId ?? randomId };
  switch (action.type) {
    case 'JOIN_TABLE':
      return joinTable(state, action, e);
    case 'PLACE_ORDER':
      return placeOrder(state, action, e);
    case 'SET_ORDER_STATUS':
      return setOrderStatus(state, action, e);
    case 'CANCEL_ORDER':
      return cancelOrder(state, action.orderId, e);
    case 'FINISH_ORDERING':
      return finishOrdering(state, action, e);
    case 'REOPEN_ORDERING':
      return reopenOrdering(state, action);
    case 'PAY_SESSION':
      return paySession(state, action, e);
    case 'SET_SETTINGS':
      return setSettings(state, action);
    case 'PRUNE':
      return prune(state, e);
    default:
      throw new OrderingError('INVALID_ACTION', 'Unknown action.');
  }
}

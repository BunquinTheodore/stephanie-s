// Read only helpers over the state, shared by both apps.

import { dayKey, isActiveStatus, orderTotal } from './orders.js';
import { roundMoney } from './money.js';
import { PAYMENT_METHODS } from './config.js';

const byCreated = (a, b) => a.createdAt - b.createdAt || a.no - b.no;

export const sessionOrders = (state, sessionId) =>
  Object.values(state.orders)
    .filter((o) => o.sessionId === sessionId)
    .sort(byCreated);

/** Total of a session: every order except the cancelled ones. */
export const sessionTotal = (state, sessionId) =>
  roundMoney(
    sessionOrders(state, sessionId)
      .filter((o) => o.status !== 'cancelled')
      .reduce((sum, o) => sum + orderTotal(o.items), 0),
  );

export const openSessionForTable = (state, table) =>
  Object.values(state.sessions).find((s) => s.kind === 'table' && s.table === table && s.status === 'open') ?? null;

export const openSessions = (state) => Object.values(state.sessions).filter((s) => s.status === 'open');

/** Table numbers to show: 1 to tableCount, plus any higher table that still has an open tab. */
export function tableNumbers(state) {
  const top = Math.max(
    state.settings.tableCount,
    ...openSessions(state)
      .filter((s) => s.kind === 'table')
      .map((s) => s.table),
  );
  return Array.from({ length: top }, (_, i) => i + 1);
}

/** Orders that still need work, oldest first. */
export const activeOrders = (state) =>
  Object.values(state.orders)
    .filter((o) => isActiveStatus(o.status))
    .sort(byCreated);

/** Today's order count (all statuses except cancelled) and sales (paid sessions closed today). */
export function todaySummary(state, now = Date.now()) {
  const today = dayKey(now);
  const orders = Object.values(state.orders).filter((o) => dayKey(o.createdAt) === today && o.status !== 'cancelled');
  const paidToday = Object.values(state.sessions).filter((s) => s.status === 'paid' && s.payment && dayKey(s.closedAt) === today);
  const sales = paidToday.reduce((sum, s) => sum + s.payment.total, 0);
  const byMethod = Object.fromEntries(
    PAYMENT_METHODS.map((m) => [m, roundMoney(paidToday.filter((s) => s.payment.method === m).reduce((sum, s) => sum + s.payment.total, 0))]),
  );
  const cancelled = Object.values(state.orders).filter((o) => dayKey(o.createdAt) === today && o.status === 'cancelled').length;
  return { orders: orders.length, sales: roundMoney(sales), byMethod, cancelled, cashExpected: byMethod.Cash };
}

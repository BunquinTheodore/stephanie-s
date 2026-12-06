import test from 'node:test';
import assert from 'node:assert/strict';
import { relativeTime, ageMinutes, clockTime } from '../../src/ordering/ui/time.js';
import { friendlyMessage, isOrderingError, OrderingError } from '../../src/ordering/errors.js';
import {
  activeOrders,
  openSessionForTable,
  openSessions,
  sessionOrders,
  sessionTotal,
  tableNumbers,
  todaySummary,
} from '../../src/ordering/selectors.js';
import { reduce } from '../../src/ordering/reducer.js';
import { makeEnv, run, fresh, firstItems } from './helpers.mjs';

const [A, B] = firstItems(2);

test('relativeTime buckets', () => {
  const now = 1_000_000_000_000;
  assert.equal(relativeTime(now - 10_000, now), 'just now');
  assert.equal(relativeTime(now + 5_000, now), 'just now');
  assert.equal(relativeTime(now - 3 * 60_000, now), '3 min ago');
  assert.equal(relativeTime(now - 2 * 3600_000, now), '2 h ago');
  assert.equal(relativeTime(now - 25 * 3600_000, now), 'yesterday');
  assert.equal(relativeTime(now - 72 * 3600_000, now), '3 days ago');
});

test('ageMinutes never goes negative', () => {
  assert.equal(ageMinutes(1000, 1000 + 125_000), 2);
  assert.equal(ageMinutes(5000, 1000), 0);
});

test('clockTime shows Manila time', () => {
  assert.equal(clockTime(Date.UTC(2026, 10, 23, 4, 5)), '12:05 PM');
  assert.equal(clockTime(Date.UTC(2026, 10, 23, 16, 0)), '12:00 AM');
  assert.equal(clockTime(Date.UTC(2026, 10, 23, 1, 30)), '9:30 AM');
});

test('friendlyMessage hides unknown errors', () => {
  assert.equal(friendlyMessage(new OrderingError('X', 'Nice text')), 'Nice text');
  assert.match(friendlyMessage(new Error('stack trace stuff')), /try again/);
  assert.ok(isOrderingError(new OrderingError('X', 'y')));
  assert.ok(!isOrderingError(new Error('y')));
});

test('selectors over a small scenario', () => {
  const clock = makeEnv();
  let state = fresh();
  const go = (action) => {
    const r = run(state, action, clock);
    state = r.state;
    return r.result;
  };
  const a = go({ type: 'PLACE_ORDER', key: '1', table: 3, items: [{ itemId: A.id, qty: 2 }] }).order;
  const b = go({ type: 'PLACE_ORDER', key: '2', table: 3, items: [{ itemId: B.id, qty: 1 }] }).order;
  go({ type: 'CANCEL_ORDER', orderId: b.id });
  go({ type: 'PLACE_ORDER', key: '3', table: 4, items: [{ itemId: A.id, qty: 1 }] });

  const session = openSessionForTable(state, 3);
  assert.equal(session.id, a.sessionId);
  assert.equal(openSessionForTable(state, 9), null);
  assert.equal(openSessions(state).length, 2);
  assert.equal(sessionOrders(state, session.id).length, 2);
  assert.equal(sessionTotal(state, session.id), A.price * 2);
  assert.equal(activeOrders(state).length, 2);
  assert.equal(tableNumbers(state).length, 14);

  const closed = go({ type: 'PAY_SESSION', sessionId: session.id, method: 'GCash' });
  const sum = todaySummary(state, clock.now);
  assert.equal(sum.orders, 2);
  assert.equal(sum.sales, closed.total);
  assert.equal(todaySummary(state, clock.now + 2 * 86400_000).orders, 0);
});

test('tableNumbers keeps tables above a reduced count while their tab is open', () => {
  const clock = makeEnv();
  let state = fresh();
  state = reduce(state, { type: 'JOIN_TABLE', table: 12 }, clock.env()).state;
  state = reduce(state, { type: 'SET_SETTINGS', tableCount: 5 }, clock.env()).state;
  assert.equal(tableNumbers(state).length, 12);
});

test('todaySummary splits sales by payment method and counts cancelled orders and expected cash', () => {
  const clock = makeEnv();
  let state = fresh();
  const go = (action) => {
    const r = reduce(state, action, clock.env());
    state = r.state;
    return r.result;
  };
  const a = go({ type: 'PLACE_ORDER', key: '1', table: 3, items: [{ itemId: A.id, qty: 1 }] }).order;
  go({ type: 'PAY_SESSION', sessionId: a.sessionId, method: 'Cash', tendered: 100000 });
  const b = go({ type: 'PLACE_ORDER', key: '2', table: 4, items: [{ itemId: B.id, qty: 1 }] }).order;
  go({ type: 'PAY_SESSION', sessionId: b.sessionId, method: 'GCash' });
  const c = go({ type: 'PLACE_ORDER', key: '3', table: 5, items: [{ itemId: A.id, qty: 1 }] }).order;
  go({ type: 'CANCEL_ORDER', orderId: c.id });
  const sum = todaySummary(state, clock.now);
  assert.equal(sum.byMethod.Cash, A.price);
  assert.equal(sum.byMethod.GCash, B.price);
  assert.equal(sum.byMethod.Maribank, 0);
  assert.equal(sum.cancelled, 1);
  assert.equal(sum.cashExpected, A.price);
});

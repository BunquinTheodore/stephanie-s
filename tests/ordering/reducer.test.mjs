import test from 'node:test';
import assert from 'node:assert/strict';
import { initialState, reduce } from '../../src/ordering/reducer.js';
import { STALE_EMPTY_SESSION_MS } from '../../src/ordering/config.js';
import { OrderingError } from '../../src/ordering/errors.js';
import { makeEnv, run, fresh, firstItems, deepFreeze } from './helpers.mjs';

const code = (c) => (e) => e instanceof OrderingError && e.code === c;
const [A, B] = firstItems(2);

function setup() {
  const clock = makeEnv();
  const box = { state: fresh(), clock };
  box.join = (table) => {
    const r = run(box.state, { type: 'JOIN_TABLE', table }, clock);
    box.state = r.state;
    return r.result;
  };
  box.place = (extra = {}) => {
    const r = run(
      box.state,
      { type: 'PLACE_ORDER', key: `k${Math.random()}`, items: [{ itemId: A.id, qty: 2 }], ...extra },
      clock,
    );
    box.state = r.state;
    return r.result;
  };
  box.do = (action) => {
    const r = run(box.state, action, clock);
    box.state = r.state;
    return r.result;
  };
  return box;
}

test('initialState is valid v1', () => {
  const s = initialState();
  assert.equal(s.v, 1);
  assert.equal(s.settings.tableCount, 20);
  assert.equal(s.settings.pin, null);
  assert.deepEqual(s.sessions, {});
  assert.equal(s.version, 0);
});

test('unknown action type is rejected', () => {
  assert.throws(() => reduce(initialState(), { type: 'NOPE' }), code('INVALID_ACTION'));
  assert.throws(() => reduce(initialState(), null), code('INVALID_ACTION'));
});

test('JOIN_TABLE creates one session and a second join reuses it', () => {
  const c = setup();
  const first = c.join(4);
  assert.equal(first.created, true);
  assert.equal(first.session.table, 4);
  assert.equal(first.session.label, 'Table 4');
  assert.equal(first.session.status, 'open');
  const second = c.join(4);
  assert.equal(second.created, false);
  assert.equal(second.session.id, first.session.id);
  assert.equal(Object.keys(c.state.sessions).length, 1);
});

test('JOIN_TABLE does not mutate its input and bumps version only when changed', () => {
  const clock = makeEnv();
  const s0 = fresh();
  const r1 = run(s0, { type: 'JOIN_TABLE', table: 3 }, clock);
  assert.notEqual(r1.state, s0);
  assert.equal(s0.version, 0);
  assert.equal(r1.state.version, 1);
  const r2 = run(r1.state, { type: 'JOIN_TABLE', table: 3 }, clock);
  assert.equal(r2.state, r1.state);
});

test('JOIN_TABLE validates the table number', () => {
  const c = setup();
  for (const t of [0, -1, 21, 1.5, '4', NaN, null, undefined]) {
    assert.throws(() => c.join(t), code('INVALID_TABLE'), String(t));
  }
});

test('a new session starts after the table is paid', () => {
  const c = setup();
  const s1 = c.join(2).session;
  c.place({ sessionId: s1.id });
  c.do({ type: 'PAY_SESSION', sessionId: s1.id, method: 'GCash' });
  const s2 = c.join(2);
  assert.equal(s2.created, true);
  assert.notEqual(s2.session.id, s1.id);
  const open = Object.values(c.state.sessions).filter((s) => s.table === 2 && s.status === 'open');
  assert.equal(open.length, 1);
});

test('PLACE_ORDER takes the price and name from the catalog, never from the action', () => {
  const c = setup();
  const s = c.join(5).session;
  const r = c.place({
    sessionId: s.id,
    customerName: ' Ana ',
    note: 'Hurry',
    items: [{ itemId: A.id, qty: 3, note: 'No onions', price: 1, name: 'Hacked' }],
  });
  const o = r.order;
  assert.equal(o.items[0].price, A.price);
  assert.equal(o.items[0].name, A.name);
  assert.equal(o.items[0].qty, 3);
  assert.equal(o.items[0].note, 'No onions');
  assert.equal(o.total, A.price * 3);
  assert.equal(o.customerName, 'Ana');
  assert.equal(o.note, 'Hurry');
  assert.equal(o.status, 'placed');
  assert.equal(o.table, 5);
  assert.equal(o.source, 'customer');
  assert.equal(o.no, 1);
  assert.equal(o.history.length, 1);
  assert.equal(r.duplicate, false);
});

test('PLACE_ORDER rejects unknown or unorderable items, bad qty, empty carts', () => {
  const c = setup();
  const s = c.join(1).session;
  const bad = (items, cd) => assert.throws(() => c.place({ sessionId: s.id, items }), code(cd));
  bad([{ itemId: 'nope:x', qty: 1 }], 'UNKNOWN_ITEM');
  bad([{ itemId: 'beer:beer-bucket', qty: 1 }], 'UNKNOWN_ITEM');
  bad([{ itemId: A.id, qty: 0 }], 'INVALID_QTY');
  bad([{ itemId: A.id, qty: 21 }], 'INVALID_QTY');
  bad([{ itemId: A.id, qty: 1.5 }], 'INVALID_QTY');
  bad([{ itemId: A.id, qty: '2' }], 'INVALID_QTY');
  bad([], 'EMPTY_ORDER');
  bad(undefined, 'EMPTY_ORDER');
  bad([{ itemId: A.id, qty: 1, note: 'x'.repeat(141) }], 'INVALID_TEXT');
  bad(Array.from({ length: 41 }, () => ({ itemId: A.id, qty: 1 })), 'TOO_MANY_LINES');
  assert.throws(() => c.place({ sessionId: s.id, customerName: 'n'.repeat(41) }), code('INVALID_TEXT'));
  assert.throws(() => c.place({ sessionId: s.id, note: 'n'.repeat(141) }), code('INVALID_TEXT'));
  assert.throws(() => c.place({ sessionId: s.id, source: 'robot' }), code('INVALID_ACTION'));
  assert.equal(Object.keys(c.state.orders).length, 0);
});

test('PLACE_ORDER needs a session, a table or takeout, and a key', () => {
  const c = setup();
  assert.throws(() => c.place({}), code('INVALID_ACTION'));
  assert.throws(() => c.place({ sessionId: 'ghost' }), code('SESSION_NOT_FOUND'));
  const s = c.join(1).session;
  assert.throws(() => c.place({ sessionId: s.id, key: '' }), code('INVALID_ACTION'));
  assert.throws(() => c.place({ sessionId: s.id, key: undefined }), code('INVALID_ACTION'));
});

test('idempotency key makes a double tap create one order', () => {
  const c = setup();
  const s = c.join(7).session;
  const action = { type: 'PLACE_ORDER', key: 'attempt-1', sessionId: s.id, items: [{ itemId: A.id, qty: 1 }] };
  const r1 = run(c.state, action, c.clock);
  const r2 = run(r1.state, action, c.clock);
  assert.equal(r2.result.duplicate, true);
  assert.equal(r2.result.order.id, r1.result.order.id);
  assert.equal(r2.state, r1.state);
  assert.equal(Object.keys(r2.state.orders).length, 1);
});

test('closed sessions cannot receive orders', () => {
  const c = setup();
  const s = c.join(1).session;
  c.do({ type: 'PAY_SESSION', sessionId: s.id });
  assert.throws(() => c.place({ sessionId: s.id }), code('SESSION_CLOSED'));
});

test('order numbers count up per day and restart the next day', () => {
  const c = setup();
  const s = c.join(1).session;
  assert.equal(c.place({ sessionId: s.id }).order.no, 1);
  assert.equal(c.place({ sessionId: s.id }).order.no, 2);
  c.clock.advance(24 * 3600 * 1000);
  assert.equal(c.place({ sessionId: s.id }).order.no, 1);
  assert.equal(Object.keys(c.state.counters).length, 2);
});

test('cashier can order for a table by number (joins or creates) and for takeout', () => {
  const c = setup();
  const a = c.place({ table: 9, source: 'cashier' });
  assert.equal(a.order.table, 9);
  assert.equal(a.session.table, 9);
  const b = c.place({ table: 9, source: 'cashier' });
  assert.equal(b.session.id, a.session.id);
  const t = c.place({ takeout: true, source: 'cashier', customerName: 'Ben' });
  assert.equal(t.session.kind, 'takeout');
  assert.equal(t.session.table, null);
  assert.equal(t.order.table, null);
  assert.match(t.session.label, /^Takeout #\d+$/);
  const t2 = c.place({ takeout: true, source: 'cashier' });
  assert.notEqual(t2.session.id, t.session.id);
  assert.throws(() => c.place({ table: 99, source: 'cashier' }), code('INVALID_TABLE'));
  assert.throws(() => c.place({ table: 2, takeout: true }), code('INVALID_ACTION'));
});

test('status moves forward one step at a time and records history', () => {
  const c = setup();
  const o = c.place({ table: 1 }).order;
  const step = (status) => c.do({ type: 'SET_ORDER_STATUS', orderId: o.id, status }).order;
  assert.throws(() => step('ready'), code('ILLEGAL_TRANSITION'));
  assert.throws(() => step('placed'), code('ILLEGAL_TRANSITION'));
  assert.throws(() => step('wat'), code('ILLEGAL_TRANSITION'));
  assert.equal(step('preparing').status, 'preparing');
  assert.equal(step('ready').status, 'ready');
  const served = step('served');
  assert.equal(served.status, 'served');
  assert.deepEqual(
    served.history.map((h) => h.status),
    ['placed', 'preparing', 'ready', 'served'],
  );
  assert.throws(() => step('cancelled'), code('ILLEGAL_TRANSITION'));
  assert.throws(() => c.do({ type: 'SET_ORDER_STATUS', orderId: 'ghost', status: 'preparing' }), code('ORDER_NOT_FOUND'));
});

test('SET_ORDER_STATUS to cancelled behaves like CANCEL_ORDER', () => {
  const c = setup();
  const o = c.place({ table: 1 }).order;
  assert.equal(c.do({ type: 'SET_ORDER_STATUS', orderId: o.id, status: 'cancelled' }).order.status, 'cancelled');
});

test('CANCEL_ORDER works before served, not after, and not on a closed tab', () => {
  const c = setup();
  const o1 = c.place({ table: 1 }).order;
  assert.equal(c.do({ type: 'CANCEL_ORDER', orderId: o1.id }).order.status, 'cancelled');
  assert.throws(() => c.do({ type: 'CANCEL_ORDER', orderId: o1.id }), code('ILLEGAL_TRANSITION'));
  const o2 = c.place({ table: 2 }).order;
  for (const status of ['preparing', 'ready', 'served']) c.do({ type: 'SET_ORDER_STATUS', orderId: o2.id, status });
  assert.throws(() => c.do({ type: 'CANCEL_ORDER', orderId: o2.id }), code('ILLEGAL_TRANSITION'));
  const o3 = c.place({ table: 3 }).order;
  c.do({ type: 'PAY_SESSION', sessionId: o3.sessionId, method: 'Cash', tendered: 100000 });
  assert.throws(() => c.do({ type: 'CANCEL_ORDER', orderId: o3.id }), code('SESSION_CLOSED'));
});

test('SET_ORDER_STATUS may still advance an order on a paid tab', () => {
  const c = setup();
  const o = c.place({ table: 3 }).order;
  c.do({ type: 'PAY_SESSION', sessionId: o.sessionId, method: 'GCash' });
  assert.equal(c.do({ type: 'SET_ORDER_STATUS', orderId: o.id, status: 'preparing' }).order.status, 'preparing');
});

test('PAY_SESSION totals non cancelled orders and closes the session', () => {
  const c = setup();
  const s = c.join(6).session;
  const o1 = c.place({ sessionId: s.id, items: [{ itemId: A.id, qty: 2 }] }).order;
  const o2 = c.place({ sessionId: s.id, items: [{ itemId: B.id, qty: 1 }] }).order;
  c.do({ type: 'CANCEL_ORDER', orderId: o2.id });
  const r = c.do({ type: 'PAY_SESSION', sessionId: s.id, method: 'GCash' });
  assert.equal(r.total, o1.total);
  assert.equal(r.session.status, 'paid');
  assert.equal(r.session.payment.method, 'GCash');
  assert.equal(r.session.payment.total, o1.total);
  assert.equal(r.session.payment.tendered, null);
  assert.equal(r.session.payment.change, null);
  assert.equal(r.session.closedAt, c.clock.now);
});

test('PAY_SESSION cash validates tendered and computes change', () => {
  const c = setup();
  const s = c.join(6).session;
  const o = c.place({ sessionId: s.id, items: [{ itemId: A.id, qty: 2 }] }).order;
  const pay = (extra) => run(c.state, { type: 'PAY_SESSION', sessionId: s.id, method: 'Cash', ...extra }, c.clock);
  assert.throws(() => pay({}), code('INVALID_PAYMENT'));
  assert.throws(() => pay({ tendered: 'a lot' }), code('INVALID_PAYMENT'));
  assert.throws(() => pay({ tendered: -5 }), code('INVALID_PAYMENT'));
  assert.throws(() => pay({ tendered: o.total - 1 }), code('INSUFFICIENT_CASH'));
  const r = pay({ tendered: o.total + 50 });
  assert.equal(r.result.session.payment.change, 50);
  assert.equal(r.result.change, 50);
  assert.equal(pay({ tendered: o.total }).result.change, 0);
});

test('PAY_SESSION rejects bad methods, unknown and already paid sessions', () => {
  const c = setup();
  const s = c.join(6).session;
  c.place({ sessionId: s.id });
  assert.throws(() => c.do({ type: 'PAY_SESSION', sessionId: s.id, method: 'Bitcoin' }), code('INVALID_PAYMENT'));
  assert.throws(() => c.do({ type: 'PAY_SESSION', sessionId: s.id }), code('INVALID_PAYMENT'));
  assert.throws(() => c.do({ type: 'PAY_SESSION', sessionId: 'ghost', method: 'GCash' }), code('SESSION_NOT_FOUND'));
  c.do({ type: 'PAY_SESSION', sessionId: s.id, method: 'GCash' });
  assert.throws(() => c.do({ type: 'PAY_SESSION', sessionId: s.id, method: 'GCash' }), code('SESSION_CLOSED'));
});

test('an empty or fully cancelled tab can be closed with no method and total zero', () => {
  const c = setup();
  const s = c.join(8).session;
  const r = c.do({ type: 'PAY_SESSION', sessionId: s.id });
  assert.equal(r.total, 0);
  assert.equal(r.session.payment.method, null);
  assert.equal(r.session.status, 'paid');
});

test('SET_SETTINGS validates table count and pin shape', () => {
  const c = setup();
  const set = (settings) => run(c.state, { type: 'SET_SETTINGS', ...settings }, c.clock);
  assert.equal(set({ tableCount: 12 }).state.settings.tableCount, 12);
  for (const n of [0, 100, 2.5, '5', NaN]) assert.throws(() => set({ tableCount: n }), code('INVALID_SETTINGS'));
  const p = { salt: 'abc', hash: 'def' };
  assert.deepEqual(set({ pin: p }).state.settings.pin, p);
  assert.throws(() => set({ pin: { salt: 1 } }), code('INVALID_SETTINGS'));
  assert.throws(() => set({ pin: 'text' }), code('INVALID_SETTINGS'));
  assert.equal(set({ pin: null }).state.settings.pin, null);
  assert.throws(() => set({}), code('INVALID_SETTINGS'));
});

test('lowering the table count never hides an open tab, and joining it still works', () => {
  const c = setup();
  c.join(18);
  c.do({ type: 'SET_SETTINGS', tableCount: 5 });
  assert.throws(() => c.join(6), code('INVALID_TABLE'));
  assert.equal(c.join(18).created, false);
});

test('PRUNE removes paid sessions older than two days with their orders and old counters', () => {
  const c = setup();
  const s1 = c.join(1).session;
  c.place({ sessionId: s1.id });
  c.do({ type: 'PAY_SESSION', sessionId: s1.id, method: 'GCash' });
  const s2 = c.join(2).session;
  c.place({ sessionId: s2.id });
  c.clock.advance(1 * 24 * 3600 * 1000);
  const keep = run(c.state, { type: 'PRUNE' }, c.clock);
  assert.equal(Object.keys(keep.state.sessions).length, 2);
  assert.equal(keep.state, c.state);
  c.clock.advance(2 * 24 * 3600 * 1000);
  const r = run(c.state, { type: 'PRUNE' }, c.clock);
  assert.equal(r.result.removedSessions, 1);
  assert.equal(r.result.removedOrders, 1);
  assert.ok(r.state.sessions[s2.id], 'open tabs are never pruned');
  assert.equal(Object.keys(r.state.orders).length, 1);
  assert.ok(Object.keys(r.state.counters).length <= 1);
});

test('reducer never mutates frozen input state', () => {
  const c = setup();
  c.join(1);
  deepFreeze(c.state);
  const r = run(c.state, { type: 'PLACE_ORDER', key: 'z', table: 1, items: [{ itemId: A.id, qty: 1 }] }, c.clock);
  assert.ok(r.state.version > c.state.version);
});

test('PAY_SESSION with an expected total refuses to close when the bill changed', () => {
  const c = setup();
  const s = c.join(5).session;
  c.place({ sessionId: s.id, items: [{ itemId: A.id, qty: 1 }] });
  const agreed = A.price;
  c.place({ sessionId: s.id, items: [{ itemId: B.id, qty: 1 }] }); // a round arrives after the cashier looked
  const pay = () => run(c.state, { type: 'PAY_SESSION', sessionId: s.id, method: 'GCash', expectedTotal: agreed }, c.clock);
  assert.throws(pay, code('BILL_CHANGED'));
  const ok = run(c.state, { type: 'PAY_SESSION', sessionId: s.id, method: 'GCash', expectedTotal: A.price + B.price }, c.clock);
  assert.equal(ok.result.total, A.price + B.price);
});

test('PLACE_ORDER with a sessionId adds to an open takeout tab and refuses a closed one', () => {
  const c = setup();
  const first = c.place({ takeout: true });
  const second = c.place({ sessionId: first.session.id });
  assert.equal(second.session.id, first.session.id);
  assert.equal(Object.values(c.state.sessions).filter((s) => s.kind === 'takeout').length, 1);
  c.do({ type: 'PAY_SESSION', sessionId: first.session.id, method: 'GCash' });
  assert.throws(() => c.place({ sessionId: first.session.id }), code('SESSION_CLOSED'));
});

test('FINISH_ORDERING marks the open tab done, records who, and is idempotent', () => {
  const c = setup();
  const s = c.join(6).session;
  c.place({ sessionId: s.id });
  const done = c.do({ type: 'FINISH_ORDERING', sessionId: s.id, by: 'Ana' });
  assert.equal(done.session.doneAt, c.clock.now);
  assert.equal(done.session.doneBy, 'Ana');
  assert.equal(c.state.sessions[s.id].status, 'open');
  const before = c.state;
  c.clock.advance(5000);
  const again = c.do({ type: 'FINISH_ORDERING', sessionId: s.id, by: 'Bo' });
  assert.equal(c.state, before);
  assert.equal(again.session.doneBy, 'Ana');
});

test('FINISH_ORDERING needs at least one order that is not cancelled', () => {
  const c = setup();
  const s = c.join(6).session;
  assert.throws(() => c.do({ type: 'FINISH_ORDERING', sessionId: s.id }), code('NO_ORDERS'));
  const o = c.place({ sessionId: s.id }).order;
  c.do({ type: 'CANCEL_ORDER', orderId: o.id });
  assert.throws(() => c.do({ type: 'FINISH_ORDERING', sessionId: s.id }), code('NO_ORDERS'));
  c.place({ sessionId: s.id });
  assert.ok(c.do({ type: 'FINISH_ORDERING', sessionId: s.id }).session.doneAt);
});

test('FINISH_ORDERING is rejected for closed or unknown sessions and bad labels', () => {
  const c = setup();
  const s = c.join(6).session;
  c.place({ sessionId: s.id });
  assert.throws(() => c.do({ type: 'FINISH_ORDERING', sessionId: 'nope' }), code('SESSION_NOT_FOUND'));
  assert.throws(() => c.do({ type: 'FINISH_ORDERING', sessionId: s.id, by: 'n'.repeat(41) }), code('INVALID_TEXT'));
  c.do({ type: 'PAY_SESSION', sessionId: s.id, method: 'GCash' });
  assert.throws(() => c.do({ type: 'FINISH_ORDERING', sessionId: s.id }), code('SESSION_CLOSED'));
});

test('REOPEN_ORDERING clears the done mark, is idempotent and refuses closed tabs', () => {
  const c = setup();
  const s = c.join(7).session;
  c.place({ sessionId: s.id });
  const untouched = c.state;
  c.do({ type: 'REOPEN_ORDERING', sessionId: s.id });
  assert.equal(c.state, untouched);
  c.do({ type: 'FINISH_ORDERING', sessionId: s.id, by: 'Ana' });
  const r = c.do({ type: 'REOPEN_ORDERING', sessionId: s.id });
  assert.equal(r.session.doneAt, null);
  assert.equal(r.session.doneBy, null);
  c.do({ type: 'FINISH_ORDERING', sessionId: s.id });
  c.do({ type: 'PAY_SESSION', sessionId: s.id, method: 'GCash' });
  assert.throws(() => c.do({ type: 'REOPEN_ORDERING', sessionId: s.id }), code('SESSION_CLOSED'));
});

test('a customer cannot add to a finished tab, a cashier order reopens it', () => {
  const c = setup();
  const s = c.join(8).session;
  c.place({ sessionId: s.id });
  c.do({ type: 'FINISH_ORDERING', sessionId: s.id });
  assert.throws(() => c.place({ sessionId: s.id, source: 'customer' }), code('ORDERING_DONE'));
  assert.throws(() => c.place({ table: 8, source: 'customer' }), code('ORDERING_DONE'));
  c.place({ sessionId: s.id, source: 'cashier' });
  assert.equal(c.state.sessions[s.id].doneAt, null);
});

test('PAY_SESSION on a finished tab closes it as usual', () => {
  const c = setup();
  const s = c.join(9).session;
  c.place({ sessionId: s.id });
  c.do({ type: 'FINISH_ORDERING', sessionId: s.id });
  const paid = c.do({ type: 'PAY_SESSION', sessionId: s.id, method: 'GCash' });
  assert.equal(paid.session.status, 'paid');
});

test('new sessions start with no done mark', () => {
  const c = setup();
  const s = c.join(2).session;
  assert.equal(s.doneAt, null);
  assert.equal(s.doneBy, null);
});

test('SET_SETTINGS refuses to replace or clear an existing PIN without the current hash', () => {
  const c = setup();
  const first = { salt: 'a', hash: 'h1' };
  c.do({ type: 'SET_SETTINGS', pin: first });
  const next = { salt: 'b', hash: 'h2' };
  assert.throws(() => c.do({ type: 'SET_SETTINGS', pin: next }), code('INVALID_SETTINGS'));
  assert.throws(() => c.do({ type: 'SET_SETTINGS', pin: next, currentHash: 'wrong' }), code('INVALID_SETTINGS'));
  assert.throws(() => c.do({ type: 'SET_SETTINGS', pin: null }), code('INVALID_SETTINGS'));
  assert.deepEqual(c.state.settings.pin, first);
  c.do({ type: 'SET_SETTINGS', pin: next, currentHash: 'h1' });
  assert.deepEqual(c.state.settings.pin, next);
  c.do({ type: 'SET_SETTINGS', tableCount: 7 });
  assert.deepEqual(c.state.settings.pin, next, 'other settings do not need the hash');
});

test('PRUNE removes empty open sessions older than the stale limit but keeps ones with orders', () => {
  const c = setup();
  const empty = c.join(1).session;
  const used = c.join(2).session;
  c.place({ sessionId: used.id });
  c.clock.advance(STALE_EMPTY_SESSION_MS - 1000);
  assert.equal(run(c.state, { type: 'PRUNE' }, c.clock).state, c.state, 'too young to prune');
  c.clock.advance(2000);
  const r = run(c.state, { type: 'PRUNE' }, c.clock);
  assert.equal(r.result.removedSessions, 1);
  assert.equal(r.result.removedOrders, 0);
  assert.equal(r.state.sessions[empty.id], undefined);
  assert.ok(r.state.sessions[used.id]);
  c.state = r.state;
  assert.equal(c.join(1).created, true, 'the table can be joined again');
});

test('PRUNE keeps an empty open session whose only orders were cancelled', () => {
  const c = setup();
  const s = c.join(3).session;
  const { order } = c.place({ sessionId: s.id });
  c.do({ type: 'CANCEL_ORDER', orderId: order.id });
  c.clock.advance(STALE_EMPTY_SESSION_MS + 1000);
  assert.equal(run(c.state, { type: 'PRUNE' }, c.clock).state, c.state);
});

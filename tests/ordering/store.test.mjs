import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../../src/ordering/store.js';
import { initialState, reduce } from '../../src/ordering/reducer.js';
import { OrderingError } from '../../src/ordering/errors.js';
import { firstItems } from './helpers.mjs';

const [A] = firstItems(1);

/** Fake adapter with the same interface as the local one, shared memory. */
function fakeAdapter(shared = { state: initialState() }) {
  const listeners = new Set();
  const adapter = {
    shared,
    status: () => ({ mode: 'local', reason: null }),
    load: () => shared.state,
    async commit(fn) {
      const { state, result } = fn(shared.state);
      if (state !== shared.state) {
        shared.state = state;
      }
      return { state, result };
    },
    onChange(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    emitExternal(state) {
      shared.state = state;
      listeners.forEach((cb) => cb(state));
    },
    listeners,
  };
  return adapter;
}

test('store starts from the adapter state', () => {
  const a = fakeAdapter();
  const s = createStore(a);
  assert.equal(s.getState().v, 1);
});

test('dispatch resolves with the reducer result and notifies subscribers', async () => {
  const s = createStore(fakeAdapter());
  const seen = [];
  s.subscribe((st) => seen.push(st.version));
  const r = await s.dispatch({ type: 'JOIN_TABLE', table: 3 });
  assert.equal(r.result.session.table, 3);
  assert.equal(s.getState().version, 1);
  assert.deepEqual(seen, [1]);
});

test('no notification when nothing changed', async () => {
  const s = createStore(fakeAdapter());
  await s.dispatch({ type: 'JOIN_TABLE', table: 3 });
  let calls = 0;
  s.subscribe(() => calls++);
  await s.dispatch({ type: 'JOIN_TABLE', table: 3 });
  assert.equal(calls, 0);
});

test('dispatch rejects with OrderingError and keeps state', async () => {
  const s = createStore(fakeAdapter());
  await assert.rejects(
    () => s.dispatch({ type: 'JOIN_TABLE', table: 999 }),
    (e) => e instanceof OrderingError && e.code === 'INVALID_TABLE',
  );
  assert.equal(s.getState().version, 0);
});

test('unsubscribe stops notifications', async () => {
  const s = createStore(fakeAdapter());
  let calls = 0;
  const off = s.subscribe(() => calls++);
  off();
  off();
  await s.dispatch({ type: 'JOIN_TABLE', table: 1 });
  assert.equal(calls, 0);
});

test('a throwing subscriber does not break the others', async () => {
  const s = createStore(fakeAdapter(), { onSubscriberError: () => {} });
  let ok = 0;
  s.subscribe(() => {
    throw new Error('boom');
  });
  s.subscribe(() => ok++);
  await s.dispatch({ type: 'JOIN_TABLE', table: 1 });
  assert.equal(ok, 1);
});

test('external changes from another tab re render subscribers', async () => {
  const a = fakeAdapter();
  const s = createStore(a);
  let latest = null;
  s.subscribe((st) => (latest = st));
  const next = reduce(initialState(), { type: 'JOIN_TABLE', table: 2 }, { now: 1, newId: (p) => p + '1' }).state;
  a.emitExternal(next);
  assert.equal(latest.version, 1);
  assert.equal(s.getState(), next);
});

test('two stores on one adapter see each other via dispatch then external signal', async () => {
  const shared = { state: initialState() };
  const a1 = fakeAdapter(shared);
  const a2 = fakeAdapter(shared);
  const customer = createStore(a1);
  const cashier = createStore(a2);
  let seenOrders = 0;
  cashier.subscribe((st) => (seenOrders = Object.keys(st.orders).length));
  const join = await customer.dispatch({ type: 'JOIN_TABLE', table: 4 });
  await customer.dispatch({
    type: 'PLACE_ORDER',
    key: 'a',
    sessionId: join.result.session.id,
    items: [{ itemId: A.id, qty: 1 }],
  });
  a2.emitExternal(shared.state);
  assert.equal(seenOrders, 1);
});

test('destroy detaches from the adapter', () => {
  const a = fakeAdapter();
  const s = createStore(a);
  assert.equal(a.listeners.size, 1);
  s.destroy();
  assert.equal(a.listeners.size, 0);
});

test('getStorageStatus reflects the adapter', () => {
  const a = fakeAdapter();
  a.status = () => ({ mode: 'memory', reason: 'quota' });
  const s = createStore(a);
  assert.deepEqual(s.getStorageStatus(), { mode: 'memory', reason: 'quota' });
});

// End to end test of the Firestore adapter against the Firestore and Auth emulators (npm run test:rules).
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { initializeApp } from 'firebase/app';
import * as authApi from 'firebase/auth';
import * as fsApi from 'firebase/firestore';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { createFirestoreAdapter } from '../../src/ordering/adapters/firestore.js';
import { createStore } from '../../src/ordering/store.js';
import { getCatalog } from '../../src/ordering/catalog.js';

const fsHost = process.env.FIRESTORE_EMULATOR_HOST;
const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST;
const opts = { skip: fsHost && authHost ? false : 'emulators not running (use npm run test:rules)' };

const PROJECT = 'stefanies-rules-test';
let env;
let cashierUid;
const adapters = [];

async function makeAdapter(role, name) {
  const app = initializeApp({ apiKey: 'fake', projectId: PROJECT, appId: 'x' }, name);
  const auth = authApi.getAuth(app);
  authApi.connectAuthEmulator(auth, `http://${authHost}`, { disableWarnings: true });
  const [host, port] = fsHost.split(':');
  const db = fsApi.initializeFirestore(app, {});
  fsApi.connectFirestoreEmulator(db, host, Number(port));
  const adapter = createFirestoreAdapter({ role, sdk: { appInstance: app, db, authInstance: auth, fs: fsApi, auth: authApi } });
  adapters.push(adapter);
  return adapter;
}
const until = async (check, label, ms = 8000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const value = check();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.fail(`timed out waiting for ${label}`);
};

before(async () => {
  if (!(fsHost && authHost)) return;
  const res = await fetch(`http://${authHost}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'cashier@example.test', password: 'test-password-1', returnSecureToken: true }),
  });
  cashierUid = (await res.json()).localId;
  const rules = fs.readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8').replace('7f9GHqzb0uSbsxqZoWDmtGTGEjD3', cashierUid);
  const [host, port] = fsHost.split(':');
  env = await initializeTestEnvironment({ projectId: PROJECT, firestore: { host, port: Number(port), rules } });
});
after(async () => {
  adapters.forEach((a) => a.close());
  await env?.cleanup();
});

test('a guest orders and the cashier sees, moves and closes it', opts, async () => {
  const item = getCatalog().items[0];

  const cashier = await makeAdapter('cashier', 'cashier-app');
  const cashierStore = createStore(cashier);
  await cashierStore.ready();
  await cashier.auth.signIn('cashier@example.test', 'test-password-1');
  await cashier.synced();

  const guestAdapter = await makeAdapter('customer', 'guest-app');
  const guest = createStore(guestAdapter);
  await guest.ready();

  const { result: joined } = await guest.dispatch({ type: 'JOIN_TABLE', table: 4 });
  await guestAdapter.watchSession(joined.session.id);
  const { result: placed } = await guest.dispatch({
    type: 'PLACE_ORDER',
    key: 'attempt-1',
    sessionId: joined.session.id,
    items: [{ itemId: item.id, qty: 2, note: '' }],
    customerName: 'Ana',
    source: 'customer',
  });
  assert.equal(placed.order.no, 1);

  // A repeat of the same attempt does not create a second order.
  const again = await guest.dispatch({ type: 'PLACE_ORDER', key: 'attempt-1', sessionId: joined.session.id, items: [{ itemId: item.id, qty: 2 }], source: 'customer' });
  assert.equal(again.result.duplicate, true);

  const seen = await until(() => Object.values(cashierStore.getState().orders).find((o) => o.id === placed.order.id), 'order on the cashier');
  assert.equal(seen.total, item.price * 2);
  assert.equal(seen.status, 'placed');

  // The second guest at the same table joins the same tab and gets the next number.
  const second = await makeAdapter('customer', 'guest-two');
  const guest2 = createStore(second);
  await guest2.ready();
  const { result: joined2 } = await guest2.dispatch({ type: 'JOIN_TABLE', table: 4 });
  assert.equal(joined2.session.id, joined.session.id);
  assert.equal(joined2.created, false);
  await second.watchSession(joined2.session.id);
  const { result: placed2 } = await guest2.dispatch({ type: 'PLACE_ORDER', key: 'attempt-2', sessionId: joined2.session.id, items: [{ itemId: item.id, qty: 1 }], source: 'customer' });
  assert.equal(placed2.order.no, 2);

  await cashierStore.dispatch({ type: 'SET_ORDER_STATUS', orderId: placed.order.id, status: 'preparing' });
  await until(() => guest.getState().orders[placed.order.id]?.status === 'preparing', 'status on the guest phone');

  await guest.dispatch({ type: 'FINISH_ORDERING', sessionId: joined.session.id, by: 'Ana' });
  await until(() => cashierStore.getState().sessions[joined.session.id]?.doneAt, 'ready to pay on the cashier');

  const total = cashierStore.getState().orders[placed.order.id].total + item.price;
  const paid = await cashierStore.dispatch({ type: 'PAY_SESSION', sessionId: joined.session.id, method: 'Cash', tendered: total + 100 });
  assert.equal(paid.result.change, 100);
  await until(() => guest.getState().sessions[joined.session.id]?.status === 'paid', 'paid on the guest phone');

  // A new guest at table 4 now starts a fresh tab.
  const { result: fresh } = await guest.dispatch({ type: 'JOIN_TABLE', table: 4 });
  assert.notEqual(fresh.session.id, joined.session.id);
});

test('a guest cannot fake a price: the cashier sees the catalog price', opts, async () => {
  const item = getCatalog().items[1];
  const cashier = await makeAdapter('cashier', 'cashier-app-2');
  const cashierStore = createStore(cashier);
  await cashierStore.ready();
  await cashier.auth.signIn('cashier@example.test', 'test-password-1');
  await cashier.synced();

  // Write a cheating order straight to the database as a guest would (valid per rules, wrong price).
  const guest = await makeAdapter('customer', 'guest-cheat');
  const guestStore = createStore(guest);
  await guestStore.ready();
  const { result: joined } = await guestStore.dispatch({ type: 'JOIN_TABLE', table: 7 });
  const db = fsApi.getFirestore((await import('firebase/app')).getApp('guest-cheat'));
  const day = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
  const batch = fsApi.writeBatch(db);
  const counterSnap = await fsApi.getDoc(fsApi.doc(db, 'counters', day));
  const orderNo = counterSnap.exists() ? counterSnap.data().n + 1 : 1;
  batch.set(fsApi.doc(db, 'counters', day), { n: orderNo });
  const now = Date.now();
  batch.set(fsApi.doc(db, 'sessions', joined.session.id, 'orders', 'o_cheat'), {
    id: 'o_cheat', no: orderNo, sessionId: joined.session.id, table: 7, source: 'customer', status: 'placed', customerName: '', note: '',
    items: [{ itemId: item.id, name: 'whatever', price: 1, qty: 1, note: '' }], total: 1, createdAt: now, updatedAt: now, history: [{ status: 'placed', at: now }], key: 'cheat',
  });
  await batch.commit();
  const seen = await until(() => cashierStore.getState().orders.o_cheat, 'cheating order on the cashier');
  assert.equal(seen.total, item.price);
  assert.equal(seen.items[0].price, item.price);
});

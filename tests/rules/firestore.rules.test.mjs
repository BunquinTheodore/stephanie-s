// Security rule tests. They need the Firestore emulator, so they run with `npm run test:rules`
// (firebase emulators:exec). Under plain `npm test` the emulator is absent and this file is skipped.
import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, collection, collectionGroup, writeBatch } from 'firebase/firestore';
import { dayKey } from '../../src/ordering/orders.js';

const emulator = process.env.FIRESTORE_EMULATOR_HOST;
const CASHIER_UID = '7f9GHqzb0uSbsxqZoWDmtGTGEjD3';
const opts = { skip: emulator ? false : 'Firestore emulator not running (use npm run test:rules)' };

let env;
before(async () => {
  if (!emulator) return;
  const [host, port] = emulator.split(':');
  env = await initializeTestEnvironment({
    projectId: 'stefanies-rules-test',
    firestore: { host, port: Number(port), rules: fs.readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8') },
  });
});
after(async () => env?.cleanup());
beforeEach(async () => env?.clearFirestore());

const guest = (uid = 'guest1') => env.authenticatedContext(uid, { firebase: { sign_in_provider: 'anonymous' } }).firestore();
const cashier = () => env.authenticatedContext(CASHIER_UID, { firebase: { sign_in_provider: 'password' } }).firestore();
const stranger = () => env.authenticatedContext('someone-else', { firebase: { sign_in_provider: 'password' } }).firestore();
const nobody = () => env.unauthenticatedContext().firestore();

const now = () => Date.now();
const session = (id, table, extra = {}) => ({ id, kind: 'table', table, label: `Table ${table}`, status: 'open', openedAt: now(), closedAt: null, payment: null, doneAt: null, doneBy: null, ...extra });
const order = (id, sessionId, table, no, extra = {}) => ({
  id, no, sessionId, table, source: 'customer', status: 'placed', customerName: 'Ana', note: '',
  items: [{ itemId: 'main-course:shrimp-salvatore', name: 'Shrimp Salvatore', price: 218, qty: 1, note: '' }],
  total: 218, createdAt: now(), updatedAt: now(), history: [{ status: 'placed', at: now() }], key: `k-${id}`, ...extra,
});
const day = () => dayKey(now());

async function openTab(db, sid = 's_abc', table = 4) {
  const batch = writeBatch(db);
  batch.set(doc(db, 'sessions', sid), session(sid, table));
  batch.set(doc(db, 'tables', String(table)), { sessionId: sid });
  await batch.commit();
}
async function seedTab(sid = 's_abc', table = 4, sessionExtra = {}) {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'sessions', sid), session(sid, table, sessionExtra));
    await setDoc(doc(db, 'tables', String(table)), { sessionId: sid });
  });
}
async function placeOrder(db, { sid = 's_abc', oid = 'o_1', table = 4, no = 1, counterExists = false, extra = {} } = {}) {
  const batch = writeBatch(db);
  batch.set(doc(db, 'counters', day()), { n: no });
  batch.set(doc(db, 'sessions', sid, 'orders', oid), order(oid, sid, table, no, extra));
  return batch.commit();
}

test('a guest can open a table tab and place the first order', opts, async () => {
  const db = guest();
  await assertSucceeds(openTab(db));
  await assertSucceeds(placeOrder(db));
});

test('a guest cannot open a tab that is not a plain open table tab', opts, async () => {
  const db = guest();
  const bad = [
    session('s_x', 4, { status: 'paid' }),
    session('s_x', 4, { kind: 'takeout', table: null, label: 'Takeout #1' }),
    session('s_x', 4, { label: 'Table 5' }),
    session('s_x', 4, { doneAt: now() }),
    session('s_x', 4, { openedAt: now() - 3 * 3600_000 }),
    session('s_x', 400),
    { ...session('s_x', 4), extra: true },
  ];
  for (const data of bad) {
    const batch = writeBatch(db);
    batch.set(doc(db, 'sessions', 's_x'), data);
    batch.set(doc(db, 'tables', String(data.table ?? 4)), { sessionId: 's_x' });
    await assertFails(batch.commit());
  }
});

test('a guest cannot open a tab above the table count', opts, async () => {
  const db = guest();
  const batch = writeBatch(db);
  batch.set(doc(db, 'sessions', 's_x'), session('s_x', 25));
  batch.set(doc(db, 'tables', '25'), { sessionId: 's_x' });
  await assertFails(batch.commit());
});

test('a guest cannot take over a table whose tab is still open', opts, async () => {
  await seedTab('s_abc', 4);
  await assertFails(openTab(guest('guest2'), 's_new', 4));
});

test('a guest can open a table again after the old tab was paid', opts, async () => {
  await seedTab('s_abc', 4, { status: 'paid', closedAt: now() });
  await assertSucceeds(openTab(guest('guest2'), 's_new', 4));
});

test('order numbers must come from the counter, one step at a time', opts, async () => {
  const db = guest();
  await openTab(db);
  await assertFails(placeOrder(db, { no: 5 })); // first order of the day must be 1
  await assertSucceeds(placeOrder(db, { no: 1 }));
  await assertFails(placeOrder(db, { oid: 'o_2', no: 1 })); // counter must move to 2
  await assertSucceeds(placeOrder(db, { oid: 'o_2', no: 2 }));
});

test('a guest order must be a plain new customer order', opts, async () => {
  await seedTab();
  const db = guest();
  const bad = [
    { source: 'cashier' },
    { status: 'preparing' },
    { total: 500000 },
    { items: [] },
    { items: Array.from({ length: 41 }, (_, i) => ({ itemId: `x${i}`, name: 'x', price: 1, qty: 1, note: '' })) },
    { customerName: 'x'.repeat(41) },
    { note: 'x'.repeat(141) },
    { table: 9 },
    { createdAt: now() - 5 * 3600_000 },
    { history: [] },
    { sneaky: true },
  ];
  for (const extra of bad) await assertFails(placeOrder(db, { extra }));
});

test('a guest cannot order on a finished or paid tab', opts, async () => {
  await seedTab('s_done', 5, { doneAt: now(), doneBy: 'Ana' });
  await seedTab('s_paid', 6, { status: 'paid', closedAt: now() });
  await assertFails(placeOrder(guest(), { sid: 's_done', table: 5 }));
  await assertFails(placeOrder(guest(), { sid: 's_paid', table: 6 }));
});

test('a guest can mark their tab done and undo it, but change nothing else', opts, async () => {
  await seedTab();
  const db = guest();
  const ref = doc(db, 'sessions', 's_abc');
  await assertSucceeds(updateDoc(ref, { doneAt: now(), doneBy: 'Ana' }));
  await assertSucceeds(updateDoc(ref, { doneAt: null, doneBy: null }));
  await assertFails(updateDoc(ref, { status: 'paid' }));
  await assertFails(updateDoc(ref, { payment: { method: 'Cash', total: 0 } }));
  await assertFails(updateDoc(ref, { doneBy: 'x'.repeat(41) }));
});

test('a guest cannot change or delete orders, nor list every tab', opts, async () => {
  await seedTab();
  await assertSucceeds(placeOrder(guest()));
  const db = guest();
  await assertFails(updateDoc(doc(db, 'sessions', 's_abc', 'orders', 'o_1'), { status: 'ready' }));
  await assertFails(deleteDoc(doc(db, 'sessions', 's_abc', 'orders', 'o_1')));
  await assertFails(deleteDoc(doc(db, 'sessions', 's_abc')));
  await assertFails(getDocs(collection(db, 'sessions')));
  await assertFails(getDocs(collectionGroup(db, 'orders')));
  await assertFails(getDocs(collection(db, 'counters')));
});

test('a guest can read a tab and its orders by id', opts, async () => {
  await seedTab();
  await assertSucceeds(placeOrder(guest()));
  const db = guest('guest2');
  await assertSucceeds(getDoc(doc(db, 'sessions', 's_abc')));
  await assertSucceeds(getDocs(collection(db, 'sessions', 's_abc', 'orders')));
  await assertSucceeds(getDoc(doc(db, 'tables', '4')));
  await assertFails(getDoc(doc(db, 'settings', 'pin')));
});

test('signed out visitors can do nothing', opts, async () => {
  await seedTab();
  const db = nobody();
  await assertFails(getDoc(doc(db, 'sessions', 's_abc')));
  await assertFails(openTab(db, 's_n', 7));
  await assertFails(getDoc(doc(db, 'settings', 'main')));
});

test('the cashier can read and change everything', opts, async () => {
  await seedTab();
  await placeOrder(guest());
  const db = cashier();
  await assertSucceeds(getDocs(collection(db, 'sessions')));
  const all = await assertSucceeds(getDocs(collectionGroup(db, 'orders')));
  assert.equal(all.size, 1);
  await assertSucceeds(updateDoc(doc(db, 'sessions', 's_abc', 'orders', 'o_1'), { status: 'preparing' }));
  await assertSucceeds(updateDoc(doc(db, 'sessions', 's_abc'), { status: 'paid', closedAt: now() }));
  await assertSucceeds(setDoc(doc(db, 'settings', 'main'), { tableCount: 30 }));
  await assertSucceeds(setDoc(doc(db, 'settings', 'pin'), { salt: 'a', hash: 'b' }));
  await assertFails(setDoc(doc(db, 'settings', 'main'), { tableCount: 500 }));
  await assertSucceeds(deleteDoc(doc(db, 'sessions', 's_abc', 'orders', 'o_1')));
});

test('another signed in account is not the cashier', opts, async () => {
  await seedTab();
  const db = stranger();
  await assertFails(getDocs(collection(db, 'sessions')));
  await assertFails(getDocs(collectionGroup(db, 'orders')));
  await assertFails(setDoc(doc(db, 'settings', 'main'), { tableCount: 5 }));
  await assertFails(updateDoc(doc(db, 'sessions', 's_abc'), { status: 'paid' }));
});

test('only the cashier changes the table count', opts, async () => {
  await assertFails(setDoc(doc(guest(), 'settings', 'main'), { tableCount: 99 }));
});

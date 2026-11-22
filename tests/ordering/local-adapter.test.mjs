import test from 'node:test';
import assert from 'node:assert/strict';
import { createLocalAdapter } from '../../src/ordering/adapters/local.js';
import { initialState, reduce } from '../../src/ordering/reducer.js';
import { STORAGE_KEYS } from '../../src/ordering/config.js';

const ENV = { now: 1_000, newId: (p) => `${p}1` };
const join = (table) => (s) => reduce(s, { type: 'JOIN_TABLE', table }, ENV);

function fakeStorage({ failWrites = false, throwOnAccess = false } = {}) {
  const data = new Map();
  return {
    data,
    failWrites,
    getItem(k) {
      if (throwOnAccess) throw new Error('denied');
      return data.has(k) ? data.get(k) : null;
    },
    setItem(k, v) {
      if (throwOnAccess) throw new Error('denied');
      if (this.failWrites) {
        const e = new Error('full');
        e.name = 'QuotaExceededError';
        throw e;
      }
      data.set(k, String(v));
    },
    removeItem(k) {
      data.delete(k);
    },
  };
}

class FakeChannel {
  static all = new Set();
  constructor(name) {
    this.name = name;
    this.onmessage = null;
    FakeChannel.all.add(this);
  }
  postMessage(msg) {
    for (const ch of FakeChannel.all) if (ch !== this && ch.name === this.name && ch.onmessage) ch.onmessage({ data: msg });
  }
  close() {
    FakeChannel.all.delete(this);
  }
}

const make = (storage, extra = {}) => createLocalAdapter({ storage, channelFactory: (n) => new FakeChannel(n), locks: null, ...extra });

test('load returns a fresh state when nothing is stored', () => {
  const a = make(fakeStorage());
  assert.equal(a.load().v, 1);
  assert.deepEqual(a.status(), { mode: 'local', reason: null });
});

test('commit persists to storage and returns the result', async () => {
  const st = fakeStorage();
  const a = make(st);
  const { state, result } = await a.commit(join(3));
  assert.equal(result.session.table, 3);
  assert.equal(state.version, 1);
  const stored = JSON.parse(st.data.get(STORAGE_KEYS.state));
  assert.equal(stored.version, 1);
  const b = make(st);
  assert.equal(Object.keys(b.load().sessions).length, 1);
});

test('commit does not write when the reducer changed nothing', async () => {
  const st = fakeStorage();
  const a = make(st);
  await a.commit(join(3));
  let writes = 0;
  const orig = st.setItem.bind(st);
  st.setItem = (k, v) => {
    writes++;
    orig(k, v);
  };
  await a.commit(join(3));
  assert.equal(writes, 0);
});

test('commit rethrows reducer errors and leaves storage alone', async () => {
  const st = fakeStorage();
  const a = make(st);
  await assert.rejects(() => a.commit(join(999)), { code: 'INVALID_TABLE' });
  assert.equal(st.data.size, 0);
});

test('commits run one at a time and each sees the latest state', async () => {
  const a = make(fakeStorage());
  let n = 0;
  const joinUnique = (table) => (s) => reduce(s, { type: 'JOIN_TABLE', table }, { now: 1, newId: (p) => `${p}${++n}` });
  const results = await Promise.all([a.commit(joinUnique(1)), a.commit(joinUnique(2)), a.commit(joinUnique(3))]);
  assert.equal(results[2].state.version, 3);
  assert.equal(Object.keys(results[2].state.sessions).length, 3);
});

test('uses navigator.locks when provided', async () => {
  const calls = [];
  const locks = {
    request(name, cb) {
      calls.push(name);
      return Promise.resolve(cb());
    },
  };
  const a = make(fakeStorage(), { locks });
  await a.commit(join(1));
  assert.equal(calls.length, 1);
});

test('garbage JSON and wrong shapes are treated as empty and backed up', () => {
  for (const raw of ['{{{', '[]', '"x"', 'null', JSON.stringify({ v: 1 }), JSON.stringify({ v: 99, settings: {}, sessions: {}, orders: {}, counters: {}, version: 1 })]) {
    const st = fakeStorage();
    st.data.set(STORAGE_KEYS.state, raw);
    const a = make(st);
    const s = a.load();
    assert.equal(s.version, 0, raw);
    assert.equal(st.data.get(`${STORAGE_KEYS.state}-backup`), raw, raw);
  }
});

test('entries of the wrong shape are dropped but valid state is kept', () => {
  const st = fakeStorage();
  const good = initialState();
  st.data.set(STORAGE_KEYS.state, JSON.stringify({ ...good, sessions: { a: 5, b: null }, orders: { c: 'x' } }));
  const s = make(st).load();
  assert.deepEqual(s.sessions, {});
  assert.deepEqual(s.orders, {});
});

test('write failure falls back to memory, flags it, and still works', async () => {
  const st = fakeStorage({ failWrites: true });
  const a = make(st);
  const seen = [];
  a.onStatus((s) => seen.push(s));
  const { state } = await a.commit(join(2));
  assert.equal(state.version, 1);
  assert.equal(a.status().mode, 'memory');
  assert.equal(a.status().reason, 'quota');
  assert.equal(a.load().version, 1);
  assert.equal(seen.at(-1).mode, 'memory');
  st.failWrites = false;
  await a.commit((s) => reduce(s, { type: 'SET_SETTINGS', tableCount: 10 }, ENV));
  assert.equal(a.status().mode, 'local');
  assert.equal(JSON.parse(st.data.get(STORAGE_KEYS.state)).settings.tableCount, 10);
});

test('storage that throws on access is unavailable, not a crash', async () => {
  const a = make(fakeStorage({ throwOnAccess: true }));
  assert.equal(a.load().version, 0);
  const { state } = await a.commit(join(1));
  assert.equal(state.version, 1);
  assert.equal(a.status().mode, 'memory');
  assert.equal(a.status().reason, 'unavailable');
});

test('no storage at all (node) still works in memory', async () => {
  const a = createLocalAdapter({ storage: null, channelFactory: null, locks: null });
  await a.commit(join(1));
  assert.equal(a.status().mode, 'memory');
  assert.equal(a.load().version, 1);
});

test('a commit in one adapter reaches another through the channel', async () => {
  const st = fakeStorage();
  const a = make(st);
  const b = make(st);
  const got = [];
  b.onChange((s) => got.push(s.version));
  await a.commit(join(5));
  assert.deepEqual(got, [1]);
});

test('onChange ignores own commits, identical data and garbage, and unsubscribe works', async () => {
  const st = fakeStorage();
  const a = make(st);
  const got = [];
  const off = a.onChange((s) => got.push(s.version));
  await a.commit(join(1));
  assert.deepEqual(got, []);
  a.handleExternalSignal();
  assert.deepEqual(got, []);
  st.data.set(STORAGE_KEYS.state, 'garbage{');
  a.handleExternalSignal();
  assert.deepEqual(got, []);
  const b = make(st);
  st.data.set(STORAGE_KEYS.state, JSON.stringify(initialState()));
  a.handleExternalSignal();
  assert.deepEqual(got, [0]);
  off();
  st.data.set(STORAGE_KEYS.state, JSON.stringify({ ...initialState(), version: 7 }));
  a.handleExternalSignal();
  assert.deepEqual(got, [0]);
  b.close();
});

test('storage events for the state key trigger a reload, other keys do not', () => {
  const st = fakeStorage();
  const handlers = [];
  const win = { addEventListener: (t, h) => handlers.push([t, h]), removeEventListener() {} };
  const a = make(st, { win });
  const got = [];
  a.onChange((s) => got.push(s.version));
  const [type, handler] = handlers[0];
  assert.equal(type, 'storage');
  st.data.set(STORAGE_KEYS.state, JSON.stringify({ ...initialState(), version: 4 }));
  handler({ key: 'other' });
  assert.deepEqual(got, []);
  handler({ key: STORAGE_KEYS.state });
  assert.deepEqual(got, [4]);
  handler({ key: null });
  assert.deepEqual(got, [4]);
});

// Two pages of one browser: writes land in a shared backing store at once, but each page only sees the other
// page's writes after a short lag, like Chrome localStorage across processes.
function laggyViews(count, lagMs = 10) {
  const shared = new Map();
  const views = Array.from({ length: count }, () => ({ snap: new Map() }));
  const sync = () => views.forEach((v) => (v.snap = new Map(shared)));
  return views.map((view) => ({
    getItem: (k) => (view.snap.has(k) ? view.snap.get(k) : null),
    setItem(k, v) {
      shared.set(k, String(v));
      view.snap.set(k, String(v));
      setTimeout(sync, lagMs);
    },
    removeItem: (k) => shared.delete(k),
  }));
}

test('concurrent commits from pages with stale reads lose no joins', async () => {
  const [s1, s2, s3] = laggyViews(3);
  const adapters = [s1, s2, s3].map((st) => make(st, { settleMs: 40 }));
  let n = 0;
  const env = () => ({ now: 1_000, newId: (p) => `${p}${++n}` });
  const joinAt = (table) => (s) => reduce(s, { type: 'JOIN_TABLE', table }, env());
  await Promise.all(adapters.map((a, i) => a.commit(joinAt(i + 1))));
  await new Promise((r) => setTimeout(r, 60));
  adapters.forEach((a) => a.handleExternalSignal());
  const tables = Object.values(adapters[0].load().sessions).map((s) => s.table).sort();
  assert.deepEqual(tables, [1, 2, 3]);
});

test('commit throws when another writer keeps overwriting after the retries', async () => {
  const st = fakeStorage();
  const realSet = st.setItem.bind(st);
  let n = 0;
  st.setItem = (k, v) => {
    realSet(k, v);
    if (k.endsWith('-backup')) return;
    // A rival page immediately replaces whatever we wrote with its own valid state.
    n += 1;
    realSet(k, JSON.stringify({ ...initialState(), version: 1000 + n }));
  };
  const a = make(st, { settleMs: 1 });
  await assert.rejects(a.commit(join(2)), (e) => e.code === 'STORAGE_CONFLICT');
});

test('a malformed settings.pin is invalid state: backed up and reset, not silently null', () => {
  for (const pin of [{ salt: 1, hash: 'x' }, 'text', 5, { salt: 'a' }, []]) {
    const st = fakeStorage();
    const raw = JSON.stringify({ ...initialState(), settings: { tableCount: 10, pin }, version: 7 });
    st.data.set(STORAGE_KEYS.state, raw);
    const s = make(st).load();
    assert.equal(s.version, 0, JSON.stringify(pin));
    assert.equal(st.data.get(`${STORAGE_KEYS.state}-backup`), raw);
  }
});

test('a missing or null pin is still fine', () => {
  for (const settings of [{ tableCount: 10 }, { tableCount: 10, pin: null }]) {
    const st = fakeStorage();
    st.data.set(STORAGE_KEYS.state, JSON.stringify({ ...initialState(), settings, version: 3 }));
    const s = make(st).load();
    assert.equal(s.version, 3);
    assert.equal(s.settings.pin, null);
  }
});

test('sessions and orders need finite timestamps, closedAt may be null', () => {
  const session = (over = {}) => ({ id: 's1', kind: 'table', status: 'open', openedAt: 5, closedAt: null, ...over });
  const order = (over = {}) => ({ id: 'o1', sessionId: 's1', status: 'placed', items: [], history: [], createdAt: 5, updatedAt: 6, ...over });
  const load = (sessions, orders) => {
    const st = fakeStorage();
    st.data.set(STORAGE_KEYS.state, JSON.stringify({ ...initialState(), sessions, orders, version: 2 }));
    return make(st).load();
  };
  const ok = load({ s1: session() }, { o1: order() });
  assert.ok(ok.sessions.s1 && ok.orders.o1);
  assert.ok(load({ s1: session({ status: 'paid', closedAt: 9 }) }, {}).sessions.s1);
  for (const bad of [{ openedAt: 'x' }, { openedAt: null }, { openedAt: undefined }, { closedAt: 'y' }, { closedAt: undefined }]) {
    assert.deepEqual(load({ s1: session(bad) }, {}).sessions, {}, JSON.stringify(bad));
  }
  for (const bad of [{ createdAt: '5' }, { updatedAt: null }, { createdAt: undefined }]) {
    assert.deepEqual(load({}, { o1: order(bad) }).orders, {}, JSON.stringify(bad));
  }
});

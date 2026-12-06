// Firestore adapter: phones and the cashier screen share one live database.
//
// Same interface as adapters/local.js, plus a few extras the cloud needs:
//   ready()           -> Promise   auth is settled and the first data arrived (or a timeout passed). Never rejects.
//   watchSession(id)  -> Promise   guests: start listening to one tab and its orders
//   auth: { user(), onChange(cb), signIn(email, password), signOut() }   cashier sign in
//   status()          -> { mode: 'cloud' | 'offline' | 'connecting', reason }
//
// How a change is made: commit() opens a Firestore transaction, reads the few documents the action touches
// (fresh, not from the cache), runs the same pure reducer the local adapter uses, and writes only the documents
// that changed. Order numbers come from a per day counter document inside that same transaction, so two phones
// can never get the same number.
//
// Trust: a guest's order lines carry a price, but prices are never trusted. Every order that is read is repriced
// from the menu catalog before any screen sees it (see repriceOrder). The security rules limit what a guest may write.

import { DEFAULT_TABLE_COUNT, LIMITS, SCHEMA_VERSION } from '../config.js';
import { OrderingError } from '../errors.js';
import { findItem } from '../catalog.js';
import { dayKey, orderTotal } from '../orders.js';
import { initialState } from '../reducer.js';
import { normalizeState } from './local.js';

const READY_TIMEOUT_MS = 8000;
const BATCH_SIZE = 400;

const SYNC_ERROR = new OrderingError('SYNC_FAILED', 'We could not reach the server. Check the connection and try again.');
const DENIED_ERROR = new OrderingError('NOT_ALLOWED', 'This account is not allowed to do that.');

const isRecord = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const withId = (snap) => ({ ...snap.data(), id: snap.id });
const cloneState = (s) => ({ ...s, settings: { ...s.settings }, counters: { ...s.counters }, sessions: { ...s.sessions }, orders: { ...s.orders } });

/** Keeps only well formed lines and takes name and price from the catalog when the item is known. */
export function repriceOrder(order) {
  const lines = Array.isArray(order.items) ? order.items : [];
  const items = [];
  for (const line of lines) {
    if (!isRecord(line) || typeof line.itemId !== 'string') continue;
    if (!Number.isInteger(line.qty) || line.qty < LIMITS.qtyMin || line.qty > LIMITS.qtyMax) continue;
    const known = findItem(line.itemId);
    const price = known ? known.price : line.price;
    if (typeof price !== 'number' || !Number.isFinite(price) || price < 0) continue;
    items.push({
      itemId: line.itemId,
      name: known ? known.name : String(line.name ?? line.itemId).slice(0, 80),
      price,
      qty: line.qty,
      note: typeof line.note === 'string' ? line.note.slice(0, LIMITS.noteMax) : '',
    });
  }
  return { ...order, items, total: orderTotal(items) };
}

const toSyncError = (error) => {
  if (error instanceof OrderingError) return error;
  if (error?.code === 'permission-denied') return DENIED_ERROR;
  return SYNC_ERROR;
};

export function createFirestoreAdapter({ firebaseConfig, role = 'customer', sdk: injectedSdk } = {}) {
  const changeListeners = new Set();
  const statusListeners = new Set();
  const authListeners = new Set();

  let state = initialState();
  let status = { mode: 'connecting', reason: null };
  let user = null;
  let dbApi = null; // { db, fs, auth, authApi }
  const parts = { settings: { tableCount: DEFAULT_TABLE_COUNT, pin: null }, counters: {}, sessions: {}, orders: {}, ordersBySession: {} };
  let stops = [];
  const watched = new Map();
  let scheduled = false;
  let closed = false;

  const setStatus = (mode, reason = null) => {
    if (status.mode === mode && status.reason === reason) return;
    status = { mode, reason };
    statusListeners.forEach((cb) => cb({ ...status }));
  };

  /* Turn the pieces we hold into one clean state and tell the store. */
  function publishNow() {
    scheduled = false;
    if (closed) return;
    const orders = {};
    for (const o of Object.values(parts.orders)) orders[o.id] = repriceOrder(o);
    for (const list of Object.values(parts.ordersBySession)) for (const o of list) orders[o.id] = repriceOrder(o);
    const clean = normalizeState({
      v: SCHEMA_VERSION,
      settings: parts.settings,
      counters: parts.counters,
      sessions: parts.sessions,
      orders,
      version: state.version + 1,
    });
    if (!clean) return;
    state = clean;
    changeListeners.forEach((cb) => cb(state));
  }
  function publish() {
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(publishNow);
  }

  const onSnapshotError = (error) => {
    if (error?.code === 'permission-denied') setStatus('cloud', 'denied');
    else setStatus('offline', 'unreachable');
  };

  /* SDK loading, kept lazy so the demo (local) build never downloads Firebase. */
  async function loadSdk() {
    if (injectedSdk) return injectedSdk;
    const [app, auth, fs] = await Promise.all([import('firebase/app'), import('firebase/auth'), import('firebase/firestore')]);
    return { app, auth, fs };
  }

  const ref = (...path) => dbApi.fs.doc(dbApi.db, ...path);
  const sessionRef = (id) => ref('sessions', id);
  const orderRef = (sessionId, id) => ref('sessions', sessionId, 'orders', id);
  const counterRef = (day) => ref('counters', day);
  const tableRef = (n) => ref('tables', String(n));

  /* Listeners */
  function stopAll() {
    for (const stop of stops) stop();
    stops = [];
    for (const { stop } of watched.values()) stop();
    watched.clear();
  }

  function listen(source, onNext) {
    return new Promise((resolve) => {
      let first = true;
      const stop = dbApi.fs.onSnapshot(
        source,
        (snap) => {
          setStatus('cloud');
          onNext(snap);
          publish();
          if (first) {
            first = false;
            resolve();
          }
        },
        (error) => {
          onSnapshotError(error);
          if (first) {
            first = false;
            resolve();
          }
        },
      );
      stops.push(stop);
    });
  }

  function startSettingsListener() {
    return listen(ref('settings', 'main'), (snap) => {
      const n = snap.exists() ? snap.data().tableCount : DEFAULT_TABLE_COUNT;
      parts.settings = { ...parts.settings, tableCount: Number.isInteger(n) ? n : DEFAULT_TABLE_COUNT };
    });
  }

  function startCashierListeners() {
    const { fs, db } = dbApi;
    return Promise.all([
      startSettingsListener(),
      listen(ref('settings', 'pin'), (snap) => {
        const d = snap.exists() ? snap.data() : null;
        parts.settings = { ...parts.settings, pin: d && d.salt && d.hash ? { salt: d.salt, hash: d.hash } : null };
      }),
      listen(fs.collection(db, 'sessions'), (snap) => {
        parts.sessions = Object.fromEntries(snap.docs.map((d) => [d.id, withId(d)]));
      }),
      listen(fs.collectionGroup(db, 'orders'), (snap) => {
        parts.orders = Object.fromEntries(snap.docs.map((d) => [d.id, withId(d)]));
      }),
      listen(fs.collection(db, 'counters'), (snap) => {
        parts.counters = Object.fromEntries(snap.docs.map((d) => [d.id, d.data().n]));
      }),
    ]);
  }

  function watchSession(id) {
    if (role === 'cashier' || typeof id !== 'string' || !id || !dbApi) return Promise.resolve();
    const existing = watched.get(id);
    if (existing) return existing.ready;
    const { fs, db } = dbApi;
    const stopFns = [];
    const once = (source, onNext) =>
      new Promise((resolve) => {
        let first = true;
        const done = () => {
          if (first) {
            first = false;
            resolve();
          }
        };
        stopFns.push(
          fs.onSnapshot(
            source,
            (snap) => {
              setStatus('cloud');
              onNext(snap);
              publish();
              done();
            },
            (error) => {
              onSnapshotError(error);
              done();
            },
          ),
        );
      });
    const ready = Promise.all([
      once(sessionRef(id), (snap) => {
        if (snap.exists()) parts.sessions = { ...parts.sessions, [id]: withId(snap) };
        else {
          const { [id]: _gone, ...rest } = parts.sessions;
          parts.sessions = rest;
        }
      }),
      once(fs.collection(db, 'sessions', id, 'orders'), (snap) => {
        parts.ordersBySession = { ...parts.ordersBySession, [id]: snap.docs.map(withId) };
      }),
    ]).then(() => undefined);
    watched.set(id, { ready, stop: () => stopFns.forEach((stop) => stop()) });
    return ready;
  }

  /* Auth */
  const authApi = {
    user: () => user,
    onChange(cb) {
      authListeners.add(cb);
      return () => authListeners.delete(cb);
    },
    async signIn(email, password) {
      await boot;
      try {
        await dbApi.authApi.signInWithEmailAndPassword(dbApi.auth, email, password);
      } catch (error) {
        const code = error?.code ?? '';
        if (code === 'auth/network-request-failed') throw SYNC_ERROR;
        if (code === 'auth/too-many-requests') throw new OrderingError('NOT_ALLOWED', 'Too many tries. Wait a minute and try again.');
        throw new OrderingError('NOT_ALLOWED', 'That email or password is not right.');
      }
    },
    async signOut() {
      await boot;
      await dbApi.authApi.signOut(dbApi.auth);
    },
  };

  async function onUser(next) {
    user = next ? { uid: next.uid, anonymous: next.isAnonymous, email: next.email ?? null } : null;
    stopAll();
    parts.sessions = {};
    parts.orders = {};
    parts.ordersBySession = {};
    parts.counters = {};
    publish();
    // Let the caller store this promise as `syncing` before listeners run, so synced() waits for this sign in.
    await null;
    authListeners.forEach((cb) => cb(user));
    if (!user) return;
    if (role === 'cashier' && !user.anonymous) await startCashierListeners();
    else if (role !== 'cashier') await startSettingsListener();
  }

  let syncing = Promise.resolve();
  let resolveAuthReady;
  const authSettled = new Promise((resolve) => {
    resolveAuthReady = resolve;
  });

  const boot = (async () => {
    try {
      const sdk = await loadSdk();
      const app = injectedSdk ? sdk.appInstance : sdk.app.initializeApp(firebaseConfig);
      const fs = sdk.fs;
      let db;
      try {
        db = injectedSdk
          ? sdk.db
          : fs.initializeFirestore(app, { localCache: fs.persistentLocalCache({ tabManager: fs.persistentMultipleTabManager() }) });
      } catch {
        db = fs.getFirestore(app);
      }
      const auth = injectedSdk ? sdk.authInstance : sdk.auth.getAuth(app);
      dbApi = { db, fs, auth, authApi: sdk.auth };
      await new Promise((resolve) => {
        let first = true;
        sdk.auth.onAuthStateChanged(auth, async (next) => {
          syncing = onUser(next).catch(() => {});
          await syncing;
          // A guest is not ready until the anonymous sign in below has produced a user.
          if (first && (next || role === 'cashier')) {
            first = false;
            resolve();
          }
        });
        if (role !== 'cashier') {
          // Guests need an identity so the rules know they are signed in. It is anonymous and carries no personal data.
          setTimeout(async () => {
            if (!auth.currentUser) {
              try {
                await sdk.auth.signInAnonymously(auth);
              } catch {
                setStatus('offline', 'unreachable');
                if (first) {
                  first = false;
                  resolve();
                }
              }
            }
          }, 0);
        }
      });
    } catch {
      setStatus('offline', 'unreachable');
    } finally {
      resolveAuthReady();
    }
  })();

  if (typeof globalThis.addEventListener === 'function') {
    globalThis.addEventListener('offline', () => setStatus('offline', 'unreachable'));
    globalThis.addEventListener('online', () => {
      if (status.mode === 'offline') setStatus('cloud');
    });
  }

  /* Commit */
  async function gatherBase(tx, action) {
    const base = cloneState(state);
    const readSession = async (id) => {
      if (typeof id !== 'string' || !id) return;
      const snap = await tx.get(sessionRef(id));
      if (snap.exists()) base.sessions[id] = withId(snap);
      else delete base.sessions[id];
    };
    const type = action?.type;
    if (typeof action?.sessionId === 'string') await readSession(action.sessionId);
    if (Number.isInteger(action?.table) && (type === 'JOIN_TABLE' || type === 'PLACE_ORDER')) {
      const pointer = await tx.get(tableRef(action.table));
      if (pointer.exists()) await readSession(pointer.data().sessionId);
    }
    if (type === 'PLACE_ORDER') {
      const day = dayKey(Date.now());
      const snap = await tx.get(counterRef(day));
      base.counters[day] = snap.exists() ? snap.data().n : 0;
    }
    if (typeof action?.orderId === 'string' && base.orders[action.orderId]) {
      const order = base.orders[action.orderId];
      const snap = await tx.get(orderRef(order.sessionId, order.id));
      if (snap.exists()) base.orders[order.id] = withId(snap);
      await readSession(order.sessionId);
    }
    if (type === 'SET_SETTINGS') {
      const main = await tx.get(ref('settings', 'main'));
      if (main.exists() && Number.isInteger(main.data().tableCount)) base.settings.tableCount = main.data().tableCount;
      if (role === 'cashier') {
        const pin = await tx.get(ref('settings', 'pin'));
        const d = pin.exists() ? pin.data() : null;
        base.settings.pin = d && d.salt && d.hash ? { salt: d.salt, hash: d.hash } : null;
      }
    }
    return base;
  }

  /** Every write needed to go from `base` to `next`: { kind: 'set' | 'delete', ref, data? }. */
  function diffOps(base, next) {
    const ops = [];
    for (const [id, session] of Object.entries(next.sessions)) {
      if (base.sessions[id] === session) continue;
      ops.push({ kind: 'set', ref: sessionRef(id), data: session });
      if (!base.sessions[id] && session.kind === 'table') ops.push({ kind: 'set', ref: tableRef(session.table), data: { sessionId: id } });
    }
    for (const id of Object.keys(base.sessions)) if (!next.sessions[id]) ops.push({ kind: 'delete', ref: sessionRef(id) });
    for (const [id, order] of Object.entries(next.orders)) {
      if (base.orders[id] !== order) ops.push({ kind: 'set', ref: orderRef(order.sessionId, id), data: order });
    }
    for (const [id, order] of Object.entries(base.orders)) if (!next.orders[id]) ops.push({ kind: 'delete', ref: orderRef(order.sessionId, id) });
    for (const [day, n] of Object.entries(next.counters)) if (base.counters[day] !== n) ops.push({ kind: 'set', ref: counterRef(day), data: { n } });
    for (const day of Object.keys(base.counters)) if (!(day in next.counters)) ops.push({ kind: 'delete', ref: counterRef(day) });
    if (next.settings.tableCount !== base.settings.tableCount) ops.push({ kind: 'set', ref: ref('settings', 'main'), data: { tableCount: next.settings.tableCount } });
    if (next.settings.pin !== base.settings.pin) {
      ops.push(next.settings.pin ? { kind: 'set', ref: ref('settings', 'pin'), data: next.settings.pin } : { kind: 'delete', ref: ref('settings', 'pin') });
    }
    return ops;
  }

  async function commitPrune(reducerFn) {
    const base = cloneState(state);
    const out = reducerFn(base);
    if (out.state === base) return out;
    const ops = diffOps(base, out.state);
    for (let i = 0; i < ops.length; i += BATCH_SIZE) {
      const batch = dbApi.fs.writeBatch(dbApi.db);
      for (const op of ops.slice(i, i + BATCH_SIZE)) {
        if (op.kind === 'set') batch.set(op.ref, op.data);
        else batch.delete(op.ref);
      }
      await batch.commit();
    }
    return out;
  }

  async function commit(reducerFn, action) {
    await boot;
    await authSettled;
    if (!dbApi || !user) throw SYNC_ERROR;
    try {
      if (action?.type === 'PRUNE') return await commitPrune(reducerFn);
      return await dbApi.fs.runTransaction(dbApi.db, async (tx) => {
        const base = await gatherBase(tx, action);
        const out = reducerFn(base);
        if (out.state === base) return out;
        for (const op of diffOps(base, out.state)) {
          if (op.kind === 'set') tx.set(op.ref, op.data);
          else tx.delete(op.ref);
        }
        return out;
      });
    } catch (error) {
      throw toSyncError(error);
    }
  }

  let readyPromise = null;
  /** Auth settled and the first data arrived, or a timeout passed. Never rejects. */
  function ready() {
    readyPromise ||= Promise.race([authSettled, new Promise((resolve) => setTimeout(resolve, READY_TIMEOUT_MS))]).then(() => undefined);
    return readyPromise;
  }

  return {
    load: () => state,
    commit,
    status: () => ({ ...status }),
    onChange(cb) {
      changeListeners.add(cb);
      return () => changeListeners.delete(cb);
    },
    onStatus(cb) {
      statusListeners.add(cb);
      return () => statusListeners.delete(cb);
    },
    ready,
    /** After a cashier signs in: resolves when the first sessions and orders have arrived. */
    synced: () => syncing,
    watchSession,
    auth: authApi,
    isCloud: true,
    close() {
      closed = true;
      stopAll();
      changeListeners.clear();
      statusListeners.clear();
      authListeners.clear();
    },
  };
}

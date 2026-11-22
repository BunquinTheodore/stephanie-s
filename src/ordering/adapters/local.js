// localStorage adapter. Syncs every tab and window of one browser on one device.
//
// Adapter interface (a server adapter must offer the same):
//   load()                 -> state                      synchronous, never throws, always a valid state
//   commit(reducerFn)      -> Promise<{ state, result }> reducerFn(state) returns { state, result } or throws.
//                             Runs one at a time, under navigator.locks when available, on the freshest stored data.
//   onChange(cb)           -> unsubscribe                cb(state) for changes made by OTHER tabs or windows
//   onStatus(cb)           -> unsubscribe                cb({ mode, reason }) when storage goes local or memory
//   status()               -> { mode: 'local' | 'memory', reason: null | 'quota' | 'unavailable' }
//   close()                                              detach listeners
//
// When storage is missing, blocked or full the adapter keeps working in memory and reports mode 'memory' so the
// UI can warn that orders will not survive a reload or reach other tabs. It tries storage again on the next commit.

import { CHANNEL_NAME, SCHEMA_VERSION, MAX_TABLES, MIN_TABLES, STORAGE_KEYS } from '../config.js';
import { initialState } from '../reducer.js';
import { OrderingError } from '../errors.js';

const SESSION_STATUSES = new Set(['open', 'paid']);
const SESSION_KINDS = new Set(['table', 'takeout']);
const ORDER_STATUSES = new Set(['placed', 'preparing', 'ready', 'served', 'cancelled']);

const isRecord = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isTime = (v) => typeof v === 'number' && Number.isFinite(v);
const validPin = (p) => isRecord(p) && typeof p.salt === 'string' && typeof p.hash === 'string' && p.salt !== '' && p.hash !== '';

function cleanMap(map, accept) {
  if (!isRecord(map)) return null;
  const out = {};
  for (const [id, value] of Object.entries(map)) if (isRecord(value) && value.id === id && accept(value)) out[id] = value;
  return out;
}

/** Returns a clean v1 state or null when the data is not usable. Bad single entries are dropped, not fatal. */
export function normalizeState(data) {
  if (!isRecord(data) || data.v !== SCHEMA_VERSION) return null;
  const { settings } = data;
  if (!isRecord(settings) || !Number.isInteger(settings.tableCount)) return null;
  if (settings.tableCount < MIN_TABLES || settings.tableCount > MAX_TABLES) return null;
  const hasPin = settings.pin !== undefined && settings.pin !== null;
  if (hasPin && !validPin(settings.pin)) return null;
  const pin = hasPin ? { salt: settings.pin.salt, hash: settings.pin.hash } : null;
  const sessions = cleanMap(
    data.sessions,
    (s) => SESSION_STATUSES.has(s.status) && SESSION_KINDS.has(s.kind) && isTime(s.openedAt) && (s.closedAt === null || isTime(s.closedAt)),
  );
  const orders = cleanMap(
    data.orders,
    (o) => typeof o.sessionId === 'string' && isTime(o.createdAt) && isTime(o.updatedAt) && ORDER_STATUSES.has(o.status) && Array.isArray(o.items) && Array.isArray(o.history),
  );
  if (!sessions || !orders || !isRecord(data.counters) || !Number.isInteger(data.version)) return null;
  const counters = Object.fromEntries(Object.entries(data.counters).filter(([, n]) => Number.isInteger(n)));
  return { v: SCHEMA_VERSION, settings: { tableCount: settings.tableCount, pin }, counters, sessions, orders, version: data.version };
}

const MAX_COMMIT_RETRIES = 6;
const DEFAULT_SETTLE_MS = 30;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const safeLocalStorage = () => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};

const failureReason = (error) =>
  error && (error.name === 'QuotaExceededError' || error.code === 22 || error.code === 1014 || /quota/i.test(error.message || ''))
    ? 'quota'
    : 'unavailable';

export function createLocalAdapter(options = {}) {
  const key = options.key ?? STORAGE_KEYS.state;
  const storage = options.storage === undefined ? safeLocalStorage() : options.storage;
  const channelFactory =
    options.channelFactory === undefined
      ? typeof globalThis.BroadcastChannel === 'function'
        ? (name) => new globalThis.BroadcastChannel(name)
        : null
      : options.channelFactory;
  const locks = options.locks === undefined ? (globalThis.navigator?.locks ?? null) : options.locks;
  const win =
    options.win === undefined ? (typeof globalThis.addEventListener === 'function' ? globalThis : null) : options.win;

  const settleMs = options.settleMs ?? DEFAULT_SETTLE_MS;
  const changeListeners = new Set();
  const statusListeners = new Set();
  let status = storage ? { mode: 'local', reason: null } : { mode: 'memory', reason: 'unavailable' };
  let memoryState = null;
  let cache = { raw: undefined, state: null };
  let queue = Promise.resolve();

  const setStatus = (mode, reason) => {
    if (status.mode === mode && status.reason === reason) return;
    status = { mode, reason };
    statusListeners.forEach((cb) => cb({ ...status }));
  };

  function readRaw() {
    if (!storage) return { ok: false };
    try {
      return { ok: true, raw: storage.getItem(key) };
    } catch (error) {
      setStatus('memory', failureReason(error));
      return { ok: false };
    }
  }

  function parse(raw) {
    try {
      return normalizeState(JSON.parse(raw));
    } catch {
      return null;
    }
  }

  function backUp(raw) {
    try {
      storage?.setItem(`${key}-backup`, raw);
    } catch {
      // The backup is a courtesy for debugging, never required.
    }
  }

  function load() {
    const read = readRaw();
    if (!read.ok) {
      memoryState ||= initialState();
      return memoryState;
    }
    if (status.mode === 'memory' && memoryState) return memoryState;
    if (cache.raw === read.raw && cache.state) return cache.state;
    if (read.raw === null) {
      cache = { raw: null, state: initialState() };
      return cache.state;
    }
    const parsed = parse(read.raw);
    if (!parsed) backUp(read.raw);
    cache = { raw: read.raw, state: parsed ?? initialState() };
    return cache.state;
  }

  const channel = (() => {
    if (!channelFactory) return null;
    try {
      return channelFactory(options.channelName ?? CHANNEL_NAME);
    } catch {
      return null;
    }
  })();

  function handleExternalSignal() {
    const read = readRaw();
    if (!read.ok || status.mode === 'memory' || read.raw === cache.raw) return;
    const state = read.raw === null ? initialState() : parse(read.raw);
    if (!state) return; // stale or foreign garbage: ignore, keep what we have
    cache = { raw: read.raw, state };
    changeListeners.forEach((cb) => cb(state));
  }

  if (channel) channel.onmessage = () => handleExternalSignal();
  const onStorageEvent = (event) => {
    if (event.key === null || event.key === key) handleExternalSignal();
  };
  if (win) win.addEventListener('storage', onStorageEvent);

  /** Returns the raw text that was stored, or null when the state only lives in memory. */
  function write(state) {
    const raw = JSON.stringify(state);
    if (!storage) {
      memoryState = state;
      return null;
    }
    try {
      storage.setItem(key, raw);
    } catch (error) {
      memoryState = state;
      setStatus('memory', failureReason(error));
      return null;
    }
    memoryState = null;
    cache = { raw, state };
    setStatus('local', null);
    try {
      channel?.postMessage({ key, version: state.version });
    } catch {
      // Other tabs still get the storage event.
    }
    return raw;
  }

  // A lock does not make localStorage reads fresh across pages (Chrome propagates writes lazily), so a page can
  // reduce on a stale state and overwrite another page's write. After writing we wait for the write to propagate and
  // read the key back. If another writer won, our change is gone: reload and run the reducer again on top of it.
  async function runCommit(reducerFn) {
    let lastRaw = null;
    let out = null;
    for (let attempt = 0; attempt <= MAX_COMMIT_RETRIES; attempt += 1) {
      cache = attempt === 0 ? cache : { raw: undefined, state: null };
      const current = load();
      out = reducerFn(current);
      if (out.state === current) return out;
      const raw = write(out.state);
      if (raw === null) return out;
      lastRaw = raw;
      await sleep(settleMs + (attempt > 0 ? Math.random() * settleMs : 0));
      const read = readRaw();
      if (!read.ok || read.raw === raw) return out;
    }
    const final = readRaw();
    if (final.ok && final.raw === lastRaw) return out;
    throw new OrderingError('STORAGE_CONFLICT', 'Another screen changed things at the same time. Please try again.');
  }

  function commit(reducerFn) {
    const task = () => (locks ? locks.request(`${key}:lock`, () => runCommit(reducerFn)) : runCommit(reducerFn));
    const promise = queue.then(task);
    queue = promise.catch(() => {});
    return promise;
  }

  load();

  return {
    load,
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
    handleExternalSignal,
    close() {
      changeListeners.clear();
      statusListeners.clear();
      if (channel) {
        channel.onmessage = null;
        channel.close?.();
      }
      win?.removeEventListener?.('storage', onStorageEvent);
    },
  };
}

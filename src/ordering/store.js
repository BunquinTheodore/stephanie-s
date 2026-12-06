// Store: one place the UI reads state from and sends actions to.
//
//   const store = createStore(createLocalAdapter());
//   store.getState()                  -> current state (treat as read only)
//   store.subscribe((state, info) => ...) -> unsubscribe. Called after every change, local or from another tab,
//                                        and when the storage mode changes. info = { storage: { mode, reason } }.
//                                        It is NOT called once on subscribe: read getState() for the first render.
//   await store.dispatch(action, env?) -> { state, result }. Rejects with an OrderingError (see reducer.js).
//   store.getStorageStatus()          -> { mode: 'local' | 'memory', reason }  show a warning when 'memory'
//   store.ready()                     -> Promise, resolves when the first data is in (instant for the local adapter)
//   store.adapter                     -> the adapter (cloud adapters add auth and watchSession)
//   store.destroy()                   -> stop listening to the adapter

import { reduce } from './reducer.js';

export function createStore(adapter, options = {}) {
  const onSubscriberError = options.onSubscriberError ?? ((error) => setTimeout(() => { throw error; }));
  const listeners = new Set();
  let state = adapter.load();

  const storageStatus = () => (typeof adapter.status === 'function' ? adapter.status() : { mode: 'local', reason: null });

  function notify() {
    const info = { storage: storageStatus() };
    for (const fn of [...listeners]) {
      try {
        fn(state, info);
      } catch (error) {
        onSubscriberError(error);
      }
    }
  }

  function apply(next) {
    if (next === state) return;
    state = next;
    notify();
  }

  const offChange = adapter.onChange((next) => apply(next));
  const offStatus = typeof adapter.onStatus === 'function' ? adapter.onStatus(() => notify()) : () => {};

  return {
    adapter,
    /** Resolves when the adapter is ready (signed in and first data in). Instant for the local adapter. */
    ready: () => (typeof adapter.ready === 'function' ? adapter.ready() : Promise.resolve()),
    getState: () => state,
    getStorageStatus: storageStatus,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    async dispatch(action, env) {
      const out = await adapter.commit((current) => reduce(current, action, env), action);
      apply(out.state);
      return out;
    },
    destroy() {
      offChange();
      offStatus();
      listeners.clear();
    },
  };
}

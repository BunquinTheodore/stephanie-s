// Customer portal controller: holds the device state (table, tab, cart), talks to the store and decides
// which view is on screen. Views are plain functions that receive this controller and return
// { el, refresh?, destroy?, focus? }.

import { getCatalog } from '../catalog.js';
import { createStore } from '../store.js';
import { createAdapter } from '../adapters/index.js';
import { friendlyMessage, isOrderingError } from '../errors.js';
import { keepsAttemptKey } from './attempt.js';
import { sessionOrders, tableNumbers } from '../selectors.js';
import { LOCAL_MODE_NOTICE } from '../config.js';
import { statusLabel } from '../orders.js';
import { h, mount, toast, confirmDialog } from '../ui/index.js';
import { cleanCart } from './cart.js';
import { loadDevice, newAttemptKey, saveDevice } from './device.js';
import { tableEntryView, closedView } from './entryViews.js';
import { doneView } from './doneView.js';
import { menuView } from './menuView.js';
import { openTabSheet } from './sheets.js';

const DESKTOP = '(min-width: 900px)';

/** The table number in the link (?table=4), or null. Anything else is reported as invalid. */
function readLinkTable() {
  const raw = new URLSearchParams(globalThis.location?.search ?? '').get('table');
  if (raw === null) return { table: null, invalid: false };
  const value = raw.trim();
  return /^\d{1,2}$/.test(value) && Number(value) > 0 ? { table: Number(value), invalid: false } : { table: null, invalid: true };
}

export function createController(root) {
  const store = createStore(createAdapter({ role: 'customer' }));
  const stored = loadDevice();
  const restored = cleanCart(stored.cart);
  let device = { ...stored, cart: restored.cart };

  const bannerSlot = h('div', { class: 'oc-banners' });
  const stage = h('div', { class: 'oc-stage' });
  const announcer = h('p', { class: 'o-vh', role: 'status', aria: { live: 'polite', atomic: 'true' } });
  mount(root, bannerSlot, stage, announcer);

  let current = null;
  let knownStatuses = new Map();
  let warnedStorage = false;

  const c = {
    store,
    view: 'table',
    notice: '',
    prefill: null,
    query: '',
    category: getCatalog().categories[0]?.key ?? '',
    placing: false,
    placeError: '',
    attemptKey: null,
    justPlaced: null,
    cartSheet: null,
    live: new Set(),
    sheets: new Set(),
    get device() {
      return device;
    },
    state: () => store.getState(),
    session: () => (device.sessionId ? (store.getState().sessions[device.sessionId] ?? null) : null),
    isDesktop: () => Boolean(globalThis.matchMedia?.(DESKTOP).matches),
    tables: () => tableNumbers(store.getState()),
    announce(message) {
      announcer.textContent = '';
      setTimeout(() => {
        announcer.textContent = message;
      }, 40);
    },
    patchDevice(patch) {
      device = { ...device, ...patch };
      if (!saveDevice(device) && !warnedStorage) {
        warnedStorage = true;
        toast('This browser is not saving your cart. It may be lost if you reload.', { kind: 'error', duration: 6000 });
      }
    },
    setCart(cart) {
      c.patchDevice({ cart });
      c.attemptKey = null;
      c.placeError = '';
      c.refreshLive();
    },
    setOrderNote(orderNote) {
      c.patchDevice({ orderNote });
      c.attemptKey = null;
    },
    setName(name) {
      c.patchDevice({ name });
      c.attemptKey = null;
    },
    refreshLive() {
      for (const part of [...c.live]) part.refresh();
      current?.refreshMeta?.();
    },
    dismissPlaced() {
      c.justPlaced = null;
      c.refreshLive();
    },
    go(view) {
      c.view = view;
      render();
    },

    /** Joins (or opens) the one tab for a table, then shows the menu. Throws OrderingError on failure. */
    async joinTable(table, name) {
      const { result } = await store.dispatch({ type: 'JOIN_TABLE', table });
      await store.adapter.watchSession?.(result.session.id);
      c.patchDevice({ table, sessionId: result.session.id, name });
      c.justPlaced = null;
      c.placeError = '';
      c.attemptKey = null;
      knownStatuses = snapshotStatuses();
      c.go(result.session.doneAt ? 'done' : 'menu');
    },

    /** Guest is finished: confirm, then mark the tab as done ordering so the cashier sees Ready to pay. */
    async finishOrdering() {
      const ok = await confirmDialog({
        title: 'Finish your order?',
        message: 'You can still reach the cashier for changes.',
        confirmLabel: 'Yes, I am done',
        cancelLabel: 'Keep ordering',
      });
      if (!ok) return;
      if (!(await c.runTab({ type: 'FINISH_ORDERING', sessionId: device.sessionId, by: device.name }))) return;
      c.cartSheet?.close();
      c.announce('Your order is finished. Please pay at the counter.');
      c.go('done');
    },

    async reopenOrdering() {
      if (!(await c.runTab({ type: 'REOPEN_ORDERING', sessionId: device.sessionId }))) return;
      c.go('menu');
    },

    /** Runs a tab action. Returns false after sending the guest to the right screen or showing the reason. */
    async runTab(action) {
      try {
        await store.dispatch(action);
        return true;
      } catch (error) {
        if (isOrderingError(error) && error.code === 'SESSION_CLOSED') c.go('closed');
        else if (isOrderingError(error) && error.code === 'SESSION_NOT_FOUND') c.tabLost();
        else toast(friendlyMessage(error), { kind: 'error', duration: 6000 });
        return false;
      }
    },

    async changeTable() {
      const ok = await confirmDialog({
        title: 'Change table?',
        message: 'Orders you already placed stay on this table. Your cart stays on this phone.',
        confirmLabel: 'Change table',
        cancelLabel: 'Stay here',
      });
      if (!ok) return;
      c.cartSheet?.close();
      c.patchDevice({ sessionId: null });
      c.prefill = null;
      c.go('table');
    },

    startNewOrder() {
      c.prefill = device.table;
      c.patchDevice({ sessionId: null });
      c.go('table');
    },

    /** The tab vanished (storage wiped): say so and go back to table entry. Nothing was paid. */
    tabLost() {
      c.cartSheet?.close();
      c.notice = 'Your table tab is no longer available. Please choose your table again.';
      c.prefill = device.table;
      c.patchDevice({ sessionId: null });
      c.go('table');
    },

    async placeOrder() {
      if (c.placing) return;
      const session = c.session();
      if (!session) {
        c.tabLost();
        return;
      }
      if (session.status !== 'open') {
        c.go('closed');
        return;
      }
      if (!device.cart.length) {
        c.placeError = 'Your cart is empty. Add something from the menu first.';
        c.refreshLive();
        return;
      }
      c.placing = true;
      c.placeError = '';
      c.attemptKey ||= newAttemptKey();
      c.refreshLive();
      try {
        const { result } = await store.dispatch({
          type: 'PLACE_ORDER',
          key: c.attemptKey,
          sessionId: device.sessionId,
          items: device.cart.map((l) => ({ itemId: l.itemId, qty: l.qty, note: l.note })),
          customerName: device.name,
          note: device.orderNote,
          source: 'customer',
        });
        c.placing = false;
        c.attemptKey = null;
        c.justPlaced = result.order.id;
        c.patchDevice({ cart: [], orderNote: '' });
        knownStatuses = snapshotStatuses();
        toast(`Order #${result.order.no} placed`, { kind: 'success' });
        c.announce(`Order number ${result.order.no} was placed.`);
        c.refreshLive();
        afterPlaced();
      } catch (error) {
        c.placing = false;
        if (isOrderingError(error) && error.code === 'SESSION_CLOSED') {
          c.go('closed');
          return;
        }
        if (isOrderingError(error) && error.code === 'SESSION_NOT_FOUND') {
          c.tabLost();
          return;
        }
        if (isOrderingError(error) && error.code === 'ORDERING_DONE') {
          c.go('done');
          return;
        }
        if (!keepsAttemptKey(error)) c.attemptKey = null;
        c.placeError = friendlyMessage(error);
        c.refreshLive();
      }
    },
  };

  function snapshotStatuses() {
    const map = new Map();
    if (device.sessionId) for (const o of sessionOrders(store.getState(), device.sessionId)) map.set(o.id, o.status);
    return map;
  }

  function announceStatusChanges() {
    const next = snapshotStatuses();
    for (const o of sessionOrders(store.getState(), device.sessionId)) {
      const before = knownStatuses.get(o.id);
      if (before && before !== o.status) {
        const text = `Order #${o.no} is now ${statusLabel(o.status, 'customer')}.`;
        c.announce(text);
        toast(text, { kind: o.status === 'cancelled' ? 'error' : 'success' });
      }
    }
    knownStatuses = next;
  }

  function afterPlaced() {
    if (c.isDesktop()) return;
    c.cartSheet?.close();
    openTabSheet(c);
  }

  function updateBanner(info) {
    const mode = (info?.storage ?? store.getStorageStatus()).mode;
    const memory = mode === 'memory';
    mount(
      bannerSlot,
      mode === 'local' || mode === 'memory' ? h('div', { class: 'o-banner oc-localmode', role: 'note' }, LOCAL_MODE_NOTICE) : null,
      mode === 'offline'
        ? h('div', { class: 'o-banner o-banner--warn oc-storage', role: 'alert' }, 'No connection to our cashier right now. Check your Wi-Fi or mobile data. You can keep browsing the menu.')
        : null,
      memory
        ? h(
            'div',
            { class: 'o-banner o-banner--warn oc-storage', role: 'alert' },
            'This browser is not saving data, so orders may not reach our cashier and may be lost on reload. Please let our staff know.',
          )
        : null,
    );
  }

  function render() {
    for (const sheet of [...c.sheets]) sheet.close();
    c.live.clear();
    current?.destroy?.();
    const views = { table: tableEntryView, menu: menuView, done: doneView, closed: closedView };
    current = views[c.view](c);
    mount(stage, current.el);
    c.notice = '';
    globalThis.scrollTo?.(0, 0);
    current.focus?.();
  }

  function onStore(state, info) {
    updateBanner(info);
    if (c.view === 'menu' || c.view === 'done') {
      const session = c.session();
      if (!session) {
        c.tabLost();
        return;
      }
      if (session.status === 'paid') {
        c.cartSheet?.close();
        c.go('closed');
        return;
      }
      // Another phone at the table finished or reopened the tab: follow it.
      const wanted = session.doneAt ? 'done' : 'menu';
      if (wanted !== c.view) {
        c.cartSheet?.close();
        c.go(wanted);
        return;
      }
      announceStatusChanges();
      if (c.view === 'done') current?.refresh?.(state);
      else c.refreshLive();
      return;
    }
    current?.refresh?.(state);
  }

  c.start = async function start() {
    updateBanner();
    if (device.sessionId) store.adapter.watchSession?.(device.sessionId);
    await store.ready();
    if (device.sessionId) await store.adapter.watchSession?.(device.sessionId);
    store.subscribe(onStore);
    const link = readLinkTable();
    const state = store.getState();
    const session = c.session();
    const sameTable = session && session.status === 'open' && session.table === device.table;
    if (restored.removed) toast('Some items are no longer on the menu and were removed from your cart.', { duration: 6000 });
    if (link.invalid) c.notice = 'That link does not match one of our tables. Please choose your table below.';

    if (sameTable && (link.table === null || link.table === device.table)) {
      knownStatuses = snapshotStatuses();
      c.go(session.doneAt ? 'done' : 'menu');
    } else if (session && session.status === 'paid' && link.table === null && !link.invalid) {
      c.go('closed');
    } else {
      c.prefill = link.table ?? (session ? null : device.table);
      if (c.prefill !== null && !tableNumbers(state).includes(c.prefill)) {
        c.notice = `Table ${c.prefill} is not on our floor plan. Please choose your table below.`;
        c.prefill = null;
      }
      c.go('table');
    }
  };

  return c;
}

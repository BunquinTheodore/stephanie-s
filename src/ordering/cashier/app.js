// Cashier app shell: PIN gate, header, navigation, live updates, sound, tab title badge and the four views.

import { createStore } from '../store.js';
import { createAdapter } from '../adapters/index.js';
import { STORAGE_KEYS, LOCAL_MODE_NOTICE } from '../config.js';
import { todaySummary } from '../selectors.js';
import { peso } from '../money.js';
import { h, mount, toast, beep, primeAudio, closeAllSheets } from '../ui/index.js';
import { loadPrefs, savePrefs, run } from './common.js';
import { renderGate } from './gate.js';
import { renderCloudGate } from './cloudGate.js';
import { createBoard } from './board.js';
import { createTables } from './tables.js';
import { createPos } from './pos.js';
import { createSettings } from './settings.js';
import { openTab } from './tab.js';
import { sessionLabel } from './common.js';

const UNLOCK_KEY = 'stf-cashier-unlocked-v1';
const VIEWS = [
  { key: 'orders', label: 'Orders', icon: '▤' },
  { key: 'tables', label: 'Tables', icon: '▦' },
  { key: 'pos', label: 'New order', icon: '+' },
  { key: 'settings', label: 'Settings', icon: '⚙' },
];
const TICK_MS = 15_000;
const PRUNE_MS = 60 * 60 * 1000;

const readUnlocked = () => {
  try {
    return globalThis.sessionStorage?.getItem(UNLOCK_KEY) === '1';
  } catch {
    return false;
  }
};
const writeUnlocked = (on) => {
  try {
    if (on) globalThis.sessionStorage?.setItem(UNLOCK_KEY, '1');
    else globalThis.sessionStorage?.removeItem(UNLOCK_KEY);
  } catch {
    /* Without session storage the board simply asks for the PIN again after a reload. */
  }
};

export function startCashier(root) {
  const store = createStore(createAdapter({ role: 'cashier' }), {
    onSubscriberError: () => toast('Something went wrong while updating the screen. Reload the page if it looks wrong.', { kind: 'error', duration: 6000 }),
  });
  const baseTitle = document.title;
  const prefs = loadPrefs(STORAGE_KEYS.cashier);
  const cloud = Boolean(store.adapter.isCloud);
  const cloudSignedIn = () => {
    const user = store.adapter.auth?.user();
    return Boolean(user && !user.anonymous);
  };
  let knownOrders = new Set(Object.keys(store.getState().orders));
  let unlocked = cloud ? false : readUnlocked() && Boolean(store.getState().settings.pin);
  let view = 'orders';
  let shell = null;
  let stopGate = () => {};

  const live = h('div', { class: 'o-vh', role: 'status', aria: { live: 'polite', atomic: 'true' } });
  document.body.append(live);
  const announce = (text) => {
    live.textContent = '';
    setTimeout(() => {
      live.textContent = text;
    }, 30);
  };

  const board = createBoard({ store, announce });
  const tables = createTables({
    onOpenTab: (session) => openTab({ store, sessionId: session.id, onAddOrder: goPos, announce }),
    onNewOrder: (opts) => goPos(opts),
  });
  const pos = createPos({ store, onPlaced: () => setView('orders') });
  const settings = createSettings({ store, announce });
  const viewNodes = { orders: board, tables, pos, settings };

  function goPos(opts) {
    pos.show(opts instanceof Object && opts.kind ? { session: opts } : opts);
    setView('pos');
  }

  /* Header and navigation */
  const stat = (label) => {
    const value = h('strong', { class: 'c-stat__v o-num' }, '0');
    return { value, node: h('div', { class: 'c-stat' }, h('span', { class: 'c-stat__l' }, label), value) };
  };
  const ordersStat = stat('Orders today');
  const salesStat = stat('Sales today');
  const liveEl = h('span', { class: 'o-live', role: 'status' }, 'Live');
  const soundBtn = h('button', { class: 'o-btn o-btn--ghost o-btn--sm c-sound', type: 'button', onClick: toggleSound });
  const lockBtn = h('button', { class: 'o-btn o-btn--ghost o-btn--sm', type: 'button', onClick: lock }, 'Lock');
  const orderBadge = h('span', { class: 'c-badge o-num', hidden: true }, '0');
  const navButtons = new Map();
  const nav = h(
    'nav',
    { class: 'c-nav o-noprint', aria: { label: 'Cashier sections' } },
    VIEWS.map((v) => {
      const btn = h(
        'button',
        { class: 'c-nav__btn', type: 'button', data: { view: v.key }, onClick: () => setView(v.key) },
        h('span', { class: 'c-nav__icon', aria: { hidden: 'true' } }, v.icon),
        h('span', { class: 'c-nav__label' }, v.label),
        v.key === 'orders' ? orderBadge : null,
      );
      navButtons.set(v.key, btn);
      return btn;
    }),
  );
  const banner = h('div', { class: 'o-banner o-banner--warn c-banner', role: 'alert', hidden: true });
  const localNote = cloud ? null : h('div', { class: 'o-banner c-banner c-localmode', role: 'note' }, LOCAL_MODE_NOTICE);
  const main = h('main', { class: 'c-main', id: 'c-main', tabindex: '-1' }, ...VIEWS.map((v) => h('div', { class: 'c-view', data: { view: v.key }, hidden: v.key !== view }, viewNodes[v.key].el)));
  const header = h(
    'header',
    { class: 'c-head o-noprint' },
    h('div', { class: 'c-head__brand' }, h('p', { class: 'o-eyebrow' }, "STEFANIE'S"), h('h1', { class: 'c-head__title' }, 'Cashier')),
    h('div', { class: 'c-head__stats' }, ordersStat.node, salesStat.node, liveEl),
    h('div', { class: 'c-head__tools o-row' }, soundBtn, lockBtn),
  );
  shell = h('div', { class: 'c-shell' }, h('div', { class: 'c-top o-noprint' }, h('a', { class: 'o-vh', href: '#c-main' }, 'Skip to content'), header, nav), localNote, banner, main);

  /* Behaviour */
  function renderSound() {
    soundBtn.textContent = prefs.sound ? 'Sound on' : 'Sound off';
    soundBtn.setAttribute('aria-pressed', String(prefs.sound));
  }
  async function toggleSound() {
    prefs.sound = !prefs.sound;
    savePrefs(STORAGE_KEYS.cashier, prefs);
    renderSound();
    if (prefs.sound) {
      const ok = await primeAudio();
      if (ok) beep();
      else toast('This browser blocked sound. Tap the button again after touching the page.', { kind: 'error' });
    }
  }
  async function lock() {
    writeUnlocked(false);
    unlocked = false;
    closeAllSheets();
    if (cloud) {
      try {
        await store.adapter.auth.signOut();
      } catch {
        toast('Could not sign out. Check the connection and press Lock again.', { kind: 'error' });
      }
    }
    render();
  }

  function setView(next) {
    if (!viewNodes[next]) return;
    view = next;
    if (globalThis.location.hash !== `#${next}`) history.replaceState(null, '', `#${next}`);
    for (const node of main.children) node.hidden = node.dataset.view !== view;
    for (const [key, btn] of navButtons) {
      if (key === view) btn.setAttribute('aria-current', 'page');
      else btn.removeAttribute('aria-current');
    }
    refreshView(store.getState(), view === 'orders' ? takePendingNew() : undefined);
    if (shell?.isConnected) window.scrollTo({ top: 0 });
  }

  // New order ids that arrived while another view was showing; the Orders view flashes them when it appears.
  const pendingNew = new Set();
  function takePendingNew() {
    const ids = new Set(pendingNew);
    pendingNew.clear();
    return ids;
  }

  function refreshView(state, newIds) {
    if (view === 'orders') board.update(state, new Set([...(newIds ?? []), ...takePendingNew()]));
    else if (view === 'tables') tables.update(state);
    else if (view === 'settings') settings.update(state);
    else pos.onState();
  }

  function chrome(state) {
    const sum = todaySummary(state);
    ordersStat.value.textContent = String(sum.orders);
    salesStat.value.textContent = peso(sum.sales);
    const fresh = Object.values(state.orders).filter((o) => o.status === 'placed').length;
    orderBadge.hidden = fresh === 0;
    orderBadge.textContent = String(fresh);
    orderBadge.setAttribute('aria-label', `${fresh} new`);
    document.title = fresh > 0 ? `(${fresh}) Orders | ${baseTitle}` : baseTitle;
    const mode = store.getStorageStatus().mode;
    const memory = mode === 'memory';
    const offline = mode === 'offline';
    liveEl.dataset.state = memory || offline ? 'off' : 'on';
    liveEl.textContent = memory ? 'Not saving' : offline ? 'Offline' : 'Live';
    banner.hidden = !(memory || offline);
    banner.textContent = memory
      ? 'This browser is blocking storage. Orders will not survive a reload and will not reach other tabs. Allow site data, then reload.'
      : offline
        ? 'No connection. New guest orders will not appear until the internet is back. Changes you make now are not saved.'
        : '';
  }

  /** Orders that appeared since the last change: flash them, announce them and beep for guest orders. */
  function detectNew(state) {
    const fresh = Object.values(state.orders).filter((o) => !knownOrders.has(o.id));
    for (const order of fresh) knownOrders.add(order.id);
    if (fresh.length === 0) return new Set();
    const guest = fresh.filter((o) => o.source === 'customer');
    if (guest.length) {
      announce(`New order ${guest.map((o) => `#${o.no} for ${sessionLabel(state.sessions[o.sessionId])}`).join(', ')}.`);
      if (prefs.sound) beep();
    }
    return new Set(fresh.map((o) => o.id));
  }

  function onChange(state) {
    const newIds = detectNew(state);
    if (!unlocked) {
      document.title = baseTitle;
      const count = Object.values(state.orders).filter((o) => o.status === 'placed').length;
      if (count) document.title = `(${count}) Orders | ${baseTitle}`;
      return;
    }
    chrome(state);
    if (view !== 'orders') for (const id of newIds) pendingNew.add(id);
    refreshView(state, newIds);
  }

  function render() {
    stopGate();
    if (!unlocked) {
      shell.remove();
      const prime = () => (prefs.sound ? primeAudio() : Promise.resolve(false));
      // In cloud mode the screen unlocks from the auth listener below, once Firebase confirms the sign in.
      stopGate = cloud
        ? renderCloudGate({ root, auth: store.adapter.auth, prime, onUnlock: () => {} })
        : renderGate({
            root,
            store,
            prime,
            onUnlock: () => {
              unlocked = true;
              writeUnlocked(true);
              render();
            },
          });
      onChange(store.getState());
      return;
    }
    mount(root, shell);
    renderSound();
    const state = store.getState();
    chrome(state);
    settings.update(state);
    tables.update(state);
    setView(view);
    main.focus({ preventScroll: true });
  }

  // The phone nav grows with the text size, so the POS bar and page padding follow its real height.
  if (typeof ResizeObserver === 'function') {
    new ResizeObserver(() => {
      const fixed = globalThis.getComputedStyle(nav).position === 'fixed';
      if (fixed && nav.offsetHeight > 0) document.documentElement.style.setProperty('--c-nav-h', `${nav.offsetHeight}px`);
      else document.documentElement.style.removeProperty('--c-nav-h');
    }).observe(nav);
  }

  store.subscribe((state) => onChange(state));
  globalThis.addEventListener('hashchange', () => {
    const key = globalThis.location.hash.slice(1);
    if (unlocked && viewNodes[key] && key !== view) setView(key);
  });
  setInterval(() => {
    if (!unlocked) return;
    board.tick();
    const state = store.getState();
    chrome(state);
    if (view === 'tables') tables.update(state);
  }, TICK_MS);

  const prune = () => (unlocked ? run(store, { type: 'PRUNE' }).catch(() => null) : null);
  setInterval(prune, PRUNE_MS);

  const start = globalThis.location.hash.slice(1);
  if (viewNodes[start]) view = start;

  if (!cloud) {
    prune();
    render();
    return store;
  }

  // Cloud: wait for Firebase to say who is signed in, then follow every sign in and sign out.
  const loading = h('p', { class: 'o-muted', role: 'status', style: 'padding:2rem;text-align:center' }, 'Connecting...');
  mount(root, loading);
  store.ready().then(() => {
    const follow = async () => {
      const signedIn = cloudSignedIn();
      if (signedIn && !unlocked) {
        await store.adapter.synced();
        knownOrders = new Set(Object.keys(store.getState().orders));
        unlocked = true;
        writeUnlocked(true);
        render();
        prune();
      } else if (!signedIn && (unlocked || !shell.isConnected)) {
        unlocked = false;
        closeAllSheets();
        render();
      }
    };
    store.adapter.auth.onChange(follow);
    follow();
    if (!cloudSignedIn()) render();
  });
  return store;
}

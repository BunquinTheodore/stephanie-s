// Small helpers shared by the cashier views.

import { friendlyMessage } from '../errors.js';
import { toast } from '../ui/index.js';
import { statusLabel } from '../orders.js';
import { h } from '../ui/index.js';

/** Run a store action. Returns the reducer result, or null after showing a friendly error toast. */
export async function run(store, action, env) {
  try {
    const { result } = await store.dispatch(action, env);
    return result ?? {};
  } catch (error) {
    toast(friendlyMessage(error), { kind: 'error', duration: 6000 });
    return null;
  }
}

/** Fresh idempotency key for one order placement attempt. */
export const newKey = () => `c_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;

export const sessionLabel = (session) => (session ? session.label || (session.table ? `Table ${session.table}` : 'Takeout') : 'Unknown');

/** Title for a tab: takeout tabs show the first guest name, for example "Takeout, Ana #11". */
export function sessionTitle(state, session) {
  if (!session) return 'Unknown';
  if (session.kind !== 'takeout') return sessionLabel(session);
  const named = Object.values(state.orders)
    .filter((o) => o.sessionId === session.id && o.customerName)
    .sort((a, b) => a.createdAt - b.createdAt)[0];
  if (!named) return sessionLabel(session);
  const number = /#\d+/.exec(session.label ?? '');
  return `Takeout, ${named.customerName}${number ? ` ${number[0]}` : ''}`;
}

/** Status pill: the label text is always inside, the shape comes from CSS. */
export const pill = (status) => h('span', { class: 'o-pill', data: { status } }, statusLabel(status, 'cashier'));

/** Quantity times name lines of an order, safe text only. */
export function orderLines(order) {
  return h(
    'ul',
    { class: 'c-lines' },
    order.items.map((line) =>
      h(
        'li',
        null,
        h('span', { class: 'c-lines__qty o-num' }, `${line.qty} \u00d7`),
        h('span', { class: 'c-lines__name o-wrapword' }, line.name, line.note ? h('em', { class: 'c-lines__note' }, ` ${line.note}`) : null),
      ),
    ),
  );
}

export function loadPrefs(key) {
  try {
    const raw = globalThis.localStorage?.getItem(key);
    const parsed = raw ? JSON.parse(raw) : {};
    return { sound: parsed.sound !== false };
  } catch {
    return { sound: true };
  }
}

export function savePrefs(key, prefs) {
  try {
    globalThis.localStorage?.setItem(key, JSON.stringify(prefs));
  } catch {
    /* A full or blocked storage only means the preference is not remembered. */
  }
}

/** Print a prepared node through the print only container, then clean up. */
export function printNode(node) {
  const host = h('div', { class: 'c-print', aria: { hidden: 'true' } }, node);
  document.body.appendChild(host);
  document.body.classList.add('is-printing');
  const done = () => {
    document.body.classList.remove('is-printing');
    host.remove();
    window.removeEventListener('afterprint', done);
  };
  window.addEventListener('afterprint', done);
  try {
    window.print();
  } finally {
    // Some browsers never fire afterprint when the dialog is blocked, so clean up after a while too.
    setTimeout(done, 60_000);
  }
}

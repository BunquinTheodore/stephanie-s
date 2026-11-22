// Orders board: New, Preparing, Ready, Served. Wide screens show four columns, phones one column with chips.
// Cards are kept in a cache and reconciled by order id, so a new order slides in without rebuilding the
// others: scroll position and focus stay where they are.

import { h, confirmDialog, relativeTime, ageMinutes, clockTime } from '../ui/index.js';
import { peso } from '../money.js';
import { NEXT_STATUS, statusLabel, orderTotal, dayKey } from '../orders.js';
import { run, sessionLabel, pill, orderLines } from './common.js';

const COLUMNS = [
  { status: 'placed', title: 'New', empty: 'No new orders.' },
  { status: 'preparing', title: 'Preparing', empty: 'Nothing is being prepared.' },
  { status: 'ready', title: 'Ready', empty: 'Nothing is waiting to be served.' },
  { status: 'served', title: 'Served', empty: 'Nothing served yet today.' },
];
const ACTION_LABEL = { placed: 'Start preparing', preparing: 'Mark ready', ready: 'Mark served' };
const SERVED_LIMIT = 12;
const LATE_MINUTES = 10;

export function createBoard({ store, announce }) {
  const cache = new Map();
  let filter = 'placed';

  const lists = new Map();
  const counts = new Map();
  const chips = new Map();

  const root = h('section', { class: 'c-board', aria: { label: 'Orders board' } });
  const chipRow = h(
    'div',
    { class: 'o-chips c-board__chips', role: 'group', aria: { label: 'Show orders' } },
    COLUMNS.map((c) => {
      const count = h('span', { class: 'c-count o-num' }, '0');
      const chip = h('button', { class: 'o-chip', type: 'button', aria: { pressed: String(c.status === filter) }, onClick: () => setFilter(c.status) }, c.title, count);
      chips.set(c.status, chip);
      counts.set(c.status, [count]);
      return chip;
    }),
  );
  const columns = h('div', { class: 'c-board__cols' });
  for (const c of COLUMNS) {
    const list = h('ul', { class: 'c-col__list', aria: { label: `${c.title} orders` } });
    const empty = h('p', { class: 'c-col__empty o-muted o-small' }, c.empty);
    const count = h('span', { class: 'c-count o-num' }, '0');
    counts.get(c.status).push(count);
    lists.set(c.status, { list, empty });
    columns.append(
      h(
        'section',
        { class: 'c-col', data: { status: c.status, active: String(c.status === filter) } },
        h('header', { class: 'c-col__head' }, h('h2', { class: 'c-col__title' }, c.title), count),
        list,
        empty,
      ),
    );
  }
  root.append(chipRow, columns);

  function setFilter(status) {
    filter = status;
    for (const [key, chip] of chips) chip.setAttribute('aria-pressed', String(key === status));
    for (const col of columns.children) col.dataset.active = String(col.dataset.status === status);
  }

  async function advance(order) {
    const next = NEXT_STATUS[order.status];
    if (!next) return;
    const result = await run(store, { type: 'SET_ORDER_STATUS', orderId: order.id, status: next });
    if (result) {
      // The store already re rendered before this line, so focus the moved card now.
      cache.get(order.id)?.el.focus({ preventScroll: true });
      announce(`Order ${order.no} is now ${statusLabel(next, 'cashier')}.`);
    }
  }

  async function cancel(order, session) {
    const ok = await confirmDialog({
      title: `Cancel order #${order.no}?`,
      message: `${sessionLabel(session)}, ${peso(orderTotal(order.items))}. It will be removed from the bill.`,
      confirmLabel: 'Cancel order',
      cancelLabel: 'Keep order',
      danger: true,
    });
    if (!ok) return;
    const result = await run(store, { type: 'CANCEL_ORDER', orderId: order.id });
    if (result) announce(`Order ${order.no} cancelled.`);
  }

  function buildCard(order, session) {
    const age = h('span', { class: 'c-card__age o-small', data: { ts: order.createdAt, status: order.status } });
    const actions = [];
    if (NEXT_STATUS[order.status]) {
      actions.push(h('button', { class: 'o-btn o-btn--solid o-btn--sm c-card__primary', type: 'button', onClick: () => advance(order) }, ACTION_LABEL[order.status]));
    }
    if (session?.status === 'open' && (order.status === 'placed' || order.status === 'preparing' || order.status === 'ready')) {
      actions.push(h('button', { class: 'o-btn o-btn--danger o-btn--sm', type: 'button', onClick: () => cancel(order, session) }, 'Cancel'));
    }
    return h(
      'li',
      {
        class: 'c-card o-card',
        tabindex: '-1',
        data: { id: order.id, source: order.source },
        aria: { label: `Order ${order.no}, ${sessionLabel(session)}, ${statusLabel(order.status, 'cashier')}` },
      },
      h('div', { class: 'c-card__top' }, h('span', { class: 'c-card__no o-num' }, `#${order.no}`), h('span', { class: 'c-card__table o-wrapword' }, sessionLabel(session)), pill(order.status)),
      h('div', { class: 'o-spread c-card__meta o-muted o-small' }, h('span', null, `${order.source === 'cashier' ? 'Counter' : 'Guest'} at ${clockTime(order.createdAt)}`), age),
      orderLines(order),
      order.note ? h('p', { class: 'c-card__note o-wrapword' }, h('strong', null, 'Note '), order.note) : null,
      order.customerName ? h('p', { class: 'o-small o-muted o-wrapword' }, `For ${order.customerName}`) : null,
      h('div', { class: 'c-card__foot' }, h('strong', { class: 'o-num' }, peso(orderTotal(order.items))), h('div', { class: 'o-row o-row--wrap c-card__actions' }, actions)),
    );
  }

  const signature = (order, session) => `${order.status}|${order.updatedAt}|${session?.status}|${session?.label}`;

  function columnOrders(state, status) {
    const all = Object.values(state.orders).filter((o) => o.status === status);
    if (status === 'served') {
      const today = dayKey(Date.now());
      return all
        .filter((o) => dayKey(o.updatedAt) === today)
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, SERVED_LIMIT);
    }
    return all.sort((a, b) => a.createdAt - b.createdAt || a.no - b.no);
  }

  /** newIds: order ids that just arrived, they flash once. */
  function update(state, newIds = new Set()) {
    const seen = new Set();
    for (const col of COLUMNS) {
      const { list, empty } = lists.get(col.status);
      const orders = columnOrders(state, col.status);
      orders.forEach((order, index) => {
        seen.add(order.id);
        const session = state.sessions[order.sessionId];
        const sig = signature(order, session);
        let entry = cache.get(order.id);
        if (!entry || entry.sig !== sig) {
          const el = buildCard(order, session);
          if (newIds.has(order.id)) el.classList.add('o-flash');
          if (entry?.el.isConnected) entry.el.remove();
          entry = { el, sig };
          cache.set(order.id, entry);
        }
        if (list.children[index] !== entry.el) list.insertBefore(entry.el, list.children[index] ?? null);
      });
      while (list.children.length > orders.length) list.lastElementChild.remove();
      empty.hidden = orders.length > 0;
      for (const node of counts.get(col.status)) node.textContent = String(orders.length);
    }
    for (const [id, entry] of cache) {
      if (!seen.has(id)) {
        entry.el.remove();
        cache.delete(id);
      }
    }
    tick();
  }

  /** Refresh the "3 min ago" labels without touching the rest of the card. */
  function tick() {
    const now = Date.now();
    for (const el of root.querySelectorAll('.c-card__age')) {
      const ts = Number(el.dataset.ts);
      const late = el.dataset.status === 'placed' && ageMinutes(ts, now) >= LATE_MINUTES;
      el.textContent = late ? `Waiting ${relativeTime(ts, now).replace(' ago', '')}` : relativeTime(ts, now);
      el.classList.toggle('is-late', late);
    }
  }

  return { el: root, update, tick, setFilter };
}

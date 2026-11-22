// My table: every round on the tab with a live tracker and the running total.

import { statusLabel } from '../orders.js';
import { peso } from '../money.js';
import { sessionOrders, sessionTotal } from '../selectors.js';
import { clockTime, h } from '../ui/index.js';
import { canFinish, doneButton } from './doneButton.js';

const STEPS = ['placed', 'preparing', 'ready', 'served'];

function tracker(order) {
  const at = STEPS.indexOf(order.status);
  return h(
    'ol',
    { class: 'oc-track', aria: { label: `Progress of order ${order.no}` } },
    STEPS.map((step, i) => {
      const state = i < at || order.status === 'served' ? 'done' : i === at ? 'current' : 'todo';
      return h('li', { class: 'oc-track__step', data: { state }, aria: { current: state === 'current' ? 'step' : undefined } }, statusLabel(step, 'customer'));
    }),
  );
}

function orderCard(order, highlight) {
  const cancelled = order.status === 'cancelled';
  return h(
    'li',
    { class: ['oc-round', highlight && 'o-flash'], data: { order: order.id } },
    h(
      'div',
      { class: 'o-spread oc-round__head' },
      h('div', null, h('p', { class: 'oc-round__no' }, `Order #${order.no}`), h('p', { class: 'o-small o-muted o-wrapword' }, `${clockTime(order.createdAt)}${order.customerName ? ` for ${order.customerName}` : ''}`)),
      h('span', { class: 'o-pill', data: { status: order.status } }, statusLabel(order.status, 'customer')),
    ),
    cancelled ? h('p', { class: 'o-small o-muted' }, 'This order was cancelled. It is not counted in your total. Please ask our staff if you have questions.') : tracker(order),
    h(
      'ul',
      { class: 'oc-round__items' },
      order.items.map((l) =>
        h(
          'li',
          { class: 'o-spread oc-round__item' },
          h('span', { class: 'o-wrapword' }, `${l.qty} x ${l.name}`, l.note ? h('span', { class: 'o-muted o-small oc-round__note' }, ` (${l.note})`) : null),
          h('span', { class: 'o-num o-muted' }, peso(l.price * l.qty)),
        ),
      ),
    ),
    order.note ? h('p', { class: 'o-small o-muted o-wrapword' }, `Note: ${order.note}`) : null,
  );
}

export function tabPanel(c, { titled = true } = {}) {
  const body = h('div', { class: 'oc-tab__body' });

  function paint() {
    const state = c.state();
    const session = c.session();
    if (!session) return;
    const orders = sessionOrders(state, session.id).slice().reverse();
    const placed = orders.find((o) => o.id === c.justPlaced);
    const parts = [
      placed
        ? h(
            'div',
            { class: 'o-banner oc-sent', role: 'status' },
            h('span', { class: 'o-grow' }, `Thank you. Order #${placed.no} is placed for Table ${session.table}. The cashier sees it once it reaches their screen.`),
            h('button', { class: 'oc-link', type: 'button', onClick: () => c.dismissPlaced() }, 'Got it'),
          )
        : null,
      orders.length
        ? h('ul', { class: 'oc-rounds' }, orders.map((o) => orderCard(o, o.id === c.justPlaced)))
        : h('p', { class: 'o-empty oc-tab__empty' }, 'No orders yet. Once you place an order, it shows here and updates as we prepare it.'),
      h('div', { class: 'o-spread oc-total' }, h('span', null, 'Running total'), h('strong', { class: 'o-num oc-total__value' }, peso(sessionTotal(state, session.id)))),
      h('p', { class: 'o-hint' }, 'Pay at the counter when you are done. Cancelled orders are not counted.'),
      canFinish(c) ? doneButton(c, { block: true }) : null,
      h('button', { class: 'o-btn o-btn--ghost o-btn--sm', type: 'button', onClick: () => c.changeTable() }, 'Change table'),
    ];
    body.replaceChildren(...parts.filter(Boolean));
  }

  paint();
  const session = c.session();
  const el = h(
    'section',
    { class: ['oc-panel', titled ? 'o-card' : 'oc-panel--flat'], aria: { label: titled ? undefined : 'My table' } },
    titled
      ? h('div', { class: 'o-spread oc-panel__head' }, h('h2', { class: 'oc-panel__title' }, 'My table'), h('span', { class: 'o-eyebrow' }, session ? `Table ${session.table}` : ''))
      : null,
    body,
  );
  return { el, refresh: paint };
}

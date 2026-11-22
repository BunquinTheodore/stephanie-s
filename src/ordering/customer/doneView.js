// The final screen after the guest taps Done ordering: a thank you, the order summary and where to pay.
// It stays live, so a status change or a round added by another phone at the table shows up here.

import { peso } from '../money.js';
import { statusLabel } from '../orders.js';
import { sessionOrders, sessionTotal } from '../selectors.js';
import { h } from '../ui/index.js';

const logo = () => h('img', { class: 'oc-logo', src: '/brand/logo-white.svg', alt: "Stefanie's Bar and Restaurant", width: 112, height: 68 });

function summaryOrder(order) {
  return h(
    'li',
    { class: 'oc-done__order', data: { order: order.id } },
    h('div', { class: 'o-spread' }, h('strong', null, `Order #${order.no}`), h('span', { class: 'o-pill', data: { status: order.status } }, statusLabel(order.status, 'customer'))),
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
  );
}

export function doneView(c) {
  const heading = h('h1', { class: 'o-title oc-entry__title', tabindex: '-1', id: 'oc-done-title' }, 'Thank you');
  const lead = h('p', { class: 'oc-done__pay' });
  const list = h('ul', { class: 'oc-done__orders' });
  const total = h('strong', { class: 'o-num oc-total__value' });
  const table = h('p', { class: 'o-eyebrow' });

  function paint() {
    const session = c.session();
    if (!session) return;
    const orders = sessionOrders(c.state(), session.id).filter((o) => o.status !== 'cancelled');
    table.textContent = `TABLE ${session.table}`;
    lead.textContent = `Please pay at the counter. A staff member will bring your orders to Table ${session.table}.`;
    list.replaceChildren(...orders.map(summaryOrder));
    total.textContent = peso(sessionTotal(c.state(), session.id));
  }
  paint();

  const el = h(
    'section',
    { class: 'oc-entry', aria: { labelledby: 'oc-done-title' } },
    h(
      'div',
      { class: 'oc-entry__card o-card oc-done' },
      logo(),
      h('p', { class: 'o-eyebrow' }, 'ORDER FINISHED'),
      heading,
      table,
      lead,
      list,
      h('div', { class: 'o-spread oc-total' }, h('span', null, 'Total to pay'), total),
      h('p', { class: 'o-hint' }, 'Need a change? You can still reach the cashier. Forgot something? Tap Order more.'),
      h('button', { class: 'o-btn o-btn--solid o-btn--lg o-btn--block oc-entry__cta', type: 'button', onClick: () => c.reopenOrdering() }, 'Order more'),
    ),
  );
  return { el, focus: () => heading.focus({ preventScroll: true }), refresh: paint };
}

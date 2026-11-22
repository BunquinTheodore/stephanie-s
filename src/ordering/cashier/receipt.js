// Printable receipt for a closed (or open) tab. Printed black on white through the print only container.

import { h } from '../ui/index.js';
import { site } from '../../data/site.js';
import { peso } from '../money.js';
import { lineTotal } from '../orders.js';
import { sessionOrders, sessionTotal } from '../selectors.js';
import { clockTime } from '../ui/index.js';
import { sessionLabel, printNode } from './common.js';

const MANILA_OFFSET_MS = 8 * 60 * 60 * 1000;

function dateText(ts) {
  const d = new Date(ts + MANILA_OFFSET_MS);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${months[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()} ${clockTime(ts)}`;
}

export function buildReceipt(state, session) {
  const orders = sessionOrders(state, session.id).filter((o) => o.status !== 'cancelled');
  const total = sessionTotal(state, session.id);
  const pay = session.payment;
  const rows = orders.flatMap((order) => [
    h('p', { class: 'c-receipt__round' }, `Order #${order.no}`, order.customerName ? ` for ${order.customerName}` : ''),
    ...order.items.map((line) =>
      h(
        'div',
        { class: 'c-receipt__line' },
        h('span', null, `${line.qty} × ${line.name}`),
        h('span', null, peso(lineTotal(line))),
      ),
    ),
  ]);
  return h(
    'div',
    { class: 'c-receipt' },
    h('h1', { class: 'c-receipt__name' }, site.name),
    h('p', { class: 'c-receipt__small' }, site.address.full),
    h('p', { class: 'c-receipt__small' }, `${sessionLabel(session)}, ${dateText(pay?.paidAt ?? Date.now())}`),
    h('hr'),
    ...rows,
    h('hr'),
    h('div', { class: 'c-receipt__line c-receipt__total' }, h('span', null, 'Total'), h('span', null, peso(total))),
    pay?.method ? h('div', { class: 'c-receipt__line' }, h('span', null, 'Paid by'), h('span', null, pay.method)) : null,
    pay?.tendered != null ? h('div', { class: 'c-receipt__line' }, h('span', null, 'Cash'), h('span', null, peso(pay.tendered))) : null,
    pay?.change != null ? h('div', { class: 'c-receipt__line' }, h('span', null, 'Change'), h('span', null, peso(pay.change))) : null,
    h('hr'),
    h('p', { class: 'c-receipt__small c-receipt__center' }, 'Thank you for dining with us.'),
    h('p', { class: 'c-receipt__small c-receipt__center' }, 'This is a bill summary, not an official receipt.'),
  );
}

export const printReceipt = (state, session) => printNode(buildReceipt(state, session));

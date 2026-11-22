// Tables view: every table is Free, Open or Ready to pay (the guest tapped Done ordering). Open tables show the
// running total and the number of rounds.

import { h, mount, relativeTime } from '../ui/index.js';
import { sessionTitle } from './common.js';
import { peso } from '../money.js';
import { openSessionForTable, openSessions, sessionOrders, sessionTotal, tableNumbers } from '../selectors.js';

export function createTables({ onOpenTab, onNewOrder }) {
  const root = h('section', { class: 'c-tables', aria: { label: 'Tables' } });

  function tile(state, session, label, free) {
    const orders = session ? sessionOrders(state, session.id).filter((o) => o.status !== 'cancelled') : [];
    const total = session ? sessionTotal(state, session.id) : 0;
    const ready = Boolean(session?.doneAt);
    const state_ = free ? 'Free' : ready ? 'Ready to pay' : 'Open';
    return h(
      'button',
      {
        class: ['c-table', 'o-card', free && 'is-free', ready && 'is-ready'],
        type: 'button',
        data: { state: free ? 'free' : ready ? 'ready' : 'open', key: label },
        aria: { label: free ? `${label}, free. Start an order.` : `${label}, ${ready ? 'ready to pay' : 'open tab'}, ${peso(total)}, ${orders.length} ${orders.length === 1 ? 'round' : 'rounds'}` },
        onClick: () => (free ? onNewOrder({ table: Number(label.replace(/\D/g, '')) }) : onOpenTab(session)),
      },
      h('span', { class: 'c-table__name' }, label),
      h('span', { class: 'o-pill c-table__state', data: { status: free ? 'placed' : ready ? 'ready' : 'preparing' } }, state_),
      free
        ? h('span', { class: 'c-table__hint o-muted o-small' }, 'Tap to order')
        : h('span', { class: 'c-table__sum' }, h('strong', { class: 'o-num' }, peso(total)), h('span', { class: 'o-muted o-small' }, `${orders.length} ${orders.length === 1 ? 'round' : 'rounds'}, ${relativeTime(session.openedAt)}`)),
    );
  }

  function update(state) {
    const numbers = tableNumbers(state);
    const takeouts = openSessions(state)
      .filter((s) => s.kind === 'takeout')
      .sort((a, b) => a.openedAt - b.openedAt);
    const tableSessions = numbers.map((n) => openSessionForTable(state, n));
    const openCount = tableSessions.filter(Boolean).length;
    const readyCount = [...tableSessions, ...takeouts].filter((s) => s?.doneAt).length;
    const keep = root.contains(document.activeElement) ? document.activeElement.dataset.key : null;
    mount(
      root,
      h('div', { class: 'c-section-head' }, h('h2', { class: 'o-title o-title--sm' }, 'Tables'), h('p', { class: 'o-muted o-small' }, `${openCount} open, ${numbers.length - openCount} free`, readyCount ? h('strong', { class: 'c-readycount' }, `, ${readyCount} ready to pay`) : null)),
      h('div', { class: 'c-table-grid' }, numbers.map((n, i) => tile(state, tableSessions[i], `Table ${n}`, !tableSessions[i]))),
      takeouts.length
        ? h(
            'div',
            { class: 'o-stack' },
            h('h3', { class: 'c-sub' }, 'Takeout tabs'),
            h('div', { class: 'c-table-grid' }, takeouts.map((s) => tile(state, s, sessionTitle(state, s), false))),
          )
        : null,
    );
    if (keep) [...root.querySelectorAll('[data-key]')].find((el) => el.dataset.key === keep)?.focus({ preventScroll: true });
  }

  return { el: root, update };
}

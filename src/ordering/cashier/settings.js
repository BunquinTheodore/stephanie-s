// Settings: table count, PIN, printable table QR codes and clearing old closed data.

import { h, toast, openSheet, confirmDialog } from '../ui/index.js';
import { friendlyMessage } from '../errors.js';
import { LIMITS, MAX_TABLES, MIN_TABLES, PRUNE_AFTER_MS } from '../config.js';
import { createPinRecord, isValidPinFormat, verifyPin } from '../pin.js';
import { openSessions, todaySummary } from '../selectors.js';
import { peso } from '../money.js';
import { run, printNode } from './common.js';

const field = (label, id, props, hint) =>
  h('div', { class: 'o-field' }, h('label', { class: 'o-label', for: id }, label), h('input', { class: 'o-input', id, ...props }), hint ? h('p', { class: 'o-hint' }, hint) : null);

const PRUNE_DAYS = Math.round(PRUNE_AFTER_MS / 86_400_000);

export function createSettings({ store, announce }) {
  const root = h('section', { class: 'c-settings o-stack', aria: { label: 'Settings' } });

  const highestOpenTable = (state) => Math.max(MIN_TABLES, ...openSessions(state).filter((s) => s.kind === 'table').map((s) => s.table));

  function tablesCard(state) {
    const floor = highestOpenTable(state);
    const input = field('Number of tables', 'c-set-tables', { type: 'number', inputmode: 'numeric', min: String(floor), max: String(MAX_TABLES), value: String(state.settings.tableCount) }, floor > MIN_TABLES ? `Table ${floor} has an open tab, so the count cannot go lower than ${floor}.` : `From ${MIN_TABLES} to ${MAX_TABLES}.`);
    const error = h('p', { class: 'o-error', role: 'alert', hidden: true });
    const form = h(
      'form',
      {
        class: 'o-stack',
        novalidate: true,
        onSubmit: async (event) => {
          event.preventDefault();
          const value = Number(input.querySelector('input').value);
          const min = highestOpenTable(store.getState());
          error.hidden = false;
          if (!Number.isInteger(value) || value < MIN_TABLES || value > MAX_TABLES) error.textContent = `Enter a whole number from ${MIN_TABLES} to ${MAX_TABLES}.`;
          else if (value < min) error.textContent = `Table ${min} still has an open tab. Close it first or choose ${min} or more.`;
          else {
            error.hidden = true;
            if (await run(store, { type: 'SET_SETTINGS', tableCount: value })) toast(`Now ${value} ${value === 1 ? 'table' : 'tables'}.`, { kind: 'success' });
          }
        },
      },
      input,
      error,
      h('button', { class: 'o-btn o-btn--solid', type: 'submit' }, 'Save tables'),
    );
    return card('Tables', 'How many tables guests can choose from.', form);
  }

  function pinCard() {
    const current = field('Current PIN', 'c-set-pin0', { type: 'password', inputmode: 'numeric', autocomplete: 'current-password', maxlength: String(LIMITS.pinMax) });
    const next = field('New PIN', 'c-set-pin1', { type: 'password', inputmode: 'numeric', autocomplete: 'new-password', maxlength: String(LIMITS.pinMax) }, `${LIMITS.pinMin} to ${LIMITS.pinMax} digits.`);
    const again = field('Repeat new PIN', 'c-set-pin2', { type: 'password', inputmode: 'numeric', autocomplete: 'new-password', maxlength: String(LIMITS.pinMax) });
    const error = h('p', { class: 'o-error', role: 'alert', hidden: true });
    const val = (node) => node.querySelector('input').value.trim();
    const fail = (message) => {
      error.textContent = message;
      error.hidden = false;
    };
    const form = h(
      'form',
      {
        class: 'o-stack',
        novalidate: true,
        onSubmit: async (event) => {
          event.preventDefault();
          try {
            const record = store.getState().settings.pin;
            if (record && !(await verifyPin(val(current), record))) return fail('The current PIN is not right.');
            if (!isValidPinFormat(val(next))) return fail(`The new PIN needs ${LIMITS.pinMin} to ${LIMITS.pinMax} digits.`);
            if (val(next) !== val(again)) return fail('The two new PINs do not match.');
            const created = await createPinRecord(val(next));
            const latest = store.getState().settings.pin;
            if (latest && latest.hash !== record?.hash) return fail('The PIN was changed on another screen. Reload this page and try again.');
            if (await run(store, { type: 'SET_SETTINGS', pin: created, currentHash: latest?.hash })) {
              error.hidden = true;
              for (const node of [current, next, again]) node.querySelector('input').value = '';
              toast('PIN changed.', { kind: 'success' });
            }
          } catch (e) {
            fail(friendlyMessage(e));
          }
        },
      },
      current,
      next,
      again,
      error,
      h('button', { class: 'o-btn o-btn--solid', type: 'submit' }, 'Change PIN'),
    );
    return card('PIN', 'The PIN locks the cashier board on this device.', form);
  }

  let syncQrTo = () => {};

  function qrCard(state) {
    const count = state.settings.tableCount;
    const from = field('From table', 'c-qr-from', { type: 'number', inputmode: 'numeric', min: '1', max: String(MAX_TABLES), value: '1' });
    const to = field('To table', 'c-qr-to', { type: 'number', inputmode: 'numeric', min: '1', max: String(MAX_TABLES), value: String(count) });
    const toInput = to.querySelector('input');
    let touched = false;
    toInput.addEventListener('input', () => {
      touched = true;
    });
    // Until the cashier edits it, the last table follows the table count.
    syncQrTo = (next) => {
      if (!touched) toInput.value = String(next);
    };
    const error = h('p', { class: 'o-error', role: 'alert', hidden: true });
    const origin = globalThis.location.origin;
    const local = /^(localhost|127\.|0\.0\.0\.0|\[::1\])/.test(globalThis.location.hostname);
    const form = h(
      'form',
      {
        class: 'o-stack',
        novalidate: true,
        onSubmit: async (event) => {
          event.preventDefault();
          const a = Number(from.querySelector('input').value);
          const b = Number(to.querySelector('input').value);
          if (!Number.isInteger(a) || !Number.isInteger(b) || a < 1 || b < a || b > MAX_TABLES) {
            error.textContent = `Enter a range from 1 to ${MAX_TABLES}, with the second number at least as big as the first.`;
            error.hidden = false;
            return;
          }
          error.hidden = true;
          await showQr(a, b);
        },
      },
      h('div', { class: 'c-set-pair' }, from, to),
      h('p', { class: 'o-hint o-wrapword' }, `Each code opens ${origin}/order/?table=N`),
      local ? h('p', { class: 'o-banner o-banner--warn' }, 'You opened this page from a local address. Open the cashier from the public website address before printing, or guests will not reach the ordering page.') : null,
      error,
      h('button', { class: 'o-btn o-btn--solid', type: 'submit' }, 'Preview and print QR codes'),
    );
    return card('Table QR codes', 'One printable page per table. Guests scan it to start ordering for their table.', form);
  }

  async function showQr(from, to) {
    let pages;
    try {
      const { buildQrPages } = await import('./qr.js');
      pages = () => buildQrPages(globalThis.location.origin, from, to);
    } catch {
      toast('Could not load the QR code maker. Check your connection and try again.', { kind: 'error', duration: 6000 });
      return;
    }
    const preview = pages();
    const body = h(
      'div',
      { class: 'o-stack' },
      h('button', { class: 'o-btn o-btn--solid', type: 'button', onClick: () => printNode(pages()) }, `Print ${to - from + 1} ${to === from ? 'page' : 'pages'}`),
      preview,
    );
    openSheet({ title: 'Table QR codes', content: body, wide: true });
  }

  function todayCard(state) {
    const sum = todaySummary(state);
    const rows = Object.entries(sum.byMethod).map(([method, amount]) =>
      h('li', { class: 'o-spread' }, h('span', null, method), h('strong', { class: 'o-num' }, peso(amount))),
    );
    const body = h(
      'div',
      { class: 'o-stack' },
      h('ul', { class: 'o-list c-today' }, rows),
      h('div', { class: 'o-spread' }, h('span', null, 'Cash to expect in the drawer'), h('strong', { class: 'o-num' }, peso(sum.cashExpected))),
      h('div', { class: 'o-spread' }, h('span', null, 'Sales today'), h('strong', { class: 'o-num' }, peso(sum.sales))),
      h('div', { class: 'o-spread' }, h('span', null, 'Orders today'), h('strong', { class: 'o-num' }, String(sum.orders))),
      h('div', { class: 'o-spread' }, h('span', null, 'Cancelled orders'), h('strong', { class: 'o-num' }, String(sum.cancelled))),
    );
    return card('Today', 'Paid tabs closed today, by how they were paid. Cash to expect is the total of cash payments, change already given.', body);
  }

  function dataCard(state) {
    const paid = Object.values(state.sessions).filter((s) => s.status === 'paid').length;
    const button = h(
      'button',
      {
        class: 'o-btn o-btn--danger',
        type: 'button',
        onClick: async () => {
          const ok = await confirmDialog({
            title: 'Clear old closed data?',
            message: `Paid tabs closed more than ${PRUNE_DAYS} days ago are removed with their orders. Open tabs and recent days stay.`,
            confirmLabel: 'Clear old data',
            cancelLabel: 'Keep',
            danger: true,
          });
          if (!ok) return;
          const result = await run(store, { type: 'PRUNE' });
          if (result) {
            toast(result.removedSessions ? `Removed ${result.removedSessions} old tabs and ${result.removedOrders} orders.` : 'Nothing old enough to clear.', { kind: 'success' });
            announce('Old closed data cleared.');
          }
        },
      },
      'Clear old closed data',
    );
    return card('Old data', `${paid} paid ${paid === 1 ? 'tab is' : 'tabs are'} stored ${store.adapter?.isCloud ? 'in the cloud' : 'on this device'}. Tabs older than ${PRUNE_DAYS} days are also cleared automatically.`, button);
  }

  const card = (title, text, content) =>
    h('div', { class: 'o-card c-set-card o-stack' }, h('h3', { class: 'c-sub' }, title), h('p', { class: 'o-muted o-small' }, text), content);

  /** The forms keep what the cashier typed, so build them once and only refresh the ones that depend on state. */
  let built = false;
  let cards = {};
  function update(state) {
    if (!built) {
      cards = { today: todayCard(state), tables: tablesCard(state), pin: store.adapter?.isCloud ? null : pinCard(), qr: qrCard(state), data: dataCard(state) };
      root.append(h('div', { class: 'c-section-head' }, h('h2', { class: 'o-title o-title--sm' }, 'Settings')), h('div', { class: 'c-set-grid' }, cards.today, cards.tables, cards.pin, cards.qr, cards.data));
      built = true;
      return;
    }
    syncQrTo(state.settings.tableCount);
    const fresh = { tables: tablesCard(state), data: dataCard(state) };
    const today = todayCard(state);
    cards.today.replaceWith(today);
    cards.today = today;
    const typing = cards.tables.contains(document.activeElement);
    if (!typing) {
      cards.tables.replaceWith(fresh.tables);
      cards.tables = fresh.tables;
    }
    if (!cards.data.contains(document.activeElement)) {
      cards.data.replaceWith(fresh.data);
      cards.data = fresh.data;
    }
  }

  return { el: root, update };
}

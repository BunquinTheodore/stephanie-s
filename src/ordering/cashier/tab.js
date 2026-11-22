// Tab detail sheet: every round, the total and the payment form. Re renders when the state changes, so a round
// placed from a phone while the cashier is looking at the tab shows up right away.

import { h, mount, openSheet, confirmDialog, toast, clockTime } from '../ui/index.js';
import { peso, roundMoney } from '../money.js';
import { isActiveStatus, orderTotal } from '../orders.js';
import { sessionOrders, sessionTotal } from '../selectors.js';
import { LIMITS, PAYMENT_METHODS } from '../config.js';
import { run, sessionLabel, sessionTitle, pill, orderLines } from './common.js';
import { printReceipt } from './receipt.js';

/** Quick cash amounts at or above the total: exact, then the next 100, 500, 1000 and 2000 notes. */
export function quickAmounts(total) {
  const steps = [100, 500, 1000, 2000];
  const values = [total, ...steps.map((s) => Math.ceil(total / s) * s)];
  return [...new Set(values.map(roundMoney))].filter((v) => v >= total).slice(0, 4);
}

export function openTab({ store, sessionId, onAddOrder, announce }) {
  const form = { method: null, tendered: '', error: '' };
  let busy = false;
  let unsubscribe = () => {};
  let closeGuard = false;
  const body = h('div', { class: 'c-tab o-stack' });
  const first = store.getState().sessions[sessionId];
  const sheet = openSheet({
    title: sessionTitle(store.getState(), first),
    content: body,
    wide: true,
    onClose: () => unsubscribe(),
  });

  function roundCard(order, open) {
    const canCancel = open && isActiveStatus(order.status);
    return h(
      'li',
      { class: ['c-round', order.status === 'cancelled' && 'is-cancelled'] },
      h('div', { class: 'o-spread' }, h('strong', { class: 'o-num' }, `#${order.no}`), h('span', { class: 'o-muted o-small' }, clockTime(order.createdAt)), pill(order.status)),
      orderLines(order),
      order.note ? h('p', { class: 'o-small o-wrapword' }, h('strong', null, 'Note '), order.note) : null,
      order.customerName ? h('p', { class: 'o-small o-muted o-wrapword' }, `For ${order.customerName}`) : null,
      h(
        'div',
        { class: 'o-spread' },
        h('span', { class: 'o-num' }, peso(orderTotal(order.items))),
        canCancel
          ? h(
              'button',
              {
                class: 'o-btn o-btn--danger o-btn--sm',
                type: 'button',
                onClick: async () => {
                  const ok = await confirmDialog({ title: `Cancel order #${order.no}?`, message: 'It will be removed from the bill.', confirmLabel: 'Cancel order', cancelLabel: 'Keep order', danger: true });
                  if (ok && (await run(store, { type: 'CANCEL_ORDER', orderId: order.id }))) announce(`Order ${order.no} cancelled.`);
                },
              },
              'Cancel order',
            )
          : null,
      ),
    );
  }

  function paymentForm(total, active) {
    const needsMethod = total > 0;
    const tenderedNum = Number(form.tendered);
    const change = form.method === 'Cash' && form.tendered !== '' && Number.isFinite(tenderedNum) ? roundMoney(tenderedNum - total) : null;
    const methodButtons = PAYMENT_METHODS.map((method) =>
      h(
        'button',
        {
          class: 'o-chip',
          type: 'button',
          aria: { pressed: String(form.method === method) },
          data: { key: `m-${method}` },
          onClick: () => {
            form.method = method;
            form.error = '';
            render();
          },
        },
        method,
      ),
    );
    const cashBlock =
      form.method === 'Cash'
        ? h(
            'div',
            { class: 'o-stack' },
            h(
              'div',
              { class: 'o-field' },
              h('label', { class: 'o-label', for: 'c-tendered' }, 'Cash received'),
              h('input', {
                class: 'o-input o-num',
                id: 'c-tendered',
                type: 'text',
                inputmode: 'decimal',
                autocomplete: 'off',
                value: form.tendered,
                data: { key: 'tendered' },
                onInput: (event) => {
                  form.tendered = event.target.value.replace(/[^\d.]/g, '');
                  form.error = '';
                  render();
                },
              }),
            ),
            h(
              'div',
              { class: 'o-chips o-chips--wrap' },
              quickAmounts(total).map((amount, index) =>
                h(
                  'button',
                  {
                    class: 'o-chip',
                    type: 'button',
                    onClick: () => {
                      form.tendered = String(amount);
                      form.error = '';
                      render();
                    },
                  },
                  index === 0 && amount === total ? `Exact ${peso(amount)}` : peso(amount),
                ),
              ),
            ),
            h(
              'p',
              { class: 'c-change o-num', aria: { live: 'polite' } },
              change === null ? 'Enter the cash received.' : change >= 0 ? `Change ${peso(change)}` : `Short by ${peso(-change)}`,
            ),
          )
        : null;
    return h(
      'div',
      { class: 'o-stack c-pay' },
      needsMethod
        ? h('div', { class: 'o-stack' }, h('p', { class: 'o-label' }, 'Payment method'), h('div', { class: 'o-chips o-chips--wrap c-pay__methods', role: 'group', aria: { label: 'Payment method' } }, methodButtons))
        : h('p', { class: 'o-muted o-small' }, 'Nothing to pay on this tab. You can close it.'),
      cashBlock,
      form.error ? h('p', { class: 'o-error', role: 'alert' }, form.error) : null,
      h(
        'div',
        { class: 'o-row o-row--wrap c-tab__actions' },
        h('button', { class: 'o-btn o-btn--solid o-btn--lg c-grow', type: 'button', disabled: busy, onClick: () => pay(total, active) }, needsMethod ? 'Mark paid and close table' : 'Close empty tab'),
        h('button', { class: 'o-btn o-btn--ghost', type: 'button', onClick: () => printReceipt(store.getState(), store.getState().sessions[sessionId]) }, 'Print bill'),
      ),
    );
  }

  async function pay(total, active) {
    form.error = '';
    if (busy) return;
    if (total > 0 && !form.method) form.error = 'Choose how the guest paid.';
    else if (form.method === 'Cash') {
      const value = Number(form.tendered);
      if (form.tendered === '' || !Number.isFinite(value)) form.error = 'Enter the cash received.';
      else if (value < total) form.error = `The cash received is less than ${peso(total)}.`;
      else if (value > LIMITS.maxCash) form.error = 'That cash amount is too large.';
    }
    if (form.error) return render();
    if (active.length > 0) {
      const paying = total > 0 ? ` You are closing ${peso(total)}${form.method ? ` paid by ${form.method}` : ''}.` : '';
      const ok = await confirmDialog({
        title: 'Close with open rounds?',
        message: `${active.length} ${active.length === 1 ? 'round is' : 'rounds are'} not served yet. They stay on the board, but the tab will be closed.${paying}`,
        confirmLabel: 'Close table',
        cancelLabel: 'Go back',
      });
      if (!ok) return;
    }
    busy = true;
    const action = { type: 'PAY_SESSION', sessionId, expectedTotal: total, ...(total > 0 ? { method: form.method } : {}), ...(form.method === 'Cash' ? { tendered: Number(form.tendered) } : {}) };
    const result = await run(store, action);
    busy = false;
    if (result) {
      toast(`${sessionLabel(store.getState().sessions[sessionId])} closed. ${peso(result.total ?? total)} received.`, { kind: 'success' });
      announce('Tab paid and closed.');
    }
    render();
  }

  function render() {
    const state = store.getState();
    const session = state.sessions[sessionId];
    if (!session) {
      if (!closeGuard) {
        closeGuard = true;
        toast('That tab is no longer there.', { kind: 'info' });
        sheet.close();
      }
      return;
    }
    const keep = document.activeElement?.dataset?.key;
    const caret = document.activeElement?.selectionStart;
    const orders = sessionOrders(state, sessionId);
    const total = sessionTotal(state, sessionId);
    const open = session.status === 'open';
    const active = orders.filter((o) => isActiveStatus(o.status));
    const kept = orders.filter((o) => o.status !== 'cancelled');
    const pay = session.payment;

    const nodes = [
      h('p', { class: 'o-muted o-small' }, open ? `Open since ${clockTime(session.openedAt)}` : `Paid and closed at ${clockTime(session.closedAt)}`),
      orders.length === 0 ? h('p', { class: 'c-empty o-muted' }, 'No orders on this tab yet.') : h('ul', { class: 'c-rounds' }, orders.map((o) => roundCard(o, open))),
      h('div', { class: 'c-total o-spread' }, h('span', { class: 'o-eyebrow' }, 'Total'), h('strong', { class: 'c-total__n o-num' }, peso(total))),
      kept.length > 1 ? h('p', { class: 'o-muted o-small' }, `${kept.length} rounds, cancelled orders are not counted.`) : null,
    ];
    if (open) {
      if (session.doneAt) {
        nodes.unshift(
          h('div', { class: 'o-banner c-ready', role: 'status' }, h('strong', null, 'Ready to pay. '), `The guest finished ordering at ${clockTime(session.doneAt)}${session.doneBy ? ` (${session.doneBy})` : ''}.`),
        );
      }
      if (active.length > 0) {
        nodes.push(h('div', { class: 'o-banner o-banner--warn', role: 'status' }, `${active.length} ${active.length === 1 ? 'round is' : 'rounds are'} still New, Preparing or Ready. Check before you close the table.`));
      }
      nodes.push(paymentForm(total, active));
      nodes.push(
        h(
          'div',
          { class: 'o-row' },
          h(
            'button',
            {
              class: 'o-btn o-btn--ghost o-btn--sm',
              type: 'button',
              onClick: () => {
                sheet.close();
                onAddOrder(session);
              },
            },
            'Add an order to this tab',
          ),
        ),
      );
    } else {
      nodes.push(
        h(
          'div',
          { class: 'o-stack' },
          h('p', { class: 'o-small' }, pay?.method ? `Paid by ${pay.method}.` : 'Closed with nothing to pay.', pay?.tendered != null ? ` Cash ${peso(pay.tendered)}, change ${peso(pay.change ?? 0)}.` : ''),
          h(
            'div',
            { class: 'o-row o-row--wrap' },
            h('button', { class: 'o-btn o-btn--solid', type: 'button', onClick: () => printReceipt(store.getState(), session) }, 'Print receipt'),
            h('button', { class: 'o-btn o-btn--ghost', type: 'button', onClick: () => sheet.close() }, 'Done'),
          ),
        ),
      );
    }
    mount(body, ...nodes);
    if (keep) {
      const target = sheet.el.querySelector(`[data-key="${keep}"]`);
      target?.focus({ preventScroll: true });
      if (typeof caret === 'number') target?.setSelectionRange?.(caret, caret);
    }
  }

  unsubscribe = store.subscribe(() => render());
  render();
  return sheet;
}

// The cart: lines with steppers, a note for the kitchen, the total and Place order.
// One instance lives in the side column (wide screens) and another can live in a sheet (phones).
// Inputs are built once; only the lines and the footer are rebuilt, and focus is put back afterwards.

import { LIMITS } from '../config.js';
import { findItem } from '../catalog.js';
import { peso } from '../money.js';
import { h } from '../ui/index.js';
import { cartCount, cartTotal, removeLine, setLineQty } from './cart.js';

let idCounter = 0;

/** Runs a rebuild and puts focus back on the element carrying the same data-fk, if it was inside root. */
export function keepFocus(root, rebuild, fallback) {
  const active = document.activeElement;
  const key = active && root.contains(active) ? active.dataset?.fk : null;
  rebuild();
  if (!key) return;
  const target = [...root.querySelectorAll('[data-fk]')].find((el) => el.dataset.fk === key && !el.disabled);
  (target ?? fallback?.())?.focus?.({ preventScroll: true });
}

export function stepper({ qty, min = LIMITS.qtyMin, max = LIMITS.qtyMax, label, onChange, fk }) {
  const out = h('output', { aria: { live: 'polite' } }, String(qty));
  return h(
    'div',
    { class: 'o-stepper', role: 'group', aria: { label: `Quantity of ${label}` } },
    h('button', { type: 'button', disabled: qty <= min, aria: { label: `One less ${label}` }, data: { fk: fk && `${fk}:dec` }, onClick: () => onChange(qty - 1) }, '−'),
    out,
    h('button', { type: 'button', disabled: qty >= max, aria: { label: `One more ${label}` }, data: { fk: fk && `${fk}:inc` }, onClick: () => onChange(qty + 1) }, '+'),
  );
}

export function cartPanel(c, { titled = true } = {}) {
  const uid = ++idCounter;
  const lines = h('div', { class: 'oc-cart__lines' });
  const count = h('span', { class: 'o-muted o-small' });
  const total = h('strong', { class: 'o-num oc-total__value' });
  const error = h('p', { class: 'o-error', role: 'alert', hidden: true });
  const place = h('button', { class: 'o-btn o-btn--solid o-btn--lg o-btn--block', type: 'button', data: { fk: 'place' }, onClick: () => c.placeOrder() });
  const noteId = `oc-note-${uid}`;
  const nameId = `oc-cartname-${uid}`;
  const note = h('textarea', {
    class: 'o-textarea',
    id: noteId,
    maxlength: LIMITS.noteMax,
    rows: 2,
    placeholder: 'For example: no onions, serve together',
    value: c.device.orderNote,
    onInput: (event) => c.setOrderNote(event.target.value),
  });
  const name = h('input', {
    class: 'o-input',
    id: nameId,
    type: 'text',
    maxlength: LIMITS.nameMax,
    autocomplete: 'given-name',
    placeholder: 'So we know who to bring it to',
    value: c.device.name,
    onInput: (event) => c.setName(event.target.value.replace(/\s+/g, ' ').trim()),
  });

  const lineRow = (line, index) => {
    const item = findItem(line.itemId);
    const label = item?.name ?? 'item';
    const key = `${line.itemId}|${line.note}`;
    return h(
      'li',
      { class: 'oc-line' },
      h(
        'div',
        { class: 'oc-line__info' },
        h('p', { class: 'oc-line__name o-wrapword' }, label),
        line.note ? h('p', { class: 'o-small o-muted o-wrapword' }, `Note: ${line.note}`) : null,
        h('p', { class: 'o-small o-muted o-num' }, `${peso(item?.price ?? 0)} each`),
      ),
      h(
        'div',
        { class: 'oc-line__ctl' },
        stepper({ qty: line.qty, label, fk: key, onChange: (q) => c.setCart(setLineQty(c.device.cart, index, q)) }),
        h('span', { class: 'o-num oc-line__sum' }, peso((item?.price ?? 0) * line.qty)),
        h('button', { class: 'oc-link', type: 'button', data: { fk: `${key}:rm` }, aria: { label: `Remove ${label}` }, onClick: () => c.setCart(removeLine(c.device.cart, index)) }, 'Remove'),
      ),
    );
  };

  function syncFields() {
    if (document.activeElement !== note && note.value !== c.device.orderNote) note.value = c.device.orderNote;
    if (document.activeElement !== name && name.value !== c.device.name) name.value = c.device.name;
  }

  function paint() {
    syncFields();
    const cart = c.device.cart;
    const n = cartCount(cart);
    count.textContent = n ? `${n} ${n === 1 ? 'item' : 'items'}` : '';
    lines.replaceChildren(
      cart.length
        ? h('ul', { class: 'o-list oc-cart__list' }, cart.map(lineRow))
        : h('p', { class: 'o-empty oc-cart__empty' }, 'Your cart is empty. Pick something from the menu and it will show up here.'),
    );
    total.textContent = peso(cartTotal(cart));
    place.disabled = c.placing || !cart.length;
    place.setAttribute('aria-busy', String(c.placing));
    place.textContent = c.placing ? 'Sending your order...' : 'Place order';
    error.hidden = !c.placeError;
    error.textContent = c.placeError;
  }

  paint();

  const el = h(
    'section',
    { class: ['oc-panel', titled ? 'o-card' : 'oc-panel--flat'], aria: { label: titled ? undefined : 'Your cart' } },
    titled ? h('div', { class: 'o-spread oc-panel__head' }, h('h2', { class: 'oc-panel__title' }, 'Your cart'), count) : h('div', { class: 'oc-panel__head oc-panel__head--sheet' }, count),
    lines,
    h('div', { class: 'o-field oc-cart__field' }, h('label', { class: 'o-label', for: noteId }, 'Note for the kitchen, optional'), note),
    h('div', { class: 'o-field oc-cart__field' }, h('label', { class: 'o-label', for: nameId }, 'Name on the order, optional'), name),
    h(
      'div',
      { class: 'oc-cart__foot' },
      h('div', { class: 'o-spread oc-total' }, h('span', null, 'Total'), total),
      error,
      place,
      h('p', { class: 'o-hint oc-cart__hint' }, 'You pay at the counter when you are done.'),
    ),
  );

  return {
    el,
    refresh: () => keepFocus(el, paint, () => place),
  };
}

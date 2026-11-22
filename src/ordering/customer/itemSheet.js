// Item sheet: quantity and a note, then add to the cart.

import { LIMITS } from '../config.js';
import { peso } from '../money.js';
import { h, openSheet, toast } from '../ui/index.js';
import { addToCart } from './cart.js';
import { stepper } from './cartPanel.js';

export function openItemSheet(c, item) {
  let qty = 1;
  const stepSlot = h('div', { class: 'oc-itemsheet__qty' });
  const noteInput = h('input', {
    class: 'o-input',
    id: 'oc-item-note',
    type: 'text',
    maxlength: LIMITS.noteMax,
    placeholder: 'For example: no onions',
    autocomplete: 'off',
  });
  const addBtn = h('button', { class: 'o-btn o-btn--solid o-btn--lg o-btn--block', type: 'button', onClick: () => add() });

  function paint() {
    stepSlot.replaceChildren(stepper({ qty, label: item.name, fk: 'qty', onChange: (q) => { qty = q; paint(); } }));
    addBtn.textContent = `Add to cart, ${peso(item.price * qty)}`;
    const focusKey = document.activeElement?.dataset?.fk;
    if (focusKey) stepSlot.querySelector(`[data-fk="${focusKey}"]:not([disabled])`)?.focus({ preventScroll: true });
  }

  function add() {
    const { cart, error } = addToCart(c.device.cart, { itemId: item.id, qty, note: noteInput.value });
    if (error) {
      toast(error, { kind: 'error', duration: 5000 });
      return;
    }
    c.setCart(cart);
    sheet.close('added');
    toast(`${qty} x ${item.name} added to your cart`, { kind: 'success', duration: 2200 });
  }

  noteInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') add();
  });

  const body = h(
    'div',
    { class: 'oc-itemsheet o-stack' },
    item.desc ? h('p', { class: 'o-muted' }, item.desc) : null,
    h('p', { class: 'oc-itemsheet__price o-num' }, peso(item.price), item.variant ? h('span', { class: 'o-muted o-small' }, ` ${item.variant}`) : null),
    h('div', { class: 'o-field' }, h('span', { class: 'o-label' }, 'Quantity'), stepSlot),
    h('div', { class: 'o-field' }, h('label', { class: 'o-label', for: 'oc-item-note' }, 'Note, optional'), noteInput),
    addBtn,
  );
  paint();
  const sheet = openSheet({ title: item.name, content: body, onClose: () => c.sheets.delete(sheet) });
  c.sheets.add(sheet);
  return sheet;
}

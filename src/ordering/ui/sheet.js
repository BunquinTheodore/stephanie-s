// Bottom sheet on phones, centered dialog on wide screens (the layout is CSS, see ordering.css).
// Traps focus, closes on Escape and on a backdrop tap, locks page scroll and restores focus.
//
//   const sheet = openSheet({ title: 'Your order', content: node, onClose: () => {} });
//   sheet.close();
//   const ok = await confirmDialog({ title: 'Cancel order?', message: '...', confirmLabel: 'Cancel order', danger: true });

import { h } from './h.js';
import { focusFirst, rememberFocus, trapFocus } from './focus.js';

const openSheets = new Set();
let openCount = 0;
let idCounter = 0;

const lockScroll = () => {
  openCount += 1;
  document.documentElement.classList.add('o-locked');
};
const unlockScroll = () => {
  openCount = Math.max(0, openCount - 1);
  if (openCount === 0) document.documentElement.classList.remove('o-locked');
};

export function openSheet({ title, content, onClose, label, wide = false, closeLabel = 'Close' }) {
  const restoreFocus = rememberFocus();
  const titleId = `o-sheet-title-${++idCounter}`;
  let closed = false;

  const panel = h(
    'div',
    { class: ['o-sheet', wide && 'o-sheet--wide'], role: 'dialog', aria: { modal: 'true', labelledby: titleId, label }, tabindex: '-1' },
    h(
      'header',
      { class: 'o-sheet__head' },
      h('h2', { class: 'o-sheet__title', id: titleId }, title),
      h('button', { class: 'o-icon-btn', type: 'button', aria: { label: closeLabel }, onClick: () => close() }, h('span', { aria: { hidden: 'true' } }, '×')),
    ),
    h('div', { class: 'o-sheet__body' }, content),
  );
  const backdrop = h('div', { class: 'o-sheet-backdrop' }, panel);
  const releaseTrap = trapFocus(panel);

  const onKey = (event) => {
    if (event.key === 'Escape' && backdrop.lastElementChild === panel && isTopmost(backdrop)) {
      event.stopPropagation();
      close();
    }
  };
  backdrop.addEventListener('pointerdown', (event) => {
    if (event.target === backdrop) close();
  });
  document.addEventListener('keydown', onKey);

  function close(reason = 'dismiss') {
    if (closed) return;
    closed = true;
    openSheets.delete(close);
    document.removeEventListener('keydown', onKey);
    releaseTrap();
    backdrop.classList.add('is-closing');
    const remove = () => backdrop.remove();
    const reduce = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduce) remove();
    else setTimeout(remove, 180);
    unlockScroll();
    restoreFocus();
    onClose?.(reason);
  }

  openSheets.add(close);
  document.body.appendChild(backdrop);
  lockScroll();
  requestAnimationFrame(() => backdrop.classList.add('is-open'));
  focusFirst(panel);
  return { el: panel, close, setContent: (...nodes) => panel.querySelector('.o-sheet__body').replaceChildren(...nodes) };
}

/** Closes every open sheet and confirm dialog (a confirm dialog resolves false). Used when the cashier locks. */
export function closeAllSheets() {
  for (const close of [...openSheets]) close('lock');
}

const isTopmost = (backdrop) => [...document.querySelectorAll('.o-sheet-backdrop:not(.is-closing)')].pop() === backdrop;

/** Resolves true when confirmed, false when dismissed or cancelled. */
export function confirmDialog({ title, message, confirmLabel = 'Confirm', cancelLabel = 'Keep', danger = false }) {
  return new Promise((resolve) => {
    let answer = false;
    const done = (value) => {
      answer = value;
      sheet.close();
    };
    const body = h(
      'div',
      { class: 'o-confirm' },
      h('p', { class: 'o-confirm__text' }, message),
      h(
        'div',
        { class: 'o-confirm__actions' },
        h('button', { class: 'o-btn o-btn--ghost', type: 'button', onClick: () => done(false), data: { autofocus: '' } }, cancelLabel),
        h('button', { class: ['o-btn', danger ? 'o-btn--danger' : 'o-btn--solid'], type: 'button', onClick: () => done(true) }, confirmLabel),
      ),
    );
    const sheet = openSheet({ title, content: body, onClose: () => resolve(answer), closeLabel: 'Close' });
  });
}

// The two screens that are not the menu: the table step (mandatory before anyone can order) and the
// thank you screen shown after the cashier closes the tab.

import { LIMITS } from '../config.js';
import { friendlyMessage } from '../errors.js';
import { openSessionForTable } from '../selectors.js';
import { h } from '../ui/index.js';
import { cartCount } from './cart.js';

const logo = () => h('img', { class: 'oc-logo', src: '/brand/logo-white.svg', alt: "Stefanie's Bar and Restaurant", width: 120, height: 73 });

let idCounter = 0;
const nextId = (prefix) => `${prefix}-${++idCounter}`;

export function tableEntryView(c) {
  let selected = c.prefill;
  let joining = false;
  let shownTables = '';

  const heading = h('h1', { class: 'o-title oc-entry__title', tabindex: '-1' }, 'Which table are you at?');
  const grid = h('div', { class: 'oc-tables', role: 'group', aria: { label: 'Choose your table' } });
  const inputId = nextId('oc-table-input');
  const input = h('input', {
    class: 'o-input',
    id: inputId,
    type: 'text',
    inputmode: 'numeric',
    autocomplete: 'off',
    maxlength: 3,
    placeholder: 'For example 4',
    aria: { describedby: nextId('oc-table-error') },
  });
  const inputError = h('p', { class: 'o-error', id: input.getAttribute('aria-describedby'), role: 'alert', hidden: true });

  const nameId = nextId('oc-name');
  const nameInput = h('input', {
    class: 'o-input',
    id: nameId,
    type: 'text',
    autocomplete: 'given-name',
    maxlength: LIMITS.nameMax,
    placeholder: 'So we know who to bring it to',
    value: c.device.name,
  });

  const confirmTitle = h('p', { class: 'oc-confirm__table' });
  const confirmNote = h('p', { class: 'o-muted oc-confirm__note', role: 'status' });
  const joinError = h('p', { class: 'o-error', role: 'alert', hidden: true });
  const go = h('button', { class: 'o-btn o-btn--solid o-btn--lg o-btn--block', type: 'button', onClick: () => join() }, 'Continue to the menu');
  const confirm = h(
    'div',
    { class: 'oc-confirm', hidden: true },
    confirmTitle,
    confirmNote,
    h('div', { class: 'o-field' }, h('label', { class: 'o-label', for: nameId }, 'Your name, optional'), nameInput),
    joinError,
    go,
  );

  const notice = c.notice ? h('div', { class: 'o-banner oc-notice', role: 'status' }, c.notice) : null;

  function buildGrid() {
    const tables = c.tables();
    shownTables = tables.join(',');
    grid.replaceChildren(
      ...tables.map((n) =>
        h(
          'button',
          {
            class: 'o-chip oc-table',
            type: 'button',
            data: { table: n },
            aria: { pressed: String(n === selected), label: `Table ${n}` },
            onClick: () => select(n),
          },
          String(n),
        ),
      ),
    );
  }

  function paintSelection(scrollToConfirm = false) {
    for (const btn of grid.children) btn.setAttribute('aria-pressed', String(Number(btn.dataset.table) === selected));
    confirm.hidden = selected === null;
    if (selected === null) return;
    confirmTitle.textContent = `Table ${selected}`;
    const open = openSessionForTable(c.state(), selected);
    confirmNote.textContent = open
      ? `Table ${selected} already has an open tab. You will order on the same tab.`
      : `We will open a tab for Table ${selected}. Anyone at your table can join it.`;
    if (scrollToConfirm) {
      const calm = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      confirm.scrollIntoView({ block: 'nearest', behavior: calm ? 'auto' : 'smooth' });
    }
  }

  function select(n, { keepInput = false } = {}) {
    selected = n;
    inputError.hidden = true;
    joinError.hidden = true;
    if (!keepInput) input.value = String(n);
    paintSelection(!keepInput);
  }

  input.addEventListener('input', () => {
    const raw = input.value.trim();
    if (!raw) {
      selected = null;
      inputError.hidden = true;
      paintSelection();
      return;
    }
    const tables = c.tables();
    const n = Number(raw);
    if (/^\d{1,3}$/.test(raw) && tables.includes(n)) {
      select(n, { keepInput: true });
      return;
    }
    selected = null;
    inputError.textContent = `We could not find that table. Please enter a number from 1 to ${tables[tables.length - 1]}.`;
    inputError.hidden = false;
    input.setAttribute('aria-invalid', 'true');
    paintSelection();
  });
  input.addEventListener('input', () => {
    if (inputError.hidden) input.removeAttribute('aria-invalid');
  });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && selected !== null) join();
  });
  nameInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && selected !== null) join();
  });

  async function join() {
    if (joining || selected === null) return;
    joining = true;
    go.disabled = true;
    go.textContent = 'Opening your tab...';
    joinError.hidden = true;
    try {
      await c.joinTable(selected, nameInput.value.replace(/\s+/g, ' ').trim());
    } catch (error) {
      joinError.textContent = friendlyMessage(error);
      joinError.hidden = false;
      joining = false;
      go.disabled = false;
      go.textContent = 'Continue to the menu';
    }
  }

  buildGrid();
  paintSelection();
  if (selected !== null) input.value = String(selected);

  const el = h(
    'section',
    { class: 'oc-entry', aria: { labelledby: 'oc-entry-title' } },
    h(
      'div',
      { class: 'oc-entry__card o-card' },
      logo(),
      h('p', { class: 'o-eyebrow' }, 'WELCOME'),
      heading,
      h('p', { class: 'o-muted oc-entry__lead' }, 'Choose your table so your order reaches the right place. Everyone at your table shares one tab, so nothing gets split.'),
      notice,
      grid,
      h('div', { class: 'o-field oc-entry__type' }, h('label', { class: 'o-label', for: inputId }, 'Or type your table number'), input, inputError),
      confirm,
    ),
  );
  heading.id = 'oc-entry-title';

  return {
    el,
    focus: () => heading.focus({ preventScroll: true }),
    refresh() {
      if (c.tables().join(',') !== shownTables) buildGrid();
      if (selected !== null && !c.tables().includes(selected)) selected = null;
      paintSelection();
    },
  };
}

export function closedView(c) {
  const table = c.device.table;
  const saved = cartCount(c.device.cart);
  const heading = h('h1', { class: 'o-title oc-entry__title', tabindex: '-1', id: 'oc-closed-title' }, 'Thank you for dining with us');
  const el = h(
    'section',
    { class: 'oc-entry', aria: { labelledby: 'oc-closed-title' } },
    h(
      'div',
      { class: 'oc-entry__card o-card' },
      logo(),
      h('p', { class: 'o-eyebrow' }, 'TAB CLOSED'),
      heading,
      h(
        'p',
        { class: 'o-muted oc-entry__lead' },
        table ? `Your tab at Table ${table} has been paid and closed. We hope to see you again soon.` : 'Your tab has been paid and closed. We hope to see you again soon.',
      ),
      saved
        ? h('div', { class: 'o-banner', role: 'status' }, `Your cart is still saved (${saved} ${saved === 1 ? 'item' : 'items'}) in case you would like to order again. Orders cannot be placed on a closed tab.`)
        : null,
      h('button', { class: 'o-btn o-btn--solid o-btn--lg o-btn--block oc-entry__cta', type: 'button', onClick: () => c.startNewOrder() }, 'Start a new order'),
    ),
  );
  return { el, focus: () => heading.focus({ preventScroll: true }) };
}

// New order (POS): the cashier picks a table or takeout, browses the shared catalog and places an order.
// Wide screens show the menu and the order side by side, narrow screens show a bar that opens the order sheet.

import { h, openSheet, toast, mount } from '../ui/index.js';
import { getCatalog, searchItems, findItem } from '../catalog.js';
import { peso, roundMoney } from '../money.js';
import { LIMITS } from '../config.js';
import { openSessionForTable, tableNumbers } from '../selectors.js';
import { run, newKey, sessionLabel } from './common.js';

export function createPos({ store, onPlaced }) {
  const catalog = getCatalog();
  const cart = new Map(); // itemId -> { qty, note }
  const target = { kind: 'table', table: 1, sessionId: null };
  const ui = { query: '', category: catalog.categories[0]?.key ?? '', name: '', note: '' };
  let placing = false;
  let key = newKey();
  let sheet = null;

  const root = h('section', { class: 'c-pos', aria: { label: 'New order' } });
  const menuBox = h('div', { class: 'c-pos__menu o-stack' });
  const listBox = h('div', { class: 'c-pos__items' });
  const cartPanel = h('aside', { class: 'c-pos__cart o-card', aria: { label: 'Current order' } });
  const bar = h('div', { class: 'c-pos__bar o-noprint' });
  const targetBox = h('div', { class: 'c-pos__target o-stack' });
  root.append(menuBox, cartPanel, bar);

  const cartCount = () => [...cart.values()].reduce((n, l) => n + l.qty, 0);
  const cartTotal = () => roundMoney([...cart].reduce((sum, [id, l]) => sum + (findItem(id)?.price ?? 0) * l.qty, 0));

  function setQty(id, qty) {
    if (qty <= 0) cart.delete(id);
    else cart.set(id, { qty: Math.min(LIMITS.qtyMax, qty), note: cart.get(id)?.note ?? '' });
    key = newKey();
    refresh();
  }

  function stepper(id, qty) {
    return h(
      'div',
      { class: 'o-stepper', role: 'group', aria: { label: `Quantity of ${findItem(id)?.name ?? 'item'}` } },
      h('button', { type: 'button', aria: { label: 'Less' }, onClick: () => setQty(id, qty - 1) }, '−'),
      h('output', { aria: { live: 'polite' } }, String(qty)),
      h('button', { type: 'button', aria: { label: 'More' }, disabled: qty >= LIMITS.qtyMax, onClick: () => setQty(id, qty + 1) }, '+'),
    );
  }

  function itemRow(item) {
    const qty = cart.get(item.id)?.qty ?? 0;
    return h(
      'li',
      { class: 'c-item' },
      h(
        'div',
        { class: 'c-item__text' },
        h('p', { class: 'c-item__name o-wrapword' }, item.name, item.isNew ? h('span', { class: 'o-pill c-item__new', data: { status: 'placed' } }, 'New') : null),
        item.desc ? h('p', { class: 'o-muted o-small o-wrapword' }, item.desc) : null,
      ),
      h(
        'div',
        { class: 'c-item__buy' },
        h('strong', { class: 'o-num' }, peso(item.price)),
        qty > 0 ? stepper(item.id, qty) : h('button', { class: 'o-btn o-btn--sm', type: 'button', aria: { label: `Add ${item.name}` }, onClick: () => setQty(item.id, 1) }, 'Add'),
      ),
    );
  }

  function renderItems() {
    const query = ui.query.trim();
    const category = catalog.categories.find((c) => c.key === ui.category);
    const items = query ? searchItems(query) : (category?.items ?? []);
    const focusKey = listBox.contains(document.activeElement) ? document.activeElement.getAttribute('aria-label') : null;
    mount(
      listBox,
      !query && category?.note ? h('p', { class: 'o-muted o-small' }, category.note) : null,
      query ? h('p', { class: 'o-muted o-small', role: 'status' }, `Showing search results for "${query}" from every category. Clear the search to go back to ${category?.title ?? 'the menu'}.`) : null,
      items.length ? h('ul', { class: 'o-list' }, items.map(itemRow)) : h('p', { class: 'o-empty' }, 'No menu items match your search.'),
    );
    if (focusKey) [...listBox.querySelectorAll('[aria-label]')].find((el) => el.getAttribute('aria-label') === focusKey)?.focus({ preventScroll: true });
  }

  function renderTarget() {
    const state = store.getState();
    const numbers = tableNumbers(state);
    if (target.kind === 'table' && !numbers.includes(target.table)) target.table = numbers[0];
    const existing = target.kind === 'table' ? openSessionForTable(state, target.table) : null;
    const select = h(
      'select',
      {
        class: 'o-select',
        id: 'c-pos-table',
        onChange: (event) => {
          target.table = Number(event.target.value);
          target.sessionId = null;
          renderTarget();
        },
      },
      numbers.map((n) => h('option', { value: String(n), selected: n === target.table }, `Table ${n}${openSessionForTable(state, n) ? ' (open tab)' : ''}`)),
    );
    const kindButton = (kind, label) =>
      h('button', { class: 'o-chip', type: 'button', aria: { pressed: String(target.kind === kind) }, onClick: () => { target.kind = kind; target.sessionId = null; renderTarget(); refresh(); } }, label);
    const forSession = target.sessionId ? state.sessions[target.sessionId] : null;
    mount(
      targetBox,
      h('div', { class: 'o-chips', role: 'group', aria: { label: 'Order for' } }, kindButton('table', 'Table'), kindButton('takeout', 'Takeout')),
      forSession && forSession.status === 'open'
        ? h('p', { class: 'o-banner' }, `Adding to ${sessionLabel(forSession)}.`)
        : target.kind === 'table'
          ? h('div', { class: 'o-field' }, h('label', { class: 'o-label', for: 'c-pos-table' }, 'Table'), select, existing ? h('p', { class: 'o-hint' }, 'This table has an open tab. The order goes on the same tab.') : null)
          : h('p', { class: 'o-hint' }, 'Takeout orders get their own tab and are paid at the counter.'),
      h(
        'div',
        { class: 'o-field' },
        h('label', { class: 'o-label', for: 'c-pos-name' }, 'Name (optional)'),
        h('input', { class: 'o-input', id: 'c-pos-name', type: 'text', maxlength: String(LIMITS.nameMax), autocomplete: 'off', value: ui.name, onInput: (e) => { ui.name = e.target.value; } }),
      ),
    );
  }

  let uid = 0;
  function cartBody() {
    const noteId = 'c-pos-note-' + (++uid);
    const lines = [...cart].map(([id, line]) => ({ item: findItem(id), id, line })).filter((l) => l.item);
    return h(
      'div',
      { class: 'o-stack' },
      lines.length === 0
        ? h('p', { class: 'o-empty' }, 'Nothing added yet.')
        : h(
            'ul',
            { class: 'o-list' },
            lines.map(({ item, id, line }) =>
              h(
                'li',
                { class: 'o-stack', style: { '--o-stack': '8px' } },
                h('div', { class: 'o-spread' }, h('span', { class: 'o-wrapword' }, item.name), h('strong', { class: 'o-num' }, peso(item.price * line.qty))),
                h(
                  'div',
                  { class: 'o-spread' },
                  stepper(id, line.qty),
                  h('input', {
                    class: 'o-input c-line-note',
                    type: 'text',
                    placeholder: 'Note, for example no onions',
                    maxlength: String(LIMITS.noteMax),
                    aria: { label: `Note for ${item.name}` },
                    value: line.note,
                    onInput: (e) => { cart.set(id, { ...cart.get(id), note: e.target.value }); },
                  }),
                ),
              ),
            ),
          ),
      h(
        'div',
        { class: 'o-field' },
        h('label', { class: 'o-label', for: noteId }, 'Order note (optional)'),
        h('textarea', { class: 'o-textarea', id: noteId, maxlength: String(LIMITS.noteMax), value: ui.note, onInput: (e) => { ui.note = e.target.value; } }),
      ),
      h(
        'div',
        { class: 'c-pos__foot o-stack' },
        h('div', { class: 'c-total o-spread' }, h('span', { class: 'o-eyebrow' }, 'Total'), h('strong', { class: 'c-total__n o-num' }, peso(cartTotal()))),
        h(
          'div',
          { class: 'o-row o-row--wrap' },
          h('button', { class: 'o-btn o-btn--solid o-btn--lg c-grow', type: 'button', disabled: placing || lines.length === 0, onClick: place }, placing ? 'Placing' : 'Place order'),
          lines.length ? h('button', { class: 'o-btn o-btn--ghost', type: 'button', onClick: clearCart }, 'Clear') : null,
        ),
      ),
    );
  }

  function clearCart() {
    cart.clear();
    ui.note = '';
    key = newKey();
    refresh();
  }

  async function place() {
    if (placing || cart.size === 0) return;
    placing = true;
    refresh();
    const openTab = target.sessionId && store.getState().sessions[target.sessionId]?.status === 'open';
    const where = openTab ? { sessionId: target.sessionId } : target.kind === 'takeout' ? { takeout: true } : { table: target.table };
    const action = {
      type: 'PLACE_ORDER',
      key,
      source: 'cashier',
      ...where,
      items: [...cart].map(([itemId, line]) => ({ itemId, qty: line.qty, ...(line.note.trim() ? { note: line.note } : {}) })),
      ...(ui.name.trim() ? { customerName: ui.name } : {}),
      ...(ui.note.trim() ? { note: ui.note } : {}),
    };
    const result = await run(store, action);
    placing = false;
    if (result?.order) {
      toast(`Order #${result.order.no} placed for ${sessionLabel(result.session)}.`, { kind: 'success' });
      cart.clear();
      ui.name = '';
      ui.note = '';
      target.sessionId = null;
      key = newKey();
      sheet?.close();
      renderTarget();
      refresh();
      onPlaced(result.order);
    } else {
      refresh();
    }
  }

  function openCartSheet() {
    sheet = openSheet({ title: 'Current order', content: cartBody(), onClose: () => { sheet = null; } });
  }

  function refreshCart() {
    const focusId = cartPanel.contains(document.activeElement) ? document.activeElement.getAttribute('aria-label') : null;
    mount(cartPanel, h('h2', { class: 'o-title o-title--sm' }, 'Order'), cartBody());
    if (focusId) [...cartPanel.querySelectorAll('[aria-label]')].find((el) => el.getAttribute('aria-label') === focusId)?.focus({ preventScroll: true });
    if (sheet) {
      const sheetFocus = sheet.el?.contains(document.activeElement) ? document.activeElement.getAttribute('aria-label') : null;
      sheet.setContent(cartBody());
      if (sheetFocus) [...(sheet.el?.querySelectorAll('[aria-label]') ?? [])].find((el) => el.getAttribute('aria-label') === sheetFocus)?.focus({ preventScroll: true });
    }
    mount(
      bar,
      h('button', { class: 'o-btn o-btn--solid o-btn--block', type: 'button', onClick: openCartSheet }, cart.size ? `View order, ${cartCount()} ${cartCount() === 1 ? 'item' : 'items'}, ${peso(cartTotal())}` : 'View order'),
    );
  }

  function refresh() {
    renderItems();
    refreshCart();
  }

  const searchInput = h('input', {
    class: 'o-input',
    id: 'c-pos-search',
    type: 'search',
    placeholder: 'Search the menu',
    autocomplete: 'off',
    onInput: (e) => {
      ui.query = e.target.value;
      renderItems();
    },
  });
  const chipRow = h(
    'div',
    { class: 'o-chips', role: 'group', aria: { label: 'Menu categories' } },
    catalog.categories.map((c) =>
      h('button', { class: 'o-chip', type: 'button', data: { cat: c.key }, aria: { pressed: String(c.key === ui.category) }, onClick: () => {
        ui.category = c.key;
        ui.query = '';
        searchInput.value = '';
        for (const chip of chipRow.children) chip.setAttribute('aria-pressed', String(chip.dataset.cat === ui.category));
        renderItems();
      } }, c.title),
    ),
  );
  menuBox.append(
    h('div', { class: 'c-section-head' }, h('h2', { class: 'o-title o-title--sm' }, 'New order')),
    targetBox,
    h('div', { class: 'o-field' }, h('label', { class: 'o-vh', for: 'c-pos-search' }, 'Search the menu'), searchInput),
    chipRow,
    listBox,
  );

  /** Called by the app each time the view opens or a prefilled target is requested. */
  function show({ table, session } = {}) {
    if (session) {
      target.kind = session.kind === 'takeout' ? 'takeout' : 'table';
      target.table = session.table ?? target.table;
      target.sessionId = session.id;
    } else if (table) {
      target.kind = 'table';
      target.table = table;
      target.sessionId = null;
    }
    renderTarget();
    refresh();
  }

  let targetSig = '';
  function onState() {
    if (!root.isConnected) return;
    // Rebuilding the target block would drop focus from a field the cashier is typing in.
    if (targetBox.contains(document.activeElement)) return;
    const state = store.getState();
    const sid = target.sessionId;
    if (sid && state.sessions[sid]?.status !== 'open') target.sessionId = null;
    const sig = tableNumbers(state).map((n) => (openSessionForTable(state, n) ? n + 'o' : n)).join(',') + '|' + target.sessionId + target.kind;
    if (sig === targetSig) return;
    targetSig = sig;
    renderTarget();
  }

  show();
  return { el: root, show, onState };
}

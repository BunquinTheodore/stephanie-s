// The menu screen: sticky header, category chips, search, item rows, and the cart and table panels
// (a side column from 900px, bottom bar plus sheets below that).

import { getCatalog, searchItems } from '../catalog.js';
import { peso } from '../money.js';
import { sessionOrders } from '../selectors.js';
import { h } from '../ui/index.js';
import { cartCount, cartTotal, qtyInCart } from './cart.js';
import { cartPanel } from './cartPanel.js';
import { canFinish, doneButton } from './doneButton.js';
import { openItemSheet } from './itemSheet.js';
import { openCartSheet, openTabSheet } from './sheets.js';
import { tabPanel } from './tabPanel.js';

export function menuView(c) {
  const { categories } = getCatalog();

  const heading = h('h1', { class: 'o-vh', tabindex: '-1' }, 'Menu');
  const tableChip = h('button', { class: 'oc-tablechip', type: 'button', onClick: () => c.changeTable() });
  const chips = h('div', { class: 'o-chips oc-chips', role: 'group', aria: { label: 'Menu categories' } });
  const results = h('p', { class: 'o-vh', role: 'status', aria: { live: 'polite' } });
  const scope = h('p', { class: 'o-muted o-small oc-scope', hidden: true });
  const list = h('div', { class: 'oc-list' });
  const search = h('input', {
    class: 'o-input oc-search',
    type: 'search',
    id: 'oc-search',
    placeholder: 'Search the menu',
    autocomplete: 'off',
    enterkeyhint: 'search',
    value: c.query,
    onInput: (event) => {
      c.query = event.target.value;
      paintList();
    },
  });

  const cartBtn = h('button', { class: 'o-btn o-btn--solid oc-bar__cart', type: 'button', onClick: () => openCartSheet(c) });
  const tabBtn = h('button', { class: 'o-btn oc-bar__tab', type: 'button', onClick: () => openTabSheet(c) });
  const doneSlot = h('div', { class: 'oc-bar__done', hidden: true }, doneButton(c, { block: true }));
  const bar = h('nav', { class: 'oc-bar o-noprint', aria: { label: 'Your cart and table' } }, doneSlot, tabBtn, cartBtn);

  function chipButton(key, label) {
    return h(
      'button',
      {
        class: 'o-chip',
        type: 'button',
        data: { cat: key },
        aria: { pressed: String(c.category === key) },
        onClick: () => {
          c.category = key;
          for (const b of chips.children) b.setAttribute('aria-pressed', String(b.dataset.cat === key));
          paintList();
          list.scrollIntoView?.({ block: 'start' });
        },
      },
      label,
    );
  }
  chips.replaceChildren(...categories.map((cat) => chipButton(cat.key, cat.title)));

  function itemRow(item) {
    const badge = h('span', { class: 'oc-incart o-small', data: { item: item.id } });
    const side = h(
      'div',
      { class: 'oc-item__side' },
      h('span', { class: 'oc-price o-num' }, peso(item.price)),
      h('button', { class: 'o-btn o-btn--sm', type: 'button', aria: { label: `Add ${item.name}` }, onClick: () => openItemSheet(c, item) }, 'Add'),
      badge,
    );
    return h(
      'li',
      { class: 'oc-item' },
      h(
        'div',
        { class: 'oc-item__main' },
        h('h3', { class: 'oc-item__name o-wrapword' }, item.name, item.isNew ? h('span', { class: 'oc-new' }, 'New') : null),
        item.desc ? h('p', { class: 'o-muted o-small oc-item__desc' }, item.desc) : null,
      ),
      side,
    );
  }

  function paintList() {
    const query = c.query.trim();
    const wanted = query ? searchItems(query) : (categories.find((cat) => cat.key === c.category)?.items ?? []);
    scope.hidden = !query;
    scope.textContent = query ? `Showing search results for "${query}" from every category. Clear the search to go back to ${categories.find((cat) => cat.key === c.category)?.title ?? 'the menu'}.` : '';
    const sections = categories
      .map((cat) => ({ cat, items: wanted.filter((i) => i.categoryKey === cat.key) }))
      .filter((s) => s.items.length);
    if (!sections.length) {
      list.replaceChildren(
        h(
          'div',
          { class: 'o-empty' },
          h('p', null, query ? 'Nothing matches that. Try another word, or ask our staff.' : 'Nothing here yet.'),
          query
            ? h(
                'button',
                {
                  class: 'o-btn o-btn--ghost o-btn--sm',
                  type: 'button',
                  onClick: () => {
                    c.query = '';
                    search.value = '';
                    paintList();
                  },
                },
                'Clear search',
              )
            : null,
        ),
      );
      results.textContent = 'No items found.';
      return;
    }
    list.replaceChildren(
      ...sections.map(({ cat, items }) =>
        h(
          'section',
          { class: 'oc-cat', aria: { labelledby: `oc-cat-${cat.key}` } },
          h('h2', { class: 'oc-cat__title', id: `oc-cat-${cat.key}` }, cat.title),
          cat.note ? h('p', { class: 'o-muted o-small oc-cat__note' }, cat.note) : null,
          h('ul', { class: 'o-list' }, items.map(itemRow)),
        ),
      ),
    );
    results.textContent = `${wanted.length} ${wanted.length === 1 ? 'item' : 'items'} shown${query ? ' from every category' : ''}.`;
    paintMeta();
  }

  function paintMeta() {
    const session = c.session();
    const cart = c.device.cart;
    const n = cartCount(cart);
    if (session) {
      tableChip.replaceChildren(h('span', null, `Table ${session.table}`), h('span', { class: 'oc-tablechip__action' }, 'Change'));
      tableChip.setAttribute('aria-label', `You are at Table ${session.table}. Change table`);
      const rounds = sessionOrders(c.state(), session.id).filter((o) => o.status !== 'cancelled').length;
      tabBtn.textContent = rounds ? `My table (${rounds})` : 'My table';
    }
    doneSlot.hidden = !canFinish(c);
    cartBtn.replaceChildren(...[h('span', null, n ? `Cart (${n})` : 'Cart'), n ? h('span', { class: 'o-num' }, peso(cartTotal(cart))) : null].filter(Boolean));
    cartBtn.setAttribute('aria-label', n ? `Open cart, ${n} ${n === 1 ? 'item' : 'items'}, ${peso(cartTotal(cart))}` : 'Open cart, empty');
    for (const badge of list.querySelectorAll('.oc-incart')) {
      const q = qtyInCart(cart, badge.dataset.item);
      badge.textContent = q ? `In cart: ${q}` : '';
    }
  }

  const cart = cartPanel(c);
  const tab = tabPanel(c);
  c.live.add(cart);
  c.live.add(tab);

  paintList();
  paintMeta();

  const el = h(
    'div',
    { class: 'oc-shell' },
    h(
      'header',
      { class: 'oc-top' },
      h('div', { class: 'oc-top__row' }, h('img', { class: 'oc-logo oc-logo--sm', src: '/brand/logo-white.svg', alt: "Stefanie's Bar and Restaurant", width: 64, height: 39 }), tableChip),
      h('div', { class: 'oc-top__chips' }, chips),
    ),
    h(
      'div',
      { class: 'oc-layout' },
      h(
        'section',
        { class: 'oc-menu', aria: { label: 'Menu' } },
        heading,
        h('div', { class: 'o-field oc-menu__search' }, h('label', { class: 'o-vh', for: 'oc-search' }, 'Search the menu'), search),
        results,
        scope,
        list,
      ),
      h('aside', { class: 'oc-side', aria: { label: 'Cart and table' } }, cart.el, tab.el),
    ),
    bar,
  );

  return {
    el,
    focus: () => heading.focus({ preventScroll: true }),
    refreshMeta: paintMeta,
  };
}

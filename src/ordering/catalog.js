// Flattens src/data/menu.js into orderable items.
// Rules:
//  - only an entry with a numeric price is in the catalog. Entries with no price on the poster are left out
//    entirely (never shown, never given an invented price) and a category with nothing left is dropped.
//  - items with sizes (pansit bilao) or hot and iced columns (coffee, milk) become one line per variant
//    with the poster price, for example `pansit-bilao:sotanghon:s` or `coffee:white-mocha:iced`.
//  - ids are `categoryKey:slug` (plus `:variant`) and stay the same while the menu data keeps its names.

import { menu } from '../data/menu.js';

const slugify = (text) =>
  String(text)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'item';

const isPrice = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0;
const VARIANT_LABELS = { hot: 'Hot', iced: 'Iced' };

function variantsOf(entry) {
  const out = [];
  if (isPrice(entry.price)) out.push({ variant: null, price: entry.price });
  for (const key of ['hot', 'iced']) {
    if (isPrice(entry[key])) out.push({ variant: key, price: entry[key], label: VARIANT_LABELS[key] });
  }
  for (const [size, price] of Object.entries(entry.sizes || {})) {
    if (isPrice(price)) out.push({ variant: size.toLowerCase(), price, label: size });
  }
  return out;
}

function build() {
  const used = new Set();
  const uniqueId = (base) => {
    let id = base;
    for (let n = 2; used.has(id); n += 1) id = `${base}-${n}`;
    used.add(id);
    return id;
  };

  const categoryOf = (section) => {
    const items = [];
    for (const entry of section.items) {
      const base = `${section.key}:${slugify(entry.name)}`;
      const common = {
        categoryKey: section.key,
        categoryTitle: section.title,
        baseName: entry.name,
        desc: entry.desc || '',
        isNew: Boolean(entry.isNew),
      };
      for (const v of variantsOf(entry)) {
        items.push(
          Object.freeze({
            ...common,
            id: uniqueId(v.variant ? `${base}:${v.variant}` : base),
            name: v.label ? `${entry.name} (${v.label})` : entry.name,
            variant: v.label || null,
            price: v.price,
          }),
        );
      }
    }
    return Object.freeze({ key: section.key, title: section.title, note: section.note || '', items: Object.freeze(items) });
  };

  const categories = menu.map(categoryOf).filter((category) => category.items.length > 0);

  const items = Object.freeze(categories.flatMap((c) => c.items));
  const byId = new Map(items.map((i) => [i.id, i]));
  return Object.freeze({ categories: Object.freeze(categories), items, byId });
}

let cached = null;
const catalog = () => (cached ||= build());

/** { categories: [{ key, title, note, items }], items }. Every item has a price; empty categories are gone. */
export function getCatalog() {
  const { categories, items } = catalog();
  return { categories, items };
}

/** The item for an id, or null. Unknown and non string ids give null. */
export function findItem(id) {
  return typeof id === 'string' ? (catalog().byId.get(id) ?? null) : null;
}

/** Case insensitive, every word must match the name, category or description. Empty query lists everything. */
export function searchItems(query) {
  const words = String(query ?? '')
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  const pool = catalog().items;
  if (!words.length) return [...pool];
  return pool.filter((item) => {
    const hay = `${item.name} ${item.categoryTitle} ${item.desc}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

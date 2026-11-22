import test from 'node:test';
import assert from 'node:assert/strict';
import { getCatalog, findItem, searchItems } from '../../src/ordering/catalog.js';
import { menu } from '../../src/data/menu.js';

test('every orderable item has a numeric price and a unique stable id', () => {
  const { items } = getCatalog();
  assert.ok(items.length > 50);
  const ids = new Set();
  for (const it of items) {
    assert.equal(typeof it.price, 'number');
    assert.ok(it.price > 0);
    assert.ok(!ids.has(it.id), `duplicate id ${it.id}`);
    ids.add(it.id);
    assert.match(it.id, /^[a-z0-9-]+:[a-z0-9-]+/);
  }
});

test('items without a price are left out of the ordering catalog entirely', () => {
  const unpriced = menu.flatMap((s) => s.items.filter((e) => !e.price && !e.hot && !e.iced && !e.sizes).map((e) => ({ key: s.key, name: e.name })));
  assert.ok(unpriced.length > 0, 'the poster data still has unpriced entries');
  const cat = getCatalog();
  const listed = new Set(cat.categories.flatMap((c) => c.items).map((i) => `${i.categoryKey}|${i.baseName}`));
  for (const entry of unpriced) assert.ok(!listed.has(`${entry.key}|${entry.name}`), `${entry.name} must not be listed`);
  assert.equal(findItem('beer-bucket'), null);
  assert.ok(!searchItems('beer bucket').some((i) => i.baseName === 'Beer Bucket'));
  for (const c of cat.categories) for (const it of c.items) assert.ok(it.price > 0);
});

test('categories with no orderable items are dropped', () => {
  const { categories } = getCatalog();
  assert.ok(categories.length > 0);
  for (const c of categories) assert.ok(c.items.length > 0, `${c.key} is empty`);
  const priced = (s) => s.items.some((e) => e.price || e.hot || e.iced || (e.sizes && Object.keys(e.sizes).length));
  assert.equal(categories.length, menu.filter(priced).length);
});

test('ids are stable across calls', () => {
  const a = getCatalog().items.map((i) => i.id);
  const b = getCatalog().items.map((i) => i.id);
  assert.deepEqual(a, b);
});

test('pansit bilao sizes become one item per size with the poster price', () => {
  const sot = findItem('pansit-bilao:sotanghon:s');
  assert.equal(sot.price, 550);
  assert.equal(sot.variant, 'S');
  assert.match(sot.name, /Sotanghon/);
  assert.equal(findItem('pansit-bilao:sotanghon:xl').price, 1050);
});

test('coffee hot and iced columns become variants, single priced items stay plain', () => {
  assert.equal(findItem('coffee:white-mocha:hot').price, 138);
  assert.equal(findItem('coffee:white-mocha:iced').price, 148);
  assert.equal(findItem('coffee:cafe-latte:iced'), null);
  assert.equal(findItem('coffee:cafe-latte:hot').price, 128);
  const sea = menu.find((s) => s.key === 'coffee').items.find((i) => i.price === 158);
  assert.ok(findItem('coffee:stefanie-s-sea-salt-caramel-latte') || getCatalog().items.some((i) => i.price === 158 && i.name === sea.name));
});

test('same item name in different categories gets different ids', () => {
  const ids = getCatalog().items.filter((i) => i.baseName === 'Strawberry').map((i) => i.id);
  assert.ok(ids.length >= 3);
  assert.equal(new Set(ids).size, ids.length);
});

test('findItem rejects unknown and non string ids', () => {
  assert.equal(findItem('nope:nothing'), null);
  assert.equal(findItem(null), null);
  assert.equal(findItem(42), null);
  assert.equal(findItem('__proto__'), null);
});

test('searchItems matches name and category, all tokens, case insensitive', () => {
  const r = searchItems('CARBONARA');
  assert.ok(r.length >= 1);
  assert.ok(r.every((i) => /carbonara/i.test(i.name + i.categoryTitle + (i.desc || ''))));
  assert.ok(searchItems('pasta carbonara').length >= 1);
  assert.equal(searchItems('zzzzqq').length, 0);
  assert.ok(searchItems('').length > 50);
});

test('catalog is frozen so callers cannot change prices', () => {
  const it = getCatalog().items[0];
  assert.throws(() => {
    'use strict';
    it.price = 1;
  });
});

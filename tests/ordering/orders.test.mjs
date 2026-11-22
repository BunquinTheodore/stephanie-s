import test from 'node:test';
import assert from 'node:assert/strict';
import { canTransition, orderTotal, dayKey, statusLabel, cleanText, NEXT_STATUS } from '../../src/ordering/orders.js';
import { OrderingError } from '../../src/ordering/errors.js';

test('legal transitions only go forward one step', () => {
  assert.ok(canTransition('placed', 'preparing'));
  assert.ok(canTransition('preparing', 'ready'));
  assert.ok(canTransition('ready', 'served'));
  assert.ok(!canTransition('placed', 'ready'));
  assert.ok(!canTransition('served', 'ready'));
  assert.ok(!canTransition('ready', 'preparing'));
  assert.ok(!canTransition('served', 'cancelled'));
  assert.ok(!canTransition('cancelled', 'placed'));
  assert.ok(canTransition('placed', 'cancelled'));
  assert.ok(canTransition('ready', 'cancelled'));
  assert.ok(!canTransition('bogus', 'served'));
  assert.equal(NEXT_STATUS.placed, 'preparing');
});

test('orderTotal sums price times qty', () => {
  assert.equal(orderTotal([{ price: 100, qty: 2 }, { price: 50.5, qty: 1 }]), 250.5);
  assert.equal(orderTotal([]), 0);
});

test('dayKey uses Manila time so late night orders stay on the right day', () => {
  assert.equal(dayKey(Date.UTC(2026, 10, 23, 15, 59)), '2026-11-23');
  assert.equal(dayKey(Date.UTC(2026, 10, 23, 16, 0)), '2026-11-24');
});

test('statusLabel differs by audience', () => {
  assert.equal(statusLabel('placed', 'cashier'), 'New');
  assert.equal(statusLabel('placed', 'customer'), 'Received');
  assert.equal(statusLabel('weird'), 'weird');
});

test('cleanText trims, collapses whitespace, strips control characters and enforces length', () => {
  assert.equal(cleanText('  a \n  b\u0001 ', 10, 'Note'), 'a b');
  assert.equal(cleanText(undefined, 10, 'Note'), '');
  assert.throws(() => cleanText('x'.repeat(11), 10, 'Note'), (e) => e instanceof OrderingError && e.code === 'INVALID_TEXT');
  assert.throws(() => cleanText({}, 10, 'Note'), OrderingError);
});

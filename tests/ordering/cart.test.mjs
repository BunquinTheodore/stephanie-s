import test from 'node:test';
import assert from 'node:assert/strict';
import { addToCart } from '../../src/ordering/customer/cart.js';
import { keepsAttemptKey } from '../../src/ordering/customer/attempt.js';
import { OrderingError } from '../../src/ordering/errors.js';
import { LIMITS } from '../../src/ordering/config.js';
import { firstItems } from './helpers.mjs';

const [A] = firstItems(1);

test('addToCart merges lines under the limit', () => {
  const one = addToCart([], { itemId: A.id, qty: 3 });
  const two = addToCart(one.cart, { itemId: A.id, qty: 4 });
  assert.equal(two.error, null);
  assert.equal(two.cart[0].qty, 7);
});

test('addToCart reports an error instead of silently capping the merged quantity', () => {
  const start = addToCart([], { itemId: A.id, qty: LIMITS.qtyMax - 1 }).cart;
  const r = addToCart(start, { itemId: A.id, qty: 3 });
  assert.ok(r.error && r.error.includes(String(LIMITS.qtyMax)), r.error);
  assert.equal(r.cart, start);
  assert.equal(addToCart(start, { itemId: A.id, qty: 1 }).cart[0].qty, LIMITS.qtyMax);
});

test('a retry after STORAGE_CONFLICT keeps the attempt key, validation errors clear it', () => {
  assert.equal(keepsAttemptKey(new OrderingError('STORAGE_CONFLICT', 'x')), true);
  assert.equal(keepsAttemptKey(new Error('network')), true);
  for (const c of ['INVALID_QTY', 'UNKNOWN_ITEM', 'EMPTY_ORDER', 'INVALID_TEXT', 'TOO_MANY_LINES']) {
    assert.equal(keepsAttemptKey(new OrderingError(c, 'x')), false, c);
  }
});

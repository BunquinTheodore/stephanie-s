import test from 'node:test';
import assert from 'node:assert/strict';
import { peso, roundMoney } from '../../src/ordering/money.js';

test('peso formats integers and decimals', () => {
  assert.equal(peso(1234), '₱1,234');
  assert.equal(peso(0), '₱0');
  assert.equal(peso(1234.5), '₱1,234.50');
  assert.equal(peso(99.999), '₱100');
});
test('peso is safe for garbage', () => {
  assert.equal(peso(NaN), '₱0');
  assert.equal(peso(undefined), '₱0');
  assert.equal(peso('12'), '₱12');
});
test('roundMoney avoids float drift', () => {
  assert.equal(roundMoney(0.1 + 0.2), 0.3);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { sha256Hex, hashPin, createPinRecord, verifyPin, isValidPinFormat, makeSalt } from '../../src/ordering/pin.js';

test('pure JS sha256 matches node crypto', async () => {
  for (const text of ['', 'abc', 'a'.repeat(55), 'a'.repeat(56), 'a'.repeat(64), 'a'.repeat(200), 'peso ₱ and ünïcode']) {
    const expected = createHash('sha256').update(text, 'utf8').digest('hex');
    assert.equal(sha256Hex(text), expected, text.slice(0, 10));
  }
});

test('isValidPinFormat accepts 4 to 6 digits only', () => {
  for (const ok of ['1234', '12345', '123456']) assert.ok(isValidPinFormat(ok));
  for (const bad of ['123', '1234567', 'abcd', '12 34', '', null, undefined, 1234]) assert.ok(!isValidPinFormat(bad), String(bad));
});

test('record verifies the right pin and rejects the wrong one', async () => {
  const rec = await createPinRecord('4821');
  assert.equal(typeof rec.salt, 'string');
  assert.match(rec.hash, /^[0-9a-f]{64}$/);
  assert.equal(await verifyPin('4821', rec), true);
  assert.equal(await verifyPin('4822', rec), false);
  assert.equal(await verifyPin('', rec), false);
  assert.equal(await verifyPin('4821', null), false);
  assert.equal(await verifyPin('4821', { salt: 1 }), false);
});

test('salts differ so equal pins hash differently', async () => {
  const a = await createPinRecord('1111');
  const b = await createPinRecord('1111');
  assert.notEqual(a.salt, b.salt);
  assert.notEqual(a.hash, b.hash);
  assert.notEqual(makeSalt(), makeSalt());
});

test('createPinRecord rejects bad formats', async () => {
  await assert.rejects(() => createPinRecord('12'), /digits/);
});

test('fallback (no crypto.subtle) gives the same hash as subtle', async () => {
  const withSubtle = await hashPin('9090', 'salty');
  const real = globalThis.crypto;
  Object.defineProperty(globalThis, 'crypto', { value: {}, configurable: true });
  try {
    assert.equal(await hashPin('9090', 'salty'), withSubtle);
  } finally {
    Object.defineProperty(globalThis, 'crypto', { value: real, configurable: true });
  }
});

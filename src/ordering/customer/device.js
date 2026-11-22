// What this phone remembers between visits: its table, its tab, the guest name and an unsent cart.
// Stored under STORAGE_KEYS.device. Every read and write is guarded, because storage can be blocked.

import { LIMITS, STORAGE_KEYS } from '../config.js';

export const emptyDevice = () => ({ table: null, sessionId: null, name: '', cart: [], orderNote: '' });

const text = (value, max) => (typeof value === 'string' ? value.slice(0, max) : '');

export function loadDevice() {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEYS.device);
    if (!raw) return emptyDevice();
    const data = JSON.parse(raw);
    if (!data || typeof data !== 'object') return emptyDevice();
    return {
      table: Number.isInteger(data.table) && data.table > 0 ? data.table : null,
      sessionId: typeof data.sessionId === 'string' ? data.sessionId : null,
      name: text(data.name, LIMITS.nameMax),
      cart: Array.isArray(data.cart) ? data.cart : [],
      orderNote: text(data.orderNote, LIMITS.noteMax),
    };
  } catch {
    return emptyDevice();
  }
}

/** Returns false when the browser refused the write (private mode, full storage). */
export function saveDevice(device) {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEYS.device, JSON.stringify(device));
    return true;
  } catch {
    return false;
  }
}

/** A fresh idempotency key for one order attempt. */
export const newAttemptKey = () => `c_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;

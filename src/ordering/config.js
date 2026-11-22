// Shared constants for the ordering system. No browser globals, safe to import from node tests.

export const SCHEMA_VERSION = 1;

export const DEFAULT_TABLE_COUNT = 20;
export const MIN_TABLES = 1;
export const MAX_TABLES = 99;

export const PAYMENT_METHODS = Object.freeze(['Cash', 'GCash', 'Maribank', 'GoTyme']);

export const LIMITS = Object.freeze({
  qtyMin: 1,
  qtyMax: 20,
  noteMax: 140,
  nameMax: 40,
  maxLines: 40,
  keyMax: 80,
  pinMin: 4,
  pinMax: 6,
  maxCash: 10_000_000,
});

export const ORDER_STATUSES = Object.freeze(['placed', 'preparing', 'ready', 'served', 'cancelled']);
export const SESSION_KINDS = Object.freeze(['table', 'takeout']);
export const ORDER_SOURCES = Object.freeze(['customer', 'cashier']);

export const STORAGE_KEYS = Object.freeze({
  /** Shared state: sessions, orders, settings. Same key on the customer and cashier pages. */
  state: 'stf-ordering-state-v1',
  /** Per device: which table and session this phone is on, plus an unsent cart. */
  device: 'stf-ordering-device-v1',
  /** Per device cashier preferences (sound on or off). The PIN itself lives in the shared state. */
  cashier: 'stf-ordering-cashier-v1',
});

export const CHANNEL_NAME = 'stf-ordering';

/** Shown on both apps while the only adapter is the same device one. Remove when a server adapter ships. */
export const LOCAL_MODE_NOTICE = 'Demo mode: orders only reach the cashier screen on this same device and browser. Other phones are not connected yet.';

/** Order numbers restart at midnight in the restaurant's time zone (Asia/Manila, UTC+8, no DST). */
export const TIME_ZONE_OFFSET_MINUTES = 8 * 60;

/** Paid sessions and their orders are removed by PRUNE after this long. */
export const PRUNE_AFTER_MS = 2 * 24 * 60 * 60 * 1000;

/** An open tab with no orders at all is removed by PRUNE after this long (a guest who only picked a table). */
export const STALE_EMPTY_SESSION_MS = 30 * 60 * 1000;

export const TAKEOUT_LABEL = 'Takeout';

// Pure helpers for orders: statuses, totals, text cleaning, line validation and order building.
// Nothing here touches the DOM or storage.

import { LIMITS, ORDER_SOURCES, TIME_ZONE_OFFSET_MINUTES } from './config.js';
import { OrderingError } from './errors.js';
import { findItem } from './catalog.js';
import { roundMoney } from './money.js';

export const STATUS_LABELS = Object.freeze({
  cashier: { placed: 'New', preparing: 'Preparing', ready: 'Ready', served: 'Served', cancelled: 'Cancelled' },
  customer: { placed: 'Received', preparing: 'Preparing', ready: 'Ready', served: 'Served', cancelled: 'Cancelled' },
});

/** Forward path. Cancel is allowed from placed, preparing and ready only. */
export const NEXT_STATUS = Object.freeze({ placed: 'preparing', preparing: 'ready', ready: 'served' });
const CANCELLABLE = new Set(['placed', 'preparing', 'ready']);

export const statusLabel = (status, audience = 'cashier') => STATUS_LABELS[audience]?.[status] ?? String(status);

export function canTransition(from, to) {
  if (to === 'cancelled') return CANCELLABLE.has(from);
  return NEXT_STATUS[from] === to;
}

export const isActiveStatus = (status) => status === 'placed' || status === 'preparing' || status === 'ready';

export const lineTotal = (line) => roundMoney(line.price * line.qty);
export const orderTotal = (items) => roundMoney(items.reduce((sum, line) => sum + line.price * line.qty, 0));

/** "YYYY-MM-DD" in restaurant time, so order numbers restart at local midnight. */
export function dayKey(timestamp) {
  return new Date(timestamp + TIME_ZONE_OFFSET_MINUTES * 60_000).toISOString().slice(0, 10);
}

/** Trim, collapse whitespace, drop control characters, enforce the length. Throws INVALID_TEXT. */
export function cleanText(value, max, label) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw new OrderingError('INVALID_TEXT', `${label} must be text.`);
  const text = value
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (text.length > max) throw new OrderingError('INVALID_TEXT', `${label} can be at most ${max} characters.`);
  return text;
}

/** Validates raw cart lines and prices them from the catalog. Returns frozen free copies. Throws typed errors. */
export function priceLines(rawLines) {
  if (!Array.isArray(rawLines) || rawLines.length === 0) {
    throw new OrderingError('EMPTY_ORDER', 'Add at least one item before placing the order.');
  }
  if (rawLines.length > LIMITS.maxLines) {
    throw new OrderingError('TOO_MANY_LINES', `An order can have at most ${LIMITS.maxLines} different items.`);
  }
  return rawLines.map((raw) => {
    const item = findItem(raw?.itemId);
    if (!item) {
      throw new OrderingError('UNKNOWN_ITEM', 'One of the items is no longer available. Please remove it and try again.');
    }
    const qty = raw.qty;
    if (!Number.isInteger(qty) || qty < LIMITS.qtyMin || qty > LIMITS.qtyMax) {
      throw new OrderingError('INVALID_QTY', `Quantity must be a whole number from ${LIMITS.qtyMin} to ${LIMITS.qtyMax}.`);
    }
    const note = cleanText(raw.note, LIMITS.noteMax, 'Item note');
    return { itemId: item.id, name: item.name, price: item.price, qty, note };
  });
}

export function validateSource(source) {
  const value = source ?? 'customer';
  if (!ORDER_SOURCES.includes(value)) throw new OrderingError('INVALID_ACTION', 'Unknown order source.');
  return value;
}

/** Builds a new order object (status placed). `no` and `id` come from the reducer. */
export function buildOrder({ id, no, session, source, customerName, note, items, now }) {
  return {
    id,
    no,
    sessionId: session.id,
    table: session.table,
    source,
    status: 'placed',
    customerName,
    note,
    items,
    total: orderTotal(items),
    createdAt: now,
    updatedAt: now,
    history: [{ status: 'placed', at: now }],
  };
}

// Cart helpers for the customer portal. Pure and immutable: every function returns a new cart.
// A cart is an array of { itemId, qty, note }. Lines with the same item and the same note are merged.

import { LIMITS } from '../config.js';
import { findItem } from '../catalog.js';
import { roundMoney } from '../money.js';

const sameLine = (a, b) => a.itemId === b.itemId && a.note === b.note;
const clampQty = (qty) => Math.min(LIMITS.qtyMax, Math.max(LIMITS.qtyMin, Math.floor(Number(qty) || LIMITS.qtyMin)));

/** Returns { cart, error } where error is a short message when the line could not be added. */
export function addToCart(cart, { itemId, qty = 1, note = '' }) {
  const cleanNote = String(note ?? '').replace(/\s+/g, ' ').trim().slice(0, LIMITS.noteMax);
  const line = { itemId, qty: clampQty(qty), note: cleanNote };
  const at = cart.findIndex((l) => sameLine(l, line));
  if (at >= 0) {
    const total = cart[at].qty + line.qty;
    if (total > LIMITS.qtyMax) {
      const room = LIMITS.qtyMax - cart[at].qty;
      const tail = room > 0 ? `You can add ${room} more.` : 'You cannot add more of it.';
      return { cart, error: `You already have ${cart[at].qty} of this in your cart and one line holds up to ${LIMITS.qtyMax}. ${tail}` };
    }
    const merged = { ...cart[at], qty: total };
    return { cart: cart.map((l, i) => (i === at ? merged : l)), error: null };
  }
  if (cart.length >= LIMITS.maxLines) {
    return { cart, error: `One order can hold up to ${LIMITS.maxLines} different items. Please place this one first.` };
  }
  return { cart: [...cart, line], error: null };
}

/** A quantity below 1 removes the line. Above the limit it stops at the limit. */
export function setLineQty(cart, index, qty) {
  if (!cart[index]) return cart;
  if (qty < LIMITS.qtyMin) return removeLine(cart, index);
  return cart.map((l, i) => (i === index ? { ...l, qty: clampQty(qty) } : l));
}

export const removeLine = (cart, index) => cart.filter((_, i) => i !== index);

export const cartCount = (cart) => cart.reduce((sum, l) => sum + l.qty, 0);

export function cartTotal(cart) {
  return roundMoney(cart.reduce((sum, l) => sum + (findItem(l.itemId)?.price ?? 0) * l.qty, 0));
}

export const qtyInCart = (cart, itemId) => cart.reduce((sum, l) => (l.itemId === itemId ? sum + l.qty : sum), 0);

/** Validates a stored cart. Unknown items (the menu changed) are dropped and counted. */
export function cleanCart(raw) {
  if (!Array.isArray(raw)) return { cart: [], removed: 0 };
  let removed = 0;
  let cart = [];
  for (const entry of raw) {
    const valid = entry && typeof entry.itemId === 'string' && findItem(entry.itemId);
    if (!valid) {
      removed += 1;
      continue;
    }
    cart = addToCart(cart, { itemId: entry.itemId, qty: entry.qty, note: typeof entry.note === 'string' ? entry.note : '' }).cart;
  }
  return { cart, removed };
}

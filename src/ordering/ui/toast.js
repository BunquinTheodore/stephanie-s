// Toasts in a polite live region so screen readers announce them. Newest at the bottom, auto dismiss.
//   toast('Order placed'); toast('Could not save', { kind: 'error', duration: 6000 });

import { h } from './h.js';

const DEFAULT_MS = 3800;
const MAX_VISIBLE = 3;
let region = null;

function ensureRegion() {
  if (region && region.isConnected) return region;
  region = h('div', { class: 'o-toasts', role: 'status', aria: { live: 'polite', atomic: 'false' } });
  document.body.appendChild(region);
  return region;
}

export function toast(message, { kind = 'info', duration = DEFAULT_MS } = {}) {
  const host = ensureRegion();
  const el = h('div', { class: ['o-toast', `o-toast--${kind}`] }, h('span', { class: 'o-toast__mark', aria: { hidden: 'true' } }, kind === 'error' ? '!' : kind === 'success' ? '✓' : 'i'), h('span', null, message));
  host.appendChild(el);
  while (host.children.length > MAX_VISIBLE) host.firstElementChild.remove();
  const remove = () => el.remove();
  if (duration > 0) setTimeout(remove, duration);
  el.addEventListener('click', remove);
  return remove;
}

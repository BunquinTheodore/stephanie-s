// Focus helpers: a trap for dialogs and sheets, and a way to hand focus back afterwards.

const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

export const focusableIn = (root) =>
  [...root.querySelectorAll(FOCUSABLE)].filter((el) => !el.hidden && el.getClientRects().length > 0);

/** Keeps Tab and Shift Tab inside root. Returns a function that releases the trap. */
export function trapFocus(root) {
  const onKey = (event) => {
    if (event.key !== 'Tab') return;
    const items = focusableIn(root);
    if (!items.length) {
      event.preventDefault();
      root.focus();
      return;
    }
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;
    if (event.shiftKey && (active === first || !root.contains(active))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (active === last || !root.contains(active))) {
      event.preventDefault();
      first.focus();
    }
  };
  root.addEventListener('keydown', onKey);
  return () => root.removeEventListener('keydown', onKey);
}

/** Focus the first element marked data-autofocus, else the first focusable, else the container. */
export function focusFirst(root) {
  const target = root.querySelector('[data-autofocus]') || focusableIn(root)[0] || root;
  target.focus({ preventScroll: true });
}

/** Remember the focused element and return a function that puts focus back on it, if it is still on the page. */
export function rememberFocus() {
  const el = document.activeElement;
  return () => {
    if (el && el !== document.body && el.isConnected && typeof el.focus === 'function') el.focus({ preventScroll: true });
  };
}

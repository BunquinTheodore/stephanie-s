// Sign in for the cashier when the apps run on the live database. Email and password are checked by Firebase.
// The browser keeps the session, so staff only type them again after pressing Lock (sign out).

import { h, mount } from '../ui/index.js';
import { friendlyMessage } from '../errors.js';

function field(id, label, type, autocomplete) {
  const input = h('input', { class: 'o-input', id, type, autocomplete, spellcheck: 'false', required: true });
  return { input, node: h('div', { class: 'o-field' }, h('label', { class: 'o-label', for: id }, label), input) };
}

/** Renders the sign in form into root. onUnlock runs after a successful sign in. Returns a cleanup function. */
export function renderCloudGate({ root, auth, prime, onUnlock, notice = '' }) {
  const email = field('c-email', 'Email', 'email', 'username');
  const password = field('c-password', 'Password', 'password', 'current-password');
  const error = h('p', { class: 'o-error', role: 'alert', hidden: !notice }, notice);
  const submit = h('button', { class: 'o-btn o-btn--solid o-btn--block o-btn--lg', type: 'submit' }, 'Sign in');
  let busy = false;

  const showError = (message) => {
    error.textContent = message;
    error.hidden = !message;
  };

  async function onSubmit(event) {
    event.preventDefault();
    if (busy) return;
    const address = email.input.value.trim();
    if (!address || !password.input.value) {
      showError('Enter your email and password.');
      return;
    }
    busy = true;
    submit.disabled = true;
    showError('');
    await prime?.();
    try {
      await auth.signIn(address, password.input.value);
      password.input.value = '';
      onUnlock();
    } catch (e) {
      showError(friendlyMessage(e));
      password.input.value = '';
      password.input.focus();
    } finally {
      busy = false;
      submit.disabled = false;
    }
  }

  const form = h(
    'form',
    { class: 'c-gate__form o-stack', onSubmit, novalidate: true },
    h('p', { class: 'o-eyebrow' }, 'STAFF ONLY'),
    h('h1', { class: 'o-title o-title--sm' }, 'Sign in'),
    h('p', { class: 'o-muted o-small' }, 'Use the cashier account to open the cashier board.'),
    email.node,
    password.node,
    error,
    submit,
  );
  mount(root, h('main', { class: 'c-gate' }, h('div', { class: 'o-card c-gate__card' }, form)));
  email.input.focus();
  return () => {};
}

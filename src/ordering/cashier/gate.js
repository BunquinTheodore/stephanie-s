// PIN gate: create a PIN on first run, otherwise unlock. A convenience lock for the device, not real security.

import { h, mount } from '../ui/index.js';
import { createPinRecord, isValidPinFormat, verifyPin } from '../pin.js';
import { friendlyMessage } from '../errors.js';
import { LIMITS } from '../config.js';

const MAX_DELAY_S = 8;

function pinField(id, label, autocomplete) {
  const input = h('input', {
    class: 'o-input c-pin',
    id,
    type: 'password',
    inputmode: 'numeric',
    pattern: '[0-9]*',
    autocomplete,
    maxlength: String(LIMITS.pinMax),
    spellcheck: 'false',
    required: true,
  });
  return { input, node: h('div', { class: 'o-field' }, h('label', { class: 'o-label', for: id }, label), input) };
}

/** Render the gate into root. onUnlock is called after a correct PIN (or a new one was created). */
export function renderGate({ root, store, onUnlock, prime }) {
  const hasPin = Boolean(store.getState().settings.pin);
  let failures = 0;
  let lockedUntil = 0;
  let timer = null;

  const error = h('p', { class: 'o-error', role: 'alert', hidden: true });
  const showError = (message) => {
    error.textContent = message;
    error.hidden = !message;
  };

  const pin = pinField('c-pin', hasPin ? 'PIN' : `New PIN, ${LIMITS.pinMin} to ${LIMITS.pinMax} digits`, hasPin ? 'current-password' : 'new-password');
  const confirm = hasPin ? null : pinField('c-pin2', 'Repeat the PIN', 'new-password');
  const submit = h('button', { class: 'o-btn o-btn--solid o-btn--block o-btn--lg', type: 'submit' }, hasPin ? 'Unlock' : 'Save PIN and start');

  const countdown = () => {
    const left = Math.ceil((lockedUntil - Date.now()) / 1000);
    if (left > 0) {
      submit.disabled = true;
      showError(`Wrong PIN. Try again in ${left} s.`);
      timer = setTimeout(countdown, 250);
      return;
    }
    submit.disabled = false;
    showError('');
  };

  async function onSubmit(event) {
    event.preventDefault();
    if (Date.now() < lockedUntil) return;
    const value = pin.input.value.trim();
    if (!isValidPinFormat(value)) {
      showError(`Use ${LIMITS.pinMin} to ${LIMITS.pinMax} digits.`);
      pin.input.setAttribute('aria-invalid', 'true');
      return;
    }
    pin.input.removeAttribute('aria-invalid');
    submit.disabled = true;
    await prime?.();
    try {
      if (hasPin) {
        const ok = await verifyPin(value, store.getState().settings.pin);
        if (!ok) {
          failures += 1;
          lockedUntil = Date.now() + Math.min(MAX_DELAY_S, failures) * 1000;
          pin.input.value = '';
          pin.input.setAttribute('aria-invalid', 'true');
          countdown();
          pin.input.focus();
          return;
        }
      } else {
        if (value !== confirm.input.value.trim()) {
          showError('The two PINs do not match.');
          confirm.input.setAttribute('aria-invalid', 'true');
          submit.disabled = false;
          return;
        }
        const record = await createPinRecord(value);
        if (store.getState().settings.pin) {
          showError('A PIN was just set on another screen. Reload this page and enter that PIN.');
          submit.disabled = false;
          return;
        }
        await store.dispatch({ type: 'SET_SETTINGS', pin: record });
      }
      clearTimeout(timer);
      onUnlock();
    } catch (e) {
      showError(friendlyMessage(e));
      submit.disabled = false;
    }
  }

  const form = h(
    'form',
    { class: 'c-gate__form o-stack', onSubmit, novalidate: true },
    h('p', { class: 'o-eyebrow' }, hasPin ? 'STAFF ONLY' : 'FIRST TIME SETUP'),
    h('h1', { class: 'o-title o-title--sm' }, hasPin ? 'Enter your PIN' : 'Create a PIN'),
    h(
      'p',
      { class: 'o-muted o-small' },
      hasPin ? 'Enter the PIN to open the cashier board.' : 'This PIN locks the cashier board on this device. It is a convenience lock, not a security system.',
    ),
    pin.node,
    confirm?.node,
    error,
    submit,
  );
  mount(root, h('main', { class: 'c-gate' }, h('div', { class: 'o-card c-gate__card' }, form)));
  pin.input.focus();
  return () => clearTimeout(timer);
}

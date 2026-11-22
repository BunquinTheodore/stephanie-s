// Safe DOM builder. Text always goes in through text nodes, never innerHTML, so names and notes typed by
// guests cannot inject markup. Props named innerHTML and outerHTML are refused on purpose.
//
//   h('button', { class: 'o-btn', type: 'button', onClick: fn, aria: { label: 'Close' }, data: { id: 3 } }, 'Close')
//   h('ul', null, items.map((i) => h('li', null, i.name)))

const FORBIDDEN = new Set(['innerHTML', 'outerHTML', 'srcdoc']);
const URL_ATTRS = new Set(['href', 'src', 'action', 'formaction']);
const SAFE_URL = /^(?:https?:|mailto:|tel:|\/|#|\.{0,2}\/|[\w-]+(?:[/?#]|$))/i;

function applyProp(el, name, value) {
  if (value === undefined || value === null || value === false) return;
  if (FORBIDDEN.has(name)) throw new Error(`h(): ${name} is not allowed, pass text as a child instead.`);
  if (name === 'class' || name === 'className') {
    el.className = Array.isArray(value) ? value.filter(Boolean).join(' ') : String(value);
  } else if (name === 'style' && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if (k.startsWith('--')) el.style.setProperty(k, String(v));
      else el.style[k] = String(v);
    }
  } else if (name === 'data' || name === 'dataset') {
    for (const [k, v] of Object.entries(value)) if (v !== undefined && v !== null) el.dataset[k] = String(v);
  } else if (name === 'aria') {
    for (const [k, v] of Object.entries(value)) if (v !== undefined && v !== null) el.setAttribute(`aria-${k}`, String(v));
  } else if (/^on[A-Z]/.test(name)) {
    if (typeof value !== 'function') throw new Error(`h(): ${name} needs a function.`);
    el.addEventListener(name.slice(2).toLowerCase(), value);
  } else if (URL_ATTRS.has(name)) {
    if (!SAFE_URL.test(String(value).trim())) throw new Error(`h(): unsafe ${name} value.`);
    el.setAttribute(name, String(value));
  } else if (value === true) {
    el.setAttribute(name, '');
  } else if (name === 'value' || name === 'checked' || name === 'disabled' || name === 'selected') {
    el[name] = value;
  } else {
    el.setAttribute(name, String(value));
  }
}

function appendChildren(parent, children) {
  for (const child of children) {
    if (child === null || child === undefined || child === false || child === true) continue;
    if (Array.isArray(child)) appendChildren(parent, child);
    else if (typeof Node !== 'undefined' && child instanceof Node) parent.appendChild(child);
    else parent.appendChild(document.createTextNode(String(child)));
  }
}

export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  if (props) for (const [name, value] of Object.entries(props)) applyProp(el, name, value);
  appendChildren(el, children);
  return el;
}

/** Replace everything inside parent with the given children. */
export function mount(parent, ...children) {
  const fragment = document.createDocumentFragment();
  appendChildren(fragment, children);
  parent.replaceChildren(fragment);
  return parent;
}

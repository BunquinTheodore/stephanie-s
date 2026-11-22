// The "Done ordering" button. It only shows once the table has at least one order that is not cancelled.

import { sessionOrders } from '../selectors.js';
import { h } from '../ui/index.js';

export const canFinish = (c) => {
  const session = c.session();
  return Boolean(session && session.status === 'open' && !session.doneAt && sessionOrders(c.state(), session.id).some((o) => o.status !== 'cancelled'));
};

export const doneButton = (c, { block = false } = {}) =>
  h('button', { class: ['o-btn', 'o-btn--solid', block && 'o-btn--block', 'oc-donebtn'], type: 'button', onClick: () => c.finishOrdering() }, 'Done ordering');

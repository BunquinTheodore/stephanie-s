// Sheet openers for the cart and the table tab. On phones these are bottom sheets; the same panels
// sit in the side column from 900px, so the panel code is shared.

import { openSheet } from '../ui/index.js';
import { cartPanel } from './cartPanel.js';
import { tabPanel } from './tabPanel.js';

function open(c, title, make, remember) {
  const panel = make(c, { titled: false });
  c.live.add(panel);
  let sheet = null;
  sheet = openSheet({
    title,
    content: panel.el,
    onClose: () => {
      c.live.delete(panel);
      c.sheets.delete(sheet);
      panel.destroy?.();
      remember(null);
    },
  });
  c.sheets.add(sheet);
  remember(sheet);
  return sheet;
}

export const openCartSheet = (c) =>
  open(c, 'Your cart', cartPanel, (sheet) => {
    c.cartSheet = sheet;
  });

export const openTabSheet = (c) => open(c, 'My table', tabPanel, () => {});

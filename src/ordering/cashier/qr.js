// Table QR codes. This module is loaded on demand (dynamic import from the settings view) so the QR library
// never lands in the bundle of the other views. Each code encodes the absolute address ORIGIN/order/?table=N.

import qrcode from 'qrcode-generator';
import { h } from '../ui/index.js';
import { site } from '../../data/site.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const QUIET_ZONE = 4;

export const tableUrl = (origin, table) => `${origin}/order/?table=${table}`;

/** Build one SVG node for the text. Dark modules are drawn as a single path. */
export function qrSvg(text) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const count = qr.getModuleCount();
  let d = '';
  for (let row = 0; row < count; row += 1) {
    for (let col = 0; col < count; col += 1) {
      if (qr.isDark(row, col)) d += `M${col + QUIET_ZONE} ${row + QUIET_ZONE}h1v1h-1z`;
    }
  }
  const size = count + QUIET_ZONE * 2;
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${size} ${size}`);
  svg.setAttribute('role', 'img');
  svg.setAttribute('shape-rendering', 'crispEdges');
  svg.setAttribute('class', 'c-qr__svg');
  const bg = document.createElementNS(SVG_NS, 'rect');
  bg.setAttribute('width', String(size));
  bg.setAttribute('height', String(size));
  bg.setAttribute('fill', '#ffffff');
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', d);
  path.setAttribute('fill', '#000000');
  svg.append(bg, path);
  return svg;
}

/** One page per table, ink on white. */
export function buildQrPages(origin, from, to) {
  const pages = [];
  for (let table = from; table <= to; table += 1) {
    const url = tableUrl(origin, table);
    const svg = qrSvg(url);
    svg.setAttribute('aria-label', `QR code for table ${table}`);
    pages.push(
      h(
        'article',
        { class: 'c-qr', data: { table } },
        h('p', { class: 'c-qr__brand' }, site.name),
        h('h2', { class: 'c-qr__table' }, `Table ${table}`),
        svg,
        h('p', { class: 'c-qr__cta' }, 'Scan to order from your phone'),
        h('p', { class: 'c-qr__url' }, url),
      ),
    );
  }
  return h('div', { class: 'c-qr-sheet' }, pages);
}

# Ordering system: plan and flow

Two apps inside the existing Vite multi page site, sharing one data layer. Inspired by the "SmartMenu" pitch
video: a QR code on the table, the customer orders from their phone, the cashier sees the order live.

| App | Route | Who | Device |
|---|---|---|---|
| Customer portal | `/order/` (QR link: `/order/?table=4`) | guests, one phone per person or per table | phone first, works up to desktop |
| Cashier portal | `/cashier/` | cashier, kitchen | tablet or desktop first, works on a phone |

Both pages are `noindex`, are not in the site nav and are not in sitemap.xml.

## Core idea: one tab per table
The guest must enter their table before they can order. That number is the key.
- Table N has at most one OPEN session (the table's tab) at any time.
- Entering table N finds the open session or creates it. Every phone at that table joins the same session, so
  no duplicate portals or split bills appear. All orders (rounds) land on that one tab.
- The cashier closes the session after payment. The next guest at that table starts a fresh session.
- A device remembers its table and session (localStorage) so a refresh never asks again. If the cashier closes the
  tab, the device shows a thank you screen and returns to table entry.
- Cashier created orders: for a table (joins that table's session) or Takeout (its own one order session).

## Data model (plain JSON, versioned `v: 1`)
```
state = {
  v: 1,
  settings: { tableCount: 14, pin: null | { salt, hash } },
  counters: { 'YYYY-MM-DD': n },            // order numbers restart every day, shown as #26
  sessions: { [id]: Session },
  orders:   { [id]: Order },
  version: n                                 // bumped on every change, used by subscribers
}
Session = { id, kind: 'table'|'takeout', table: number|null, label, status: 'open'|'paid',
            openedAt, closedAt|null, payment: null | { method, total, tendered|null, change|null, paidAt },
            doneAt: ms|null, doneBy: string|null }      // doneAt set = guest tapped Done ordering (Ready to pay)
Order   = { id, no, sessionId, table, source: 'customer'|'cashier', status, customerName, note,
            items: [{ itemId, name, price, qty, note }], total, createdAt, updatedAt,
            history: [{ status, at }] }
status  = 'placed' -> 'preparing' -> 'ready' -> 'served'      ('cancelled' from placed|preparing|ready)
```
Item name and price are copied into the order at placement, so later menu edits never change an old order.

## Module contract (`src/ordering/`)
- `config.js`: table count default, payment methods `['Cash','GCash','Maribank','GoTyme']`, limits (qty 1 to 20, note 140
  chars, name 40 chars, max 40 lines per order), storage keys.
- `money.js`: `peso(n)` formats as ₱1,234 (and ₱1,234.50 when needed).
- `catalog.js`: flattens `src/data/menu.js` into orderable items with stable ids `categoryKey:slug`.
  Items with no price on the poster are left out of the ordering system completely (not listed, not searchable, no
  "Ask our staff" rows) and are never given an invented price. A category with no priced item is dropped. The public
  site pages still show them because `src/data/menu.js` is untouched.
- `orders.js`: pure functions. Status labels, `canTransition`, `orderTotal`, validation, `buildOrder`.
- `reducer.js`: `reduce(state, action) -> newState`. Pure. Actions: `JOIN_TABLE`, `PLACE_ORDER`, `SET_ORDER_STATUS`,
  `CANCEL_ORDER`, `FINISH_ORDERING` (guest is done, sets `doneAt`), `REOPEN_ORDERING` (clears it), `PAY_SESSION` (closes the session), `SET_SETTINGS`, `PRUNE`.
- `store.js`: `createStore(adapter)`: `getState()`, `subscribe(fn)`, `dispatch(action)`.
- `adapters/local.js`: localStorage + BroadcastChannel + `storage` event, serialised with `navigator.locks` when present.
  This syncs every tab and window of one browser on one device. To sync phones with a cashier tablet, add an adapter
  with the same interface (`load()`, `commit(reducerFn)`, `onChange(cb)`) backed by a server. Prices must then be
  recomputed on the server from the catalog, never trusted from the client.
- `ui/`: shared helpers (`h()` DOM builder that only uses `textContent`, never `innerHTML` with user text), toasts,
  bottom sheet or dialog, focus trap, beep.
- `src/styles/ordering.css`: shared tokens and components for both apps (monochrome, glass, Cormorant Garamond
  headings, Manrope body, ink and white and gray only).
- Entry scripts: `src/pages/order.js` and `src/pages/cashier.js`, modules in `src/ordering/customer/` and
  `src/ordering/cashier/`.

## Customer flow
1. Open `/order/` (or scan the QR, which pre fills the table).
2. Table step (cannot be skipped): grid of tables 1 to N plus a number input. Confirm shows
   "Table 4". If a tab is already open: "Table 4 already has an open tab. You will order on the same tab."
   Optional name field ("Your name, optional").
3. Menu: sticky header (table chip, cart button with count), search, category chips (horizontal scroll, no "All"
   chip: the first category is selected and the choice sticks while browsing), item rows with name, description,
   price, add button. Typing in search shows matches from every category with a label saying so; clearing it returns
   to the selected category. Item sheet: quantity, note ("No onions"), add to cart.
4. Cart sheet: lines with quantity steppers, remove, order note, total, "Place order". Validation messages inline.
5. After placing: confirmation with order number and a live tracker (Received, Preparing, Ready, Served).
   Status changes from the cashier appear without refresh.
6. "My table" view: every round on the tab, each with its status, and the running total. Text:
   "Pay at the counter when you are done." Once the tab has a non cancelled order a "Done ordering" button shows here
   and in the bottom bar.
7a. Done ordering: the button opens a confirm ("Finish your order? You can still reach the cashier for changes"),
   then `FINISH_ORDERING` sets `doneAt` (idempotent, rejected for closed tabs and tabs with no active order). Every
   phone on the table switches live to a full screen thank you: order summary (numbers, items, total), "Please pay
   at the counter. A staff member will bring your orders." and the table number. The menu and cart are not reachable
   until the guest taps "Order more" (`REOPEN_ORDERING`). A customer order is also refused by the reducer while the
   tab is done; a cashier order on a done tab clears `doneAt`. The cashier closing the tab shows the usual closed screen.
7. Change table (confirm dialog) and the closed tab thank you state.

## Cashier flow
1. PIN gate. First run asks to create a 4 to 6 digit PIN. The PIN is a convenience lock for the device, not real
   security (static site). Lock button in the header.
2. Header: today's orders, today's sales, live indicator, sound toggle, lock.
3. Views (tabs on tablet/desktop, bottom bar on phone):
   - Orders: columns New, Preparing, Ready, Served on wide screens; one column with a status filter on phones.
     Each card: #no, table, age, items, note, customer name, total, one primary action
     (Start preparing, Mark ready, Mark served) and a secondary Cancel with confirm.
     A new order plays a short beep (if sound is on), flashes the card and updates the tab title "(2) Orders".
   - Tables: grid 1 to N. Free, Open or Ready to pay (text pill plus a heavier border, and a "N ready to pay"
     count in the header) with tab total and number of rounds. Tap opens the tab detail, which shows a Ready to pay
     banner with the time the guest finished.
   - New order (POS): pick Table or Takeout, same menu browsing as the customer (category chips without "All",
     search across every category with a label), place order.
   - Settings: table count, change PIN, print table QR codes (one printable page per table, link
     `/order/?table=N`), clear old closed data.
4. Tab detail and payment: all rounds with statuses, total, payment method buttons, cash tendered with quick amounts
   and change, "Mark paid and close table", print receipt. Warn when rounds are still New, Preparing or Ready.

## Edge cases to handle
Two phones at one table; reload anywhere; cashier closes the tab while a guest has the cart open (cart kept, order
blocked with a clear message, back to table entry); cancelled order excluded from the total; double tap on Place order
(idempotency key per attempt); storage unavailable or full (clear message); another tab changed the state (re render);
table count reduced while sessions are open (never hide an open tab); clock changes; very long names and notes; XSS in
names and notes; reduced motion; keyboard and screen reader use (labels, focus, live regions for status changes).

## Responsive and accessibility
- Verify at 320, 360, 390, 768, 1024, 1280 and 1920 px wide, plus landscape phone 844x390. No horizontal scroll.
- Touch targets at least 44 px. `100dvh`, safe area insets, inputs at least 16 px so iOS does not zoom.
- Customer: single column up to 899 px, menu plus sticky cart panel from 900 px.
- Cashier: board of columns from 900 px, one column below.
- Status is never color only (labels and shapes), because the brand is strictly black and white.

## Copy rules (enforced by `npm run check`)
No em or en dashes and no dash prefixed labels in any HTML or JS copy. Write "8 AM to 10 PM". Prices use ₱.

## Known limit
With the local adapter, ordering syncs between windows of the same browser only. It is a complete working flow for
one device (for example a tablet at the counter) and for demos. Real phone to cashier sync needs the server adapter.

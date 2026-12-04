# Ordering system: handoff (end of day 1)

## What exists (committed and pushed to origin main, 4 commits after b1db421)
Update: a second /code-review (lock bypass, retry double order, strict state check, PIN overwrite guard, stale
empty tab prune, cart cap notice, QR table default) was fixed before the push. 100 tests passed. No dev server is
running and build output and scratch files were cleaned. Not browser verified: those UI fixes, landscape phone,
1920 width, keyboard and screen reader use.
- Customer portal `/order/` and cashier portal `/cashier/`, plan in `docs/ordering-system.md`.
- Data layer in `src/ordering/` (catalog, reducer, store, local adapter, pin, ui kit), tests in `tests/ordering/`
  (`npm test`, 83 passing at last report), build and `npm run check` passed.
- Local adapter only: orders sync between tabs of ONE browser. Phones do not reach the cashier yet.
- Workflow audit found and fixed 24 confirmed issues (race conditions, closed tab handling, responsive fixes).
- `/code-review high` found 7 issues. Fixed: add to open takeout tab, quote crash in Tables view, commit retry
  failure, focus on quantity taps, new order flash after view switch. Not fixed on purpose: QR and local mode
  warning (solved by Firebase), tab join privacy (needs per table join token with the server adapter).
- Firebase project created on joshuabunquin777@gmail.com: id `stefanies-ordering-ph`, web app registered
  (app id 1:569282628563:web:c7ff34df4aa95a372dbd26). Web config is public by design (apiKey is not a secret);
  get it again with `firebase apps:sdkconfig WEB <appId> --project stefanies-ordering-ph`.
- Dev server may still be running on port 5173 (`npx vite --port 5173 --host`). Stop it if not needed.

## Done after the first handoff note: the three requests below are built
Finished by the background agent (91 tests pass). Not verified: landscape phone, 1920 width, keyboard and screen
reader use of the Done screens. On desktop the Done button sits in the side panel below the fold.
The reducer also gained FINISH_ORDERING, REOPEN_ORDERING and an ORDERING_DONE rule (guests cannot order while a
tab is done, a cashier order reopens it).
The three requests were:
1. Customer "Done ordering" button, confirm, final thank you screen, cashier sees "Ready to pay".
2. Remove all menu items without a price from the ordering catalog (not from the public website, tell the user).
3. Remove the "All" category chip in customer menu and cashier POS (first category default, search still works).

## Needed from the user (blocking Firebase sync)
Update 2026-12-05: steps 1 and 2 are DONE (Firestore Standard, (default), asia-southeast1, production mode; Email/Password and Anonymous enabled). Still open: step 3, the cashier user (the user adds it in the console Users tab). The public menu.js no longer lists unpriced items (user decision), 100 tests pass.
In the Firebase console as joshuabunquin777@gmail.com:
1. Firestore: https://console.firebase.google.com/project/stefanies-ordering-ph/firestore
   Create database, Standard, asia-southeast1, Production mode.
2. Authentication: https://console.firebase.google.com/project/stefanies-ordering-ph/authentication
   Get started, enable Email/Password and Anonymous.
3. Tell us the cashier email and password to create (or create the user in the console).
Also decide: should /order/ and /cashier/ be removed from the public Vercel deploy until sync works?

## Next steps (tomorrow)
1. Confirm the background agent result: run `npm test`, `npm run build`, `npm run check`, open both portals.
2. Build the Firestore adapter (same adapter interface as `adapters/local.js`):
   - Per document design: `sessions/{id}`, `orders/{id}`, a `tables/{n}` pointer to the open session, counters doc
     for daily order numbers (transaction). Realtime through onSnapshot. Offline persistence on.
   - Auth: guests sign in anonymously; cashier signs in with email and password (replace the PIN gate, keep PIN
     as optional device lock).
   - `firestore.rules`: guests may create orders only for an open session, status `placed`, validated fields and
     limits, read only their own table session and orders; only the signed in cashier updates status, pays,
     closes, reads everything and edits settings. Validate order totals against a `prices` doc seeded from the
     catalog so a guest cannot send fake prices.
   - `firebase.json`, `.firebaserc`, deploy rules with `firebase deploy --only firestore:rules`.
   - Config via `VITE_FIREBASE_*` env vars, with fallback to the local adapter when absent. Add Vercel env vars.
   - Rule tests with the Firestore emulator (needs Java) or document manual checks.
3. Cross device test: phone on the same Wi-Fi or the deployed Vercel URL, place an order, see it on the cashier.
4. Re run the audit workflow on the Firebase pieces, then `/code-review`, fix, then commit and push.
5. Commit in logical chunks (feat: ordering core, feat: customer portal, feat: cashier portal, feat: firebase sync,
   docs). Never commit `.env` files. Push to origin main (https://github.com/BunquinTheodore/stephanie-s.git).
6. Print table QR codes from cashier Settings once the production URL is final.

## Open questions and known limits
- Public website menu still lists unpriced items (only the ordering catalog drops them).
- Table join privacy: anyone can type any table number. Consider a per session join code.
- Table count (20) is a default, not a fact: confirm with the owner.
- The PIN lock is a convenience lock, real access control comes from Firebase Auth.

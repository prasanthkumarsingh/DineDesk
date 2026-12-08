# Fast waiter ordering (0.2.0)

## Busy-time flow

1. Tap a table in the two-column table grid. Occupied tables open the menu immediately. For a new table, leave the default guest count or adjust it, then tap **Start order**.
2. Tap **+** beside each food or drink. Each tap adds one default portion. Repeat taps increase its quantity; **-** removes one.
3. Tap **View order & send**, check the items, and tap **Send to kitchen**. The cart opens on the same menu screen.

The price shown beside **+** includes the displayed default portion. Tap **Options** when you need a different portion, an extra, a kitchen note or several of the item at once. Adding the ordinary portion never opens the options screen.

Items are assigned to **Whole table** by default. Tap **Change guest** to assign subsequent items to Guest 1, Guest 2, etc. The cart keeps different guests, portions, extras and kitchen notes separate. Guest bills and totals remain under **Details**, outside the main ordering flow.

Search and category chips filter the list. The bottom bar always shows the quantity and subtotal of new unsent items. Only unsent draft quantities can be changed in this cart; previously accepted items remain in KOT history.

## Connection and sending

- The app saves draft changes to the phone, including rapid successive taps. Sending waits for those saves before submitting.
- An order is marked accepted only after the hub acknowledges it. A queued or uncertain order remains **Not sent to kitchen**; inspect the pending order in connection status before retrying.
- A new table requires a reachable hub. Drafts on an existing visit stay associated with that original session.
- Current availability is checked on-screen and revalidated by the hub. An unavailable item must be removed before sending.
- **View KOT & print status** shows accepted batches and each printer destination independently. Acceptance is not confirmation of physical printing.

## Install

Install the updated standalone APK as an **Update** to retain pairing, settings and unsent data. No development server is required. Normal staff login and existing pairing remain in use.

Use `artifacts/DineDesk-Waiter-0.2.0.apk` (also available at the stable `artifacts/DineDesk-Waiter.apk` path). Android version name is 0.2.0 and version code is 2.

## Verification

- 22 relevant tests passed: quick additions/guest boundaries, exact monetary previews, native ID generation without a browser crypto global, authenticated waiter operations, queue recovery and the complete local hub workflow.
- Root and waiter TypeScript checks passed; standalone Android release build succeeded for arm64-v8a and x86_64.
- The updated APK installed over the existing emulator app without clearing data.
- Emulator demo automation verified: table grid, new visit, automatic menu navigation, three quick additions without an options popup, quantity persistence, inline cart, accepted demo submission and cleared draft.
- A separate emulator check opened optional portions/notes and confirmed Guest 1 and Guest 2 remain distinct in the cart. These are explicitly isolated demo checks, not live restaurant transactions.
- Screenshots: `artifacts/waiter-quick-tables.png`, `waiter-quick-menu.png`, `waiter-quick-cart.png`, `waiter-quick-sent.png`, and `waiter-quick-guests.png`.
- Run the full emulator check with `node scripts/verify-quick-order-android.mjs`. It is restricted to emulator-5554 and verifies the DEMO marker before creating test orders.

The UI check also uncovered an existing native demo error: browser `crypto.randomUUID` was unavailable in Hermes. The domain now accepts an optional trusted ID factory; the Android demo supplies Expo Crypto, while the Node hub retains its existing default. Accepted-command and printer transaction behavior is unchanged.

Physical-phone usability during actual restaurant service remains to be assessed by staff.

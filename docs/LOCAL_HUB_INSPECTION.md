# Repository inspection and storage inventory

Inspected actual files before changes; existing uncommitted work was retained. This is a pnpm 10.30.3 workspace, with root dependency/lockfile management, React/Vite/Electron under `apps/pos-desktop`, React Native/Expo under `apps/waiter-app`, Fastify under `services/outlet-hub`, and contracts/domain/SQLite/printer/payment/cloud/UI packages under `packages`.

## Findings before this change

| Area | Actual implementation | State found |
|---|---|---|
| Backend | Fastify, Zod, Node SQLite, shared POS/waiter domain | Real backend existed; it was not missing entirely |
| Browser POS development | Vite plugin started its own hub; `dinedesk-dev.db` in repo root | Transactional, but potentially disconnected from standalone/Electron |
| Electron | Main started an embedded loopback hub on a random port; `userData/dinedesk.db` | Real SQLite, separate restaurant from browser/standalone |
| Production browser | IndexedDB `dinedesk-demo`, object store `state`, key `current`; automatic fictional seed | Independent accepted transaction database; unsafe for shared waiter operation |
| Standalone | `HUB_TOKEN`, optional `HUB_DB_PATH`, loopback port 4310, default repo-root `dinedesk.db` | Real API; not automatically the POS's hub |
| Waiter real API | SecureStore-configured HTTPS origin; `/v1/enrollment/redeem`, `/v1/waiter/login`, `/state`, `/commands`, result/cancel endpoints and WSS update ticket | Real typed requests; required TLS proxy to expose the correct running hub |
| Staff | Three fixed names and hardcoded development PINs; in-memory staff sessions | Development authentication only |
| Orders/KOT | Domain reducer, `BEGIN IMMEDIATE`, durable waiter receipt, revision/availability validation, station tickets and two destination jobs | Real atomic local flow; accepted duplicate waiter IDs did not compare payload |
| Printing | Renderer `SimulatedPrinter`, preview text, explicit job state reducer | Simulated; no hardware I/O or evidence of paper delivery |
| Payments | Manual recording and labelled mock adapter | Accounting records; no real payment-provider acceptance |
| Cloud | Optional availability/sync adapter and durable state outbox | Partial adapter support; no complete order/payment cloud reconstruction |

## Original and retained storage formats

All money in the existing `State` model is integer paise. JSON snapshots contain `tenantId`, `outletId`, global `revision`, `menu`, `tables`, `orders`, `tickets`, `jobs`, `invoices` (nested payments/refunds), `shifts`, `settings`, `events`, `outbox`, `commands`, `audit`, availability and optional waiter bill/preparation data. A table visit is represented by its immutable order ID; guest labels are `shared` and `Guest N`; order lines retain these assignments. Invoice lines snapshot prices and allocations.

| Location/key | Format/purpose | Migration behavior |
|---|---|---|
| IndexedDB `dinedesk-demo` / `state` / `current` | Full `State` JSON-compatible structured value | Export through original renderer; never automatically deleted |
| SQLite `outlet_state`, row `id=1`, `body` | Full `State` JSON | Existing compatible aggregate retained; FK-checked relational projections added transactionally |
| SQLite `item_channel_availability`, `availability_audit` | Scoped channel rows and audit JSON | Retained, including scheduled resume columns |
| SQLite `report_sync`, `sync_cursor` | Optional cloud timestamps/cursors | Retained |
| SQLite `waiter_devices` | SHA-256 credential hash, device ID, tenant/outlet | Retained; no raw device secret stored |
| SQLite `waiter_results`, `waiter_cancellations` | Stable command ID, device/actor, request/result JSON or cancellation | Retained; changed accepted payloads now rejected |
| localStorage `dinedesk-availability-pending:<tenantId>:<outletId>` | Map of pending/unconfirmed availability commands; old single-command format supported | Unsent intent only; accepted values remain hub-owned |
| sessionStorage `dinedesk-hub-session` | Browser staff session credential | Transient, not business data; not included in business export |
| sessionStorage `dinedesk-staff` | Last selected staff name | Display/session hint only; hub authorizes commands |
| Android SecureStore `dinedesk-device-v1` | Address/token/device ID/tenant/outlet JSON | Credential only; never exported as business data |
| Android SecureStore `dinedesk-staff-v1` | Actor/permissions/session JSON | Hub still verifies its session; restart/logout invalidates it |
| Android SQLite `waiter-v1.db`, `kv` | JSON values under `snapshot:<scope>`, `draft:<scope>:<orderId>` | Read cache and unsent drafts; hub authority after acknowledgment |
| Android SQLite `queue` | Stable ID/scope/command/status/result/error JSON | Durable unsent/uncertain intent; result lookup precedes retries |
| Android `kv` `demo-state`, `demo-result:<id>`, `demo-cancel:<id>` | Isolated fictional adapter state | Explicit demo only; never synced into live outlet |

No other localStorage business database was found in the inspected source. Renderer export includes **all** localStorage keys so records from previous builds are preserved even if unknown; unsupported records require manual mapping and are not silently converted. The exporter never assumes missing payments occurred.

## Implementation now

Normal browser and Electron startup connect to the same standalone hub; static IndexedDB acceptance is removed. New standalone DBs start with an empty menu and no seeded financial history. `SQLiteStore` defaults used by legacy tests still supply explicit fixture state; production main passes `empty:true`. The Vite plugin retains an embedded option for isolated tests, while the real POS configuration explicitly selects external-hub mode.

New tables include schema versions, outlets, staff/permissions, persisted salted staff credentials, categories/items/options, floor tables, sessions, guests, orders/lines, guest/shared allocations, KOT batches/tickets, separate destination jobs, invoices/payments, command receipts, imports, printer delivery attempts, audit/events/outbox. Existing availability and paired-device tables remain in use. A hub database owns exactly one tenant/outlet. Tenant scope derives from outlet/device identity; invalid cross-scope requests fail.

The aggregate preserves compatibility with existing screens; projections support integrity checks and inspection and commit in the same SQLite transaction. They are not independent writable sources. Updates affecting only availability/events avoid rebuilding unchanged business projections. There is no multi-outlet selection API inside a single DB in this milestone. A guest/shared allocation table records line ownership; detailed financial split allocations remain immutable invoice-line snapshots.

Setup and exact migration/backup commands: [root README](../README.md).

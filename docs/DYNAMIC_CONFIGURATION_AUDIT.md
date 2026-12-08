# Dynamic branch configuration audit and verification

The source baseline was POS/hub 0.2.9, Waiter 0.2.2 build 4 and migrations through `202611200003_staff_policy.sql`. The change produces POS/hub 0.2.10 and Waiter 0.2.3 build 5. Existing uncommitted repository work was retained. No hosted data, hosted migrations, deployment or existing running hub was changed.

## Audit table

| Status | Source and affected workflow | Previous source of value | Correct controller and implemented result | Verification |
|---|---|---|---|---|
| Already dynamic | `packages/domain/src/index.ts`, `availability.ts`, `services/outlet-hub/src/printing.ts`; prices, tax snapshots, availability, positive KOTs, mixed payments, printing | SQLite menu/settings/availability, immutable invoice/ticket records | Owner or explicitly authorized local operator. Preserved existing transaction and retry paths | Domain, availability, waiter, printing and report suites |
| Fixed | `packages/db-sqlite/src/staff-policy.ts`, shared `branch-config.ts`; normal operations and sensitive actions | Login aliases and direct Manager/Cashier/Waiter checks | Owner's explicit per-person grant map, including independent `kot-send`, billing, shifts, cash movement, availability and hardware. Roles supply initial templates only | Live-session cap, KOT revoke/restore and role-name independence tests |
| Fixed | `services/outlet-hub/src/server.ts`, `waiter.ts`; settings and pairing endpoints | Settings required `menu-availability`; direct enrolment accepted the machine credential without adopted hardware authority | Recheck applied capability at commit; pairing and printer settings use Hardware independently of menu availability | API tests and full regression suite |
| Fixed | `apps/pos-desktop/src/App.tsx`, `Approvals.tsx`, `Reports.tsx`, `MenuAvailability.tsx`; open UI and unlock forms | Login-time identity, one-time allowance read, hardcoded Manager sign-in | Poll effective session and allowance; refresh on focus/visibility; personal account unlock; capability-based navigation and send/bill controls | Type checks, API tests and actual packaged renderer in headless Chrome: allowance changed 100→50 without reload or sign-out during the change; native Electron/installer acceptance remains separate |
| Fixed | `apps/waiter-app/src/provider.tsx`, `src/api.ts`, `app/review/[id].tsx`; Android authority and queued drafts | SecureStore login identity stayed unchanged while state polled | Hub includes current effective identity and version; refresh on polling/resume/reconnect without changing session. Disable Send when revoked. Replay revalidates scope, revision and current authority | Source/API tests; new APK built. Physical Android/emulator interaction is not claimed passed |
| Fixed | `services/outlet-hub/src/staff-control.ts`, migration 004; policy/settings delivery | Transport stripped business fields and swallowed apply errors; no explicit snapshot branch identity | Existing policy envelope carries validated settings/menu/availability/tables. Activated device receives only its branch; apply transaction precedes ack; report an actionable apply error | Actual PostgreSQL RPC/RLS tests, atomic SQLite tests and packaged runtime checks |
| Fixed | `apps/company-admin/src/StaffPermissions.tsx`, `BranchBusinessSettings.tsx`; owner editors | No business editor, duplicated role defaults, manual-only delivery status | Shared labels/templates, operational grant editor, business/menu/tender/channel/floor forms, periodic status/freshness and safe branch switching | Type checks and sandbox-contained production build; real browser-to-Supabase authentication remains separate |
| Fixed | `services/outlet-hub/src/activation.ts`, `packages/db-sqlite/src/index.ts`; new activation and existing branch mapping | Binding saved but fresh SQLite tenant/outlet remained provisional UUIDs | Empty hubs bind identity and sealed activation in one transaction. Older populated databases preserve IDs and use their verified binding as the policy-directory mapping | New/legacy activation tests, scope and historical-preservation tests, packaged activation |
| Fixed | `packages/db-sqlite/src/schema.ts`; staff relational projection | Reinserted Manager, Meera and Arjun with fixed permissions on every projection | Project current applied staff and retained historical identities; never invent credentials or privileged users | Full persistence/workflow suite |
| Fixed | `services/outlet-hub/src/auth.ts`; bootstrap and cached authority | Known development PINs on fresh hubs; name-based privileges at every login | Fresh activated installations have no known bootstrap accounts. Existing unadopted grants are captured once as data; no runtime name-derived authority; missing policy after migration denies access | Missing-policy, legacy transition, personal PIN and activation tests |
| Fixed | `packages/db-sqlite/src/index.ts`, POS PaymentForm; simulated payment entry | Production UI and API could record a mock provider payment as a successful collection | Hide mock choice in activated/managed restaurants and reject it at the transactional hub boundary, even for stale clients. Explicit isolated demo fixtures retain simulation | Mock-payment denial and unchanged-payment regression test |
| Fixed | `packages/contracts/src/branch-config.ts`, domain settings/open/pay and POS PaymentForm | All supported payment/channel options always enabled | DineDesk's supported identifiers remain code; enabled subsets are owner data, displayed and enforced by hub | Invalid enum PostgreSQL test, branch settings/source tests and packaged branch checks |
| Fixed | `services/outlet-hub/src/printing.ts`; station routing and next job | Worker read only default queues despite existing station-route editor | Hardware-authorized data; next unattempted job uses station route or default. Attempted copies remain pinned for retry | Printer regression tests; physical paper remains unverified |
| Already dynamic | `pairing.ts`, `local-https.ts`, waiter native HTTPS plugin, Electron main/preload | Device address and certificate obtained from branch QR; protected IPC/local hub token | Branch operator pairs on LAN. No restaurant IP is compiled into clients | Existing TLS/pairing tests; real phone/Wi-Fi still needed |
| Intentionally fixed in code | Contracts/domain, approvals, SQLite receipts and audit triggers | Action IDs, supported tender/provider/channel and disposition codes, paise, payment invariants, no self-approval | Product/security/accounting contract. Owner configures grants, limits, enabled subsets and reasons; no executable policy download | Existing and new security/accounting tests |
| Intentionally fixed in code | Electron app ID, Expo package ID/versionCode, loopback IPC, supported guest capacity | DineDesk product identity and compatibility limits | DineDesk release/deployment, not restaurant preferences | Artifact inspection and type checks |
| Intentionally separate | `config.ts`, `main.ts`, Company Admin cloud bootstrap | Deployment public endpoint/key, process ports and service configuration | DineDesk provisions deployment. Development/test endpoint injection supports isolated fixtures. No owner JSON/env/SQL editing for business choices | Same shared endpoint with separate activated test branches |
| Fixture / display example | `seed.ts`, `demoAdapter`, explicit Electron smoke mode, `.example` files and test scripts | Fictional tenant IDs, sample dishes/prices, known demo PINs and example addresses | Explicit isolated development/demo only. Fresh production starts with an empty menu, neutral name, zero configured tax and unselected printer queues; existing data is never reseeded | Fresh-start/legacy preservation tests and isolated packaged runtime |
| Still unverified | Hosted Supabase auth/PostgREST, native Electron/installed-service upgrade UI, actual Android app and physical printers | External runtime/hardware | Staging/device acceptance below; no inferred pass from a rendered control, successful build or recorded job | Explicitly separated below |

## Evidence and boundaries

- **154 automated tests passed across 24 files**, including the original billing, guest split, KOT, cash shift, pairing, activation, printer retry and reporting regressions. Command: `pnpm.cmd exec vitest run --maxWorkers=2`. Windows DPAPI and read-only installer checks ran outside the restricted token; all databases/processes under test were disposable.
- Root, waiter and Company Admin TypeScript checks passed. Owner Portal production build passed inside the sandbox with `pnpm.cmd --filter @dinedesk/company-admin exec vite build --configLoader runner`; it was not deployed.
- **Actual PostgreSQL 17.6** ran on loopback port 55539 in a disposable cluster, using all repository migrations and seven rollback-based SQL scripts. Owner/restaurant/branch RLS, Company Admin separation, activated device scope, malformed limits/tenders, pending acknowledgement and error visibility passed. A separate 003→004 fixture confirmed existing employee IDs, overrides and caps survive while the version increments and acknowledgement remains old.
- PostgreSQL platform bootstrap supplies minimal `auth.users`, `auth.uid()` JWT-claim semantics, roles and storage contracts. This is real PostgreSQL RLS/function execution, **not** a hosted Supabase, GoTrue, PostgREST, email or browser-authentication test. Evidence: `artifacts/dynamic-config/postgres-results.json`. Runner: `node scripts/verify-postgres.mjs` against an explicitly disposable cluster.
- Actual NSIS extraction compares the embedded hub, Electron, renderer and service host to final source/build fingerprints. `node scripts/verify-staff-installer.mjs` starts only its own isolated extracted hub for health, offline login and owner-authority denial checks. Results: `artifacts/printing-installer-inspection-0.2.10/`.
- **Frozen-binary A–E checks passed**, using the extracted same hub executable/bundle with three separate fixture data directories and one disposable PostgreSQL-backed RPC bridge. The bridge replaces HTTP transport/authentication fixtures; repository SQL does the real policy validation and authorization. It is not a full Supabase service. The harness recorded identical artifact hashes before and after all cases and performed no intervening build/install. Evidence: `artifacts/dynamic-config/binary-result.json`.
- The actual renderer was served from the installer ASAR in a fresh headless Chrome profile. Its manager session displayed ₹100 before the policy update and ₹50 afterward without a reload or sign-out during the update. Initial test session setup used the real fixture login API, not a GoTrue or interactive login test. Screenshots are in the successful fixture's `desktop-ui/cap-100.png` and `cap-50.png`. This verifies the packaged renderer over its browser hub bridge; it does not claim native Electron IPC or a Windows service installation was exercised end-to-end.

## Acceptance interpretation

| Case | Automated/source and packaged protocol scope | Still requires device/application acceptance |
|---|---|---|
| A | Passed: existing manager session, ₹100→₹50 cap; ₹80 originally allowed, then rejected/approval, ₹40 allowed on a fresh eligible order; MVP unchanged. Actual packaged renderer displayed the change while open | Owner Portal and native installed desktop with real staging Supabase |
| B | Original waiter session and already-created submission: revoked KOT denied before commit; restore accepts without login again | Open Android 0.2.3 screen, pause/resume, actual draft queue and LAN transport |
| C | Separate activated directories for Café A Beach Road, A MVP and Café B Beach Road; different prices, policy and tenders; wrong-branch device denied | Pair physical clients to each hub and inspect open screens |
| D | Configuration and channel availability update, original invoice unchanged, counter defaults independent of kitchen; existing printer adapter tests cover retries | Physical routing and paper; actual client display/availability acceptance |
| E | Branch transport outage with owner cloud RPC still available, pending policy, local KOT/invoice/payment, reconnect acknowledgement and offline restart persistence | Real internet-disconnected/LAN-connected PC and phone restart acceptance |
| F | Real local PostgreSQL migrations/functions/RLS and upgrade checks passed | Hosted Supabase deployment/authentication is not exercised |

The cap examples use fresh eligible orders when needed: the ₹80 already discounted on one order cannot be followed by another ₹40 under a lowered cumulative ₹50 cap on that same order. Splitting a bill does not reset allowance.

## Final artifacts

| File | Version | SHA-256 |
|---|---|---|
| `release/DineDesk POS Setup 0.2.10.exe` | POS/hub 0.2.10, unsigned NSIS | `8b48848e4b49cf9f29be8649f1bc432da840be74040b2fb2a2987a7f933929e3` |
| `artifacts/DineDesk-Waiter-0.2.3.apk` | Waiter 0.2.3, Android versionCode 5 | `08f25f74c4da5d38e689733d9b80b2b08ab505b214a5371457e1aab2ea6dafcd` |

The Windows package is unsigned; the standard signing/resource-editing path was unavailable, so the established unsigned build was used. APK signing uses the repository's existing internal release configuration. APK metadata was inspected with `aapt`; the staged build inputs for its provider, API, queue, review/login screens and shared contracts/domain match final source (`android-source-check.json`). No Android runtime or physical phone test is claimed from that inspection.

No app artifact was rebuilt or reinstalled between the successful final A–E cases. Earlier development and harness failures were corrected before that final run; they are not reported as acceptance passes.

## Reproduce without touching a running restaurant

1. Use the temporary PostgreSQL bootstrap and runner with a new database whose name matches `dinedesk_*_test`. The portable PostgreSQL binaries used for this run came from the [EDB binary distribution linked by PostgreSQL](https://www.postgresql.org/download/windows/); no Windows service was installed.
2. Run `node scripts/verify-postgres.mjs`. It creates a new database, applies migrations in order, validates upgrade preservation, runs rollback-based SQL tests and writes the result file. Its minimal platform contracts are in `scripts/postgres-test-bootstrap.sql`.
3. Build the final app artifacts, then `node scripts/verify-staff-installer.mjs`. Inspect version and fingerprints before starting acceptance.
4. Run `node scripts/verify-dynamic-binaries.mjs`. It uses the actual extracted hub, fixture ports, fresh databases, real Windows activation sealing and PostgreSQL RPC functions. It stops only its own child hubs and checks that artifact hashes are unchanged across cases. No installer is executed.
5. Finish the application/device checks in the table. The APK is built and inspected but is not silently installed onto an existing phone or emulator with restaurant data.

For the portable PostgreSQL runner, use only an unused test port and a new directory. For example, from the repo root after obtaining the portable binaries:

```powershell
$cluster = Join-Path $env:TEMP ('DineDesk-pg-' + [guid]::NewGuid().ToString())
& .\artifacts\postgres-runtime\pgsql\bin\initdb.exe -D $cluster -U postgres -A trust --no-locale -E UTF8
& .\artifacts\postgres-runtime\pgsql\bin\pg_ctl.exe -D $cluster -l "$cluster.log" -o '-h 127.0.0.1 -p 55539' -w start
node scripts/verify-postgres.mjs
# Run packaged acceptance while this disposable cluster is available.
node scripts/verify-staff-installer.mjs
node scripts/verify-dynamic-binaries.mjs --desktop-browser
& .\artifacts\postgres-runtime\pgsql\bin\pg_ctl.exe -D $cluster -m fast -w stop
```

The runner creates a new `dinedesk_*_test` database each time. The final stop command targets only the cluster created in this example. Do not substitute an existing restaurant database or service directory. `--desktop-browser` uses a fresh headless Chrome/Edge profile and the actual renderer extracted from the installer; initial session setup is through the real fixture login API. It does not test the native installer UI, GoTrue login, or Android runtime.

See [What the owner can change without updating the apps](WHAT_OWNER_CAN_CHANGE.md) for screen locations, offline behavior, compatibility and rollout order. Hosted migrations, web publication and service/phone upgrades remain separately scheduled operations.

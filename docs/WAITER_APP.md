# Android waiter app

Current pairing update: the POS now provisions local HTTPS and displays a certificate-pinned QR without manual address/token setup. Android native TLS acceptance and wrong-certificate rejection were verified on the emulator. See [QR pairing fix and verification](PAIRING_FIX.md). Older certificate/manual-enrollment limitations below describe the earlier implementation. Physical phone/camera verification is still pending.

The app lives in `apps/waiter-app`. It uses Expo SDK 55, Expo Router, TypeScript, React Native StyleSheet tokens, TanStack Query, Zustand, Expo SQLite, SecureStore and Zod. Android is the initial target; the configuration also reserves an iOS bundle ID and tablet support. No Supabase client or service-role credentials are used by the waiter app.

## Install and run

Use Node 24 and pnpm 10.30.3 at the repository root:

```powershell
pnpm.cmd install --frozen-lockfile
pnpm.cmd typecheck
pnpm.cmd typecheck:waiter
pnpm.cmd test
pnpm.cmd waiter
```

`waiter` starts Metro for a development client. It does not install an APK. The app's Android JavaScript export can be verified separately:

```powershell
pnpm.cmd --filter @dinedesk/waiter-app export:android
```

## Build an Android development APK

For Windows OneDrive checkouts, use the repository's `android` launcher rather than invoking the original `gradlew.bat` directly. It creates a generated build copy outside OneDrive, materializes dependency files without cloud reparse attributes, builds there, then returns the APK to the original output directory. Metro continues to use your original source. `pnpm.cmd --filter @dinedesk/waiter-app android --build-only` compiles without installing or launching a device. See [waiter README](../apps/waiter-app/README.md) for staging options. The older environment notes below describe the initial implementation pass, not a claim about your current SDK installation.

The Windows Android SDK and Microsoft OpenJDK 17 were used to build a native debug APK in the follow-up repair. See [build results and OneDrive compatibility](ANDROID_BUILD_FIX.md). The APK has not been exercised on a phone or emulator.

Local build: install Android Studio, Android SDK/platform tools and JDK 17. Configure `JAVA_HOME` and `ANDROID_HOME`, enable USB debugging on the phone, connect it and authorize the computer:

On Windows, the `android` script automatically finds JDK 17 in standard Microsoft, Eclipse Adoptium, Java and user `.jdks` installation folders. It also detects the default Android SDK. This works from an editor terminal opened before Java was installed, without changing global environment variables. Check discovery with `pnpm.cmd --filter @dinedesk/waiter-app android --check`. If no compatible Java is found, install Microsoft OpenJDK 17; the Android Studio bundled Java may be newer than this project's Gradle supports.

```powershell
adb devices
pnpm.cmd --filter @dinedesk/waiter-app exec expo prebuild --platform android
pnpm.cmd --filter @dinedesk/waiter-app android
```

Expo generates the Android project and `expo run:android` compiles and installs the development client. The debug APK is under `apps/waiter-app/android/app/build/outputs/apk/debug/app-debug.apk`. Generated native projects are gitignored; configuration is maintained in `app.json`. For a standalone Gradle debug build after prebuild:

```powershell
cd apps/waiter-app/android
.\gradlew.bat assembleDebug
```

Alternatively build on EAS (requires your Expo account and project registration):

```powershell
cd apps/waiter-app
pnpm.cmd dlx eas-cli login
pnpm.cmd dlx eas-cli build:configure
pnpm.cmd dlx eas-cli build --platform android --profile development
```

Install the APK from the EAS artifact URL, return to the repository root, and run `pnpm.cmd waiter`. Open the development client's Metro QR code. This QR opens the JS development server; the restaurant enrollment QR described below pairs the device with the hub. They are different QR codes.

Reference: [Expo development builds](https://docs.expo.dev/develop/development-builds/introduction/), [Expo SDK 55 SQLite](https://docs.expo.dev/versions/v55.0.0/sdk/sqlite/).

## Connect a real Android phone to the same hub as the POS

Use the [current local hub setup](../README.md#connect-a-real-android-phone-securely). Start `pnpm.cmd hub` independently, then `pnpm.cmd dev` or Electron. Both now connect to that same standalone runtime. The earlier embedded Vite/Electron device-listener setup is obsolete. Certificate provisioning, firewall rules, short-lived pairing and PIN changes are documented in the root README.

## Demo walkthrough

At Pairing choose **Use fictional demo restaurant**, then **Meera / 1234** (Arjun / 1234, Manager / 2468 also exist). This adapter persists isolated fictional state in mobile SQLite and runs the same POS domain. It does not contact a restaurant hub or send data to an actual POS. Demo printing stays queued; use the live hub plus the POS print simulator to exercise printed/failed/unknown transitions.

1. Select Table 5, then Create or join hub session. Its two default labels are Guest 1 and Guest 2. Add guest permits additional labels up to the existing maximum of 12; no customer identity is required.
2. Open the menu. Assign a dish to Guest 1, a different dish to Guest 2, and a starter to Shared. Choose variants/modifiers/notes and save each to the draft. Nothing has been sent yet.
3. Review new items and Send to Kitchen. Only durable acceptance turns the queued command into accepted. History shows KOT 1 and its Kitchen and Billing counter print statuses separately.
4. Return to the menu, add one drink, and Send again. KOT 2 routes only that new drink to Beverage; prior items remain unchanged. Each station-specific ticket has two hub-owned jobs.
5. Open Ready. In isolated demo mode use **SIMULATE Preparing** and **SIMULATE Ready**. On the real hub only Manager has simulator permission. Ready batches appear with a green alert and active-app vibration; mark the ready batch served. All simulated preparation is labelled. No live KDS adapter currently exists.
6. On the table details screen request separate guest bills. Running totals reuse POS integer allocation and tax rounding. On a real hub the cashier sees the request in POS **Orders → Waiter bill requests**, can acknowledge it as Manager, then open the existing table billing flow and choose **By guest / equal shared**. In isolated demo mode the request stays on-device; it cannot reach a real cashier.

## Contracts and persistence

Shared request/response types and Zod schemas: `packages/contracts/src/waiter.ts`. Existing `Order`, `Line`, `Ticket`, `PrintJob` and availability records remain authoritative. Guest allocation stays `Guest N` or `shared`, so the existing cashier invoice allocation requires no translation.

| Operation | Endpoint |
| --- | --- |
| Issue short-lived enrollment (admin bearer) | POST /v1/device-enrollments |
| Redeem enrollment (one use) | POST /v1/enrollment/redeem |
| Existing demo staff identities, device-bound session | POST /v1/waiter/login |
| Logout | POST /v1/waiter/logout |
| Sections/tables/open sessions/menu/availability/KOTs/print/preparation/bill state | GET /v1/waiter/state |
| Join/open, add guests, submit incremental KOT, serve, request bills | POST /v1/waiter/commands |
| Recover durable acknowledgment by original command UUID | GET /v1/waiter/commands/:id |
| Atomically cancel an unaccepted uncertain command | POST /v1/waiter/commands/:id/cancel |
| Single-use 30-second WebSocket authorization | POST /v1/waiter/update-ticket |
| Revision/cursor invalidations | WSS /v1/waiter/updates?ticket=... |

Waiter requests require a paired device bearer plus `x-staff-session` (except login). The device credential cannot call `/v1/state`, generic POS commands, reports, fiscal invoices, payments, discounts, refunds or printing. All commands require server-side waiter permission and exact tenant/outlet scope. Serving and simulation have separate permissions. Cashier request acknowledgment requires `bill-ack` on the hub.

SQLite creates `waiter_devices`, `waiter_results` and `waiter_cancellations` with additive `CREATE TABLE IF NOT EXISTS` migrations on hub startup. No Supabase migration is needed: active orders remain hub-owned. Preparation and bill requests are optional additive fields in the existing state document. Each accepted waiter action is audited with waiter, device, tenant, outlet, table/session, command ID and timestamp.

Submission uses one `BEGIN IMMEDIATE` transaction. It invokes the existing POS `add` and incremental `kot` rules on a copy, validates Dine-in availability and guest assignment, creates both print copies, then commits state and the durable waiter result together. Any failure rolls back all changes. Existing POS lines are temporarily excluded from the preparation calculation and restored before persistence, so the waiter cannot accidentally submit another user's unsent work. Accepted waiter lines are append-only in this initial app; sent-item cancellation/replacement remains in the existing POS flow with its reason rules. Waiters have no sent-item edit/cancel controls or corresponding device API action.

Full snapshots include the durable hub revision as `cursor`. WebSocket messages invalidate cached queries; a subscription/reconnect always starts with the current cursor and the client fetches the full authoritative snapshot. Six-second foreground polling and app-resume refresh recover missed notifications even when WebSocket delivery is interrupted. This uses snapshot recovery rather than replaying transient events. KDS batch-level status is the current integration granularity; per-item KDS status is pending.

## Offline rules

The persistent banner shows hub reachability separately from internet reachability. Queries run with `networkMode: always`; a failed internet probe does not block LAN orders. SQLite stores drafts by device/tenant/outlet/staff/session, commands with their original UUIDs and revisions, acceptance results, and last authoritative snapshots. SecureStore contains device and staff credentials, outside the order database.

Draft-to-command transfer and clearing that draft happen in one SQLite transaction. Commands are pending, uncertain, review, accepted or cancelled. A network timeout after POST is uncertain, never accepted. Every reconciliation queries the original command ID before trying POST. It verifies outlet/session/revision, and the server revalidates permissions and availability inside the write transaction. Conflicts and unavailable items enter the visible Sync review queue. A closed original session cannot be replaced by a newly occupied session at the same table.

**Conservative concurrency:** any hub revision change requires explicit review of an unaccepted queued command. Sync displays its original guest/item/modifier/note details; Reviewed → revalidate & retry authorizes a fresh revision while retaining the original UUID. This may require review for unrelated restaurant edits, but avoids silent rebasing. Cancel is available immediately for never-attempted commands. Previously attempted commands require a reachable hub; an atomic hub cancellation stores a durable tombstone so a delayed POST cannot accept them later. Cancellation racing with prior acceptance returns the accepted result instead. Queue mutations are serialized with retries; accepted commands cannot be cancelled from this queue. Accepted KOT print failures remain separate from command success.

There is no background execution guarantee, OS push notification integration, or background ordering. The app reconnects while active and refreshes/resumes pending work on foreground. Foreground alerts use vibration and visual status; optional sound is not implemented. Opening/joining tables and adding guests require a reachable hub; offline drafts use an already known original session. Logging out keeps drafts scoped to their original staff identity. Uninstalling the app removes local drafts.

## Working, simulated, pending

Working source integration: pairing/manual/QR; scoped device credentials and demo staff sessions; all twelve requested screens; table filters and responsive cards; guests/shared totals; category/search/variants/modifiers/notes; draft review; atomic incremental ordering; command deduplication; independent print-copy visibility; bill requests and POS acknowledgment; SQLite outbox/restart recovery; revision conflicts and visible review; foreground subscription recovery; authorized serve action.

Simulated: staff identities/PINs are the existing development backend, physical printing uses existing POS simulation, and preparation updates require the labelled simulator. Demo adapter is explicitly isolated and fictional. Production authentication, printer hardware drivers, genuine KDS ingress, production enrollment administration/device revocation UI, managed certificate provisioning, device fleet operations and push notifications remain pending. Do not treat these demo credentials as production authentication.

Not executed here: Android installation/emulator/phone interactions, camera permissions and scanning on hardware, native SecureStore/SQLite bridge restart tests, vibration on hardware, TLS/LAN setup on a real restaurant network, native APK compilation, iOS builds and physical printer tests. Native integration testing must use a development build.

## Verification

`tests/waiter.test.ts` covers duplicate/lost-ack command acceptance, guest allocations reaching POS orders, Dine-in unavailability rollback, incremental-only KOTs with paired jobs, safe joins/conflicts, outlet/tenant mismatch, permission denial, print failure after acceptance, exact guest totals, bill acknowledgment, serve readiness, device enrollment/login/logout and WebSocket cursor recovery.

`tests/waiter-queue.test.ts` runs the mobile storage SQL against a Node SQLite bridge shim: close/reopen draft and queue persistence, staff scope isolation, lost acknowledgment without a second POST, replacement-session rejection and visible conflict/auth review. It is not a claim that the Expo native SQLite module was exercised on Android.

Run `pnpm.cmd check` for both TypeScript projects, all tests and the POS production build. Android export and Electron build are separate checks. Actual final results are recorded in `docs/WAITER_VERIFICATION.md`.



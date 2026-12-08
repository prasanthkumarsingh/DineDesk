> Historical verification record. Current shared-hub results and limitations: [Local hub verification](LOCAL_HUB_VERIFICATION.md).

# Waiter implementation verification

Verified on 15 October 2026, Windows / Node 24.15.0 / pnpm 10.30.3.

| Check | Result |
| --- | --- |
| Root TypeScript (`pnpm.cmd typecheck`) | Passed |
| Waiter TypeScript (`pnpm.cmd typecheck:waiter`) | Passed |
| Full regression suite (`pnpm.cmd test`) | 74 tests passed across 8 files |
| Combined `pnpm.cmd check` | Passed: both TypeScript projects, all tests, POS production build |
| POS Vite production build | Passed; 1,913 modules |
| Electron main/preload build | Passed |
| Expo dependency compatibility (`expo install --check`) | Passed after aligning React Native to 0.83.10 |
| Android native project generation (`expo prebuild --platform android --no-install`) | Passed; system UI module installed; generated project is gitignored |
| Android Hermes export (`expo export --platform android --max-workers 2`) | Passed; 1,272 modules, approximately 3.7 MB JS bytecode, output `apps/waiter-app/dist` |
| Metro React resolver check | Resolves mobile React 19.2.0 from waiter-app; POS remains on 19.2.4 |
| Expo Doctor | 19/20 checks passed; duplicate React/React DOM diagnostic due to the hoisted monorepo having POS 19.2.4 and Expo 19.2.0. Metro explicitly pins mobile React/React DOM to the app's versions. Native-device validation remains pending. |
| Android APK | **Not built: Android SDK/JDK/adb unavailable** |

The 13 new tests cover hub restart persistence, concurrent table opening, duplicate command IDs, lost acknowledgment recovery, command ownership, exact guest totals, Dine-in unavailability rollback, isolating existing POS drafts, incremental station KOTs and paired print jobs, printer failure after acceptance, missing/logged-out staff-session enforcement, tenant/outlet scope, restricted action denial, pairing single use, bill requests/acknowledgment, served readiness and WebSocket cursor recovery. Mobile SQL tests use an Expo SQLite bridge shim backed by Node SQLite to exercise real SQL close/reopen behavior. A dedicated test verifies durable cancellation tombstones reject a delayed POST after restart and cannot undo an accepted KOT.

The native Android camera, SecureStore, Expo SQLite bridge, active vibration, LAN/TLS deployment, actual KDS/printers and UI gestures were not exercised on a device or emulator. Production staff authentication and real KDS/printing remain integration work; demo paths are visibly labelled. The isolated demo request does not reach the real cashier; use the shared browser-POS hub setup for that workflow.

Some Windows build commands initially hit sandbox filesystem/user-info restrictions; the same commands passed with approved execution outside that sandbox. These were tool-environment restrictions, not skipped build checks.

See [setup, pairing and exact local/EAS Android build commands](WAITER_APP.md).


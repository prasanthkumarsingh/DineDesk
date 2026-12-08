# Local hub verification — 18 October 2026

Current pairing update: the POS now provisions local HTTPS and displays a certificate-pinned QR without manual address/token setup. Android native TLS acceptance and wrong-certificate rejection were verified on the emulator. See [QR pairing fix and verification](PAIRING_FIX.md). Older certificate/manual-enrollment limitations below describe the earlier implementation. Physical phone/camera verification is still pending.

Native-build follow-up: a real Windows debug APK now builds successfully after the OneDrive filesystem repair, and native startup plus the Tables screen were verified on an Android emulator. See [Android build and launch results](ANDROID_BUILD_FIX.md). Limitations below describe the initial hub milestone; real-phone and live-hub device testing remain pending.

## Executed successfully

| Check | Result |
|---|---|
| Root `pnpm.cmd typecheck` | Passed |
| `pnpm.cmd typecheck:waiter` | Passed |
| `pnpm.cmd test --maxWorkers=1` | 78 tests passed across 10 files |
| `pnpm.cmd build` | POS production bundle passed |
| `pnpm.cmd build:electron` | Main/preload bundle passed |
| `pnpm.cmd --filter @dinedesk/waiter-app export:android` | Android Hermes JS/assets export passed; not an APK |
| `node scripts/smoke.mjs` | Hidden Electron renderer/IPC/layout/availability smoke passed; isolated smoke database |
| `pnpm.cmd hub:data migrate` | Real CLI migration passed using an isolated verification DB |
| `pnpm.cmd hub` + HTTP `/health` | Real standalone startup and health passed on loopback port 44319; process stopped afterward |
| `hub:data export`, `backup`, import dry-run, committed import and repeat import | Real CLI commands passed against isolated verification data; repeat returned `alreadyImported: true` |

Some Windows build/runtime operations required execution outside the filesystem sandbox: Vite/esbuild path access, tsx Windows user information, Hermes execution and offscreen Electron. They passed with that access. Metro recovered from an unreadable build cache by crawling again. A parallel test run during concurrent builds had a worker exit, and an earlier run timed out rebuilding unchanged availability projections. The projection work was reduced; the final complete suite passed with one test worker. No production restaurant data was reset or imported during verification. Generated CLI test data is under gitignored `artifacts/hub-cli-verification`.

## Covered behavior

`tests/local-workflow.test.ts` exercises an empty hub through actual authenticated HTTP handlers: Manager creates menu items, paired waiter reads the same prices, opens a table, assigns two guests and sends items. POS state contains those lines. Every station KOT creates two queued destination jobs. A later drink creates only that drink's next ticket. Current Dine-in unavailability rejects a mixed submission atomically. Same-command retries return the original result; changed payload and cross-outlet claims fail. Previewing an 80 mm template leaves jobs untouched. Independent simulation attempts, counter-only retry, audited REPRINT output, foreign-key integrity, restart persistence and original command lookup are checked. Independent outlet hubs reject each other's devices and receive distinct fresh identities.

Migration tests cover read-only source retention by design, dry-run state equality, duplicate identities, changed identity contents, refusal to overwrite populated state, invalid relationships, fractional stored money, named invoice charges, preserved IDs and payment evidence. Existing domain tests cover shared guest invoice allocation, exact money rounding, billing without extra KOTs, payments, shifts, cancellation/preparation changes, holds and print uncertainty.

`tests/shared-hub.test.ts` starts a real TCP Fastify hub and real Vite proxy in external mode, authenticates through the POS proxy, changes shared state and confirms the independent hub sees it. Closing the hub returns a useful 503 from POS, without creating another database. Existing waiter tests exercise authenticated WebSocket cursor recovery, original-session pinning, concurrent opening, missing/logged-out staff, cancellation tombstones and receipt ownership. Mobile queue tests execute durable queue/draft SQL through a Node-backed Expo bridge shim and cover pending/uncertain/review states. The HTTP/domain flow has no internet dependency and needs no Supabase credentials.

## Not performed on restaurant hardware

- No real Android phone or emulator was used in this pass. Camera pairing, native SecureStore/SQLite, UI gestures, Wi-Fi interruption and native certificate trust are not claimed as device-tested.
- No APK/native Gradle build or signed Android release was produced in this pass. The successful Android export verifies JavaScript and Hermes assets only.
- No certificate was issued or installed, and no real LAN DNS/firewall/router changes were made. HTTPS is enforced by the app, and direct hub LAN binding requires configured TLS; restaurant certificate provisioning and on-phone acceptance remain operator integration work.
- No physical kitchen/counter printer or live KDS was connected. All printer delivery records are explicitly simulated with `physical_confirmed=0`. Hardware protocol and acknowledgment integration remain pending.
- Internet-loss and disconnection rules are verified at API/domain/queue boundaries, not by physically unplugging this restaurant's network. Real-device airplane/Wi-Fi testing is still needed.
- No Windows startup service/scheduled task, installer deployment, multi-terminal load test, general cloud reconstruction, or production Supabase integration was performed.
- Existing business data was not available for an operator-led import comparison. Synthetic migration fixtures and isolated CLI files were verified; the original restaurant export must still be compared against imported counts and financial evidence before retiring its storage.

Setup and remaining integration checklist: [README](../README.md).

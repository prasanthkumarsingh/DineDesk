> Historical verification record. Current shared-hub results and limitations: [Local hub verification](LOCAL_HUB_VERIFICATION.md).

# Verification record

Executed on Windows with Node 24.15.0, pnpm 10.30.3 and Electron 40.2.1.

| Check | Result |
|---|---|
| TypeScript strict type checking | Passed |
| Vitest domain and Fastify/SQLite integration | 17 tests passed |
| Vite production build | Passed |
| Bundled Electron main and sandbox preload | Passed |
| Hidden Electron renderer / IPC / SQLite smoke | Passed |
| Desktop 1366×768 and tablet landscape 1024×768 | Electron screenshots captured and visually reviewed; order controls asserted within viewport |
| SQLite restart, full rollback, command replay | Passed in integration tests |
| Offline events and outbox retained after restart | Passed |
| Supabase live Auth / Storage / sync | Not configured; not tested |
| PostgreSQL tenant RLS | Executable SQL assertions supplied; not executed without database |
| Hardware dual-printer routing | Not tested; simulated adapters only |
| Merchant payment or provider refunds | Not tested; manual/mock only |
| NSIS installer build/install/signing | Instructions supplied; not performed |

Tests verify guest shared allocation and preserved invoice snapshots; line-level tax/discount rounding with BigInt intermediates; side-effect-free preview; preparation notes requiring kitchen submission; incremental drink tickets; per-station kitchen/counter pairs; duplicate open/KOT requests; independent failed-job retries; delivery-unknown audit gating; mixed payments and change; pending/unknown reservation; Pluxee eligibility caps; cancellation/replacement; holds; custom quantity splits without KOT; cash/refund/movement declaration math; stale revisions; exact paise distribution; atomic rollback; SQLite restart and authenticated HTTP failures.

UI QA uses the actual local packaged renderer in a hidden Electron window. Original screenshots are in `artifacts/`. Windows display scaling produces screenshots with device-pixel dimensions larger than the logical viewport. This verifies Electron Chromium rendering, not every supported browser engine. Browser-specific IndexedDB recovery and multi-tab behavior have not received interactive browser QA.

Rerun local Electron UI verification after building:

```powershell
pnpm.cmd build
pnpm.cmd build:electron
node scripts/smoke.mjs
```

The smoke helper creates a separate fixture DB under `artifacts/smoke-data/`, opens a demo shift there, and captures the table map and order views. It does not use the normal user's outlet DB. Local binaries and this fixture DB are excluded from the source archive.

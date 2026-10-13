# DineDesk POS

A working offline restaurant billing development starter with original branding. React browser preview and sandboxed Electron desktop share the same TypeScript domain. Hardware printing, payment acceptance, complete cloud sync and operational production validation remain pending.

## Requirements

Windows 10/11, Node.js **24.x** (built-in `node:sqlite`) and pnpm **10.30.3**. Electron 40 includes Node 24. The SQLite API is still experimental in the selected runtime. Install pnpm if needed with `npm install --global pnpm@10.30.3`.

In PowerShell, use `pnpm.cmd` if execution policy prevents loading `pnpm.ps1`. All commands below run at the repository root.

```powershell
pnpm.cmd install --frozen-lockfile
pnpm.cmd dev
```

Open **http://127.0.0.1:5173**. Browser demo data is persisted in IndexedDB on this browser profile. It does not provide production outlet synchronization. No cloud credentials are required.

Demo staff: **Meera / 1234**, **Arjun / 1234**, **Manager / 2468**. These are fictional, insecure development identities. Local staff identity is separate from Supabase owner authentication.

## Try the vertical slice

1. Sign in as Meera, open a shift with ₹2,000, and select an available table. Existing sample tables can also be opened.
2. Add paneer tikka with the Shared guest selected. Use guest tabs when adding individual guest items; existing item guest dropdowns change allocation.
3. Send KOT. In KOT & printing, preview the kitchen and counter jobs; simulate a kitchen success and counter failure, then retry only the counter.
4. Add a fresh lime soda and send again. The next ticket contains only the new drink and routes to Beverage with its matching counter job.
5. Bill & pay → By guest / equal shared. Review exact per-guest totals and issue immutable invoices. Alternatively split whole item quantities with By item quantity.
6. Collect a partial cash amount, then the remainder by manually recorded UPI with an external reference, or choose the clearly labelled mock provider. Each guest invoice is paid separately.
7. Preview receipts. Cash & shifts supports paid-in, paid-out, drops and denomination closing. Physical cash excludes non-cash methods. Manager PIN 2468 records a variance review.

Quantity decreases after sending require a reason. Holding prevents submission; release before KOT and invoicing. Modifier / kitchen-note changes create cancellation and replacement tickets. Issued content is locked. Refund corrections are append-only manual records, not actual provider reversals. Ctrl+K focuses item search on the order screen; Ctrl+Enter commits an incremental KOT. Both shortcuts work in browser and desktop.

## Electron

Use the production renderer:

```powershell
pnpm.cmd build
pnpm.cmd desktop
```

For renderer hot reload, run `pnpm.cmd dev` in terminal 1, then in terminal 2:

```powershell
$env:DINEDESK_DEV_URL='1'
pnpm.cmd desktop
```

The renderer is sandboxed with context isolation and no Node integration. Preload exposes only read and validated command IPC. Main starts a Fastify hub bound to loopback with a random session bearer token and writes SQLite to Electron's `userData` directory (normally `%APPDATA%\DineDesk POS` or the package name in development). Renderer credentials never include service-role keys. Browser demo and desktop databases are separate.

Standalone hub for API development:

```powershell
$env:HUB_TOKEN=[guid]::NewGuid().ToString('N')+[guid]::NewGuid().ToString('N')
$env:HUB_DB_PATH='./dinedesk.db'
pnpm.cmd hub
```

`GET /v1/state` and `POST /v1/commands` require `Authorization: Bearer <HUB_TOKEN>`. No browser CORS or LAN access is enabled. Device pairing, authenticated production staff sessions and waiter/KDS clients are future work. See [contracts](docs/ARCHITECTURE.md).

## Verify

```powershell
pnpm.cmd typecheck
pnpm.cmd test
pnpm.cmd build
pnpm.cmd build:electron
```

Tests exercise money allocation, ordering, payment constraints, cash, idempotency, independent print jobs, authenticated HTTP handling, rollback and SQLite restart persistence. Desktop and tablet screenshots were inspected in hidden Electron Chromium. See [verification](docs/VERIFICATION.md) for actual results and checks not performed. Supabase RLS assertions are supplied separately and require a disposable PostgreSQL/Supabase instance; they are not claimed as executed here.

## Seed & environment

The first browser / SQLite load automatically seeds The Tamarind Table with 20 tables, 39 menu items, variants and modifiers, five active sessions, one completed invoice and a historical closed shift. The seeded tax of 5% is illustrative, not a tax classification or compliance recommendation. Seeded historical denomination/cash records are fictional demo fixtures.

To reset browser data, delete `dinedesk-demo` from browser DevTools → Application → IndexedDB and reload. To reset desktop data, quit Electron, back up the database, then remove `dinedesk.db` from the userData directory. To reset the standalone hub, stop it and remove its configured DB after backing it up. Resetting removes transactions; do not use demo reset on operational data.

Copy `.env.example` to `.env` only if you want Supabase owner login. Use a public anon key, never a service-role key or database password in Vite variables. [Supabase setup](docs/SUPABASE.md) covers migration, memberships, private file storage and isolation testing. Automatic bidirectional synchronization is incomplete/disabled; unsynced records stay safely queued locally.

## Windows installer

```powershell
pnpm.cmd package:win
```

This builds the renderer, bundled Electron main and preload, and an NSIS installer under `release/`. Builder may download Windows packaging tools on the first run. Code signing, installer testing, real printer adapters, payment merchant onboarding and deployment operations remain release prerequisites. Generated installers are not included in the source ZIP.

## Deliverables

Source is organized into `apps/pos-desktop`, `services/outlet-hub`, and the seven shared packages requested. Package sources are imported directly through the root TypeScript/Vite toolchain; workspace manifests and pnpm lockfile are included. UI Button/Dialog follow shadcn-style component patterns using Radix, CVA and Tailwind. Menu thumbnail fallbacks and table drawings are original local SVG assets; no proprietary Petpooja assets are used.

The source ZIP excludes dependencies, build caches, local DBs and secrets. [Feature checklist](docs/FEATURES.md) separates working features, simulations and pending integration work.

> Superseded installer: 0.2.0 has an NSIS/32-bit PowerShell setup defect. Use **0.2.1**; see [installer fix verification](INSTALLER_0_2_1.md). The evidence below records the original printing implementation and its 0.2.0 artifact.

# Windows printing verification � DineDesk 0.2.0

## Artifact and scope

- Installer: `C:\Users\prasa\OneDrive\Desktop\resturant-pos\release\DineDesk POS Setup 0.2.0.exe`
- Windows x64, version **0.2.0**, SHA-256 **1576c993535853d17018b983dcece742533cd3cc8cade87a91be494c26e701ae**. The adjacent `.sha256` file contains the same value.
- PowerShell `Get-AuthenticodeSignature` reports **NotSigned**. Build used `pnpm.cmd package:win --config.win.signAndEditExecutable=false`; executable metadata may retain Electron defaults because resource editing was disabled. Check the installer filename, fingerprint and hub Diagnostics version, rather than relying on Explorer's executable metadata.
- `scripts/verify-printing-installer.mjs` extracted the actual installer without running it. Verified embedded `resources/hub/hub.cjs` and Electron main/preload hashes against `resources/hub/printing-build.json` and current source/build files. Verified version and Printer Settings in the embedded app.asar. Implementation identifier: `windows-queue-gdi-v1`. Evidence: `artifacts/printing-installer-inspection/result.json`.
- This environment is Windows. There is no disposable Windows VM or attached thermal printer available. The existing restaurant database/service were not stopped, installed over or used for tests. All mutable runtime tests used temporary or artifacts test directories. No real paper output is claimed passed.

## Source inspection and implementation

Original simulated success path: `apps/pos-desktop/src/App.tsx` instantiated `SimulatedPrinter`, then sent a `print` result to the hub. `packages/domain/src/index.ts` assigned that status, and `packages/db-sqlite/src/index.ts` inserted a simulated printer_deliveries row with physical_confirmed=0. The preview used a browser print dialog. Those were not physical printer acknowledgements.

Current KOT path: POS Send KOT / Ctrl+Enter ? desktop command IPC ? authenticated `/v1/commands` ? transactional SQLiteStore/domain KOT calculation ? one combined incremental ticket and two independently tracked jobs ? hub PrintWorker ? WindowsQueues ? hidden Windows PowerShell/.NET PrintDocument ? the explicitly named Windows queue. The existing last-sent quantity/note/modifier logic remains authoritative. Mixed stations are consolidated to meet the one-slip-per-destination requirement. Repeated commands are deduplicated; a second send with no changes adds no tickets.

Current bill path: Bill & pay issues the existing immutable invoice ? Print customer bill sends `billPrint` ? one invoice-keyed COUNTER job with snapshotted invoice text ? same worker and explicitly saved Billing Counter queue. Neither issuing nor printing an invoice invokes KOT creation. Repeated bill-print clicks reuse the first job; an extra copy requires audited reprint. Bill and test tickets carry a kind label and do not consume KOT numbers.

Printer Settings queries `/v1/printers` through the existing desktop preload bridge. Both enumeration and submission execute in the hub's Windows identity. Settings saves branch-scoped Simulation/Physical Printing mode and two explicit queue names. Labelled test slips use the same durable queue, including when there are no orders. Test slips without orders live in authoritative outlet_state (not the relational KOT projection, which requires a table session). Queued and historical simulated jobs are not automatically sent to hardware when physical mode is selected. Existing station simulation overrides are superseded by the two branch destinations.

The worker records submitting before invoking Windows. It never automatically retries submitted or delivery-unknown jobs. Only pre-Print failures returned by the helper are known safe to retry, independently, after 15 seconds. Helper crashes/timeouts, Print exceptions and restart during submitting produce outcome unknown. An audited manual reprint requires a reason, records an audit event and prints REPRINT; it uses the newly saved branch destination. Pending destinations remain pinned after an attempt. Public commands cannot forge internal/printed/submitted outcomes. Delivery records retain adapter, actual queue, status, output and error; physical_confirmed remains zero.

Windows queue acceptance is **not paper confirmation**. Windows can accept an offline job and retain it until reconnection. That job is submitted, not failed; DineDesk must not send it again. Inspect/cancel queued Windows work before requesting a manual duplicate.

## Installation inspection

Inspected `package.json`, `scripts/build-hub.ts`, Electron main/preload, `installer/installer.nsh`, `installer/service.ps1`, `installer/HubService.cs`, hub configuration/ownership and the existing Windows installation guide. The NSIS artifact bundles renderer/Electron, Node 24.15.0, hub, maintenance tools and C# service host. Restaurant PCs need no Node/pnpm/developer terminal. The per-machine installer provisions LocalService with delayed automatic startup and SCM recovery; data/ACLs are rooted in ProgramData, outside the installation directory. The desktop waits for authenticated hub readiness and does not own the installed service's lifetime. Uninstall retains business data. These are inspected implementation properties, not a clean-VM installation/SCM acceptance result.

## Checks actually run

| Check | Result |
| --- | --- |
| `pnpm.cmd typecheck` | Passed |
| `pnpm.cmd test` | Passed: 120 tests / 17 files |
| New destination printing tests | Passed: incremental changes, one copy per destination, concurrent worker ticks, repeated sends/bill clicks, counter-only bill, failed counter isolation, unknown output, audited reprint, restart recovery, simulation isolation, empty-order test slips, blocked client outcome forgery |
| Domain station consolidation | Passed: mixed stations produce one ticket / two jobs, preserving deduplication |
| WindowsQueues real enumeration | Passed under interactive test identity `PRASANTH\prasa`; only Microsoft Print to PDF and OneNote were listed |
| Missing queue via real helper | Passed: nonexistent acceptance queue returned failed and an identity-specific machine-wide installation/Print permission error; no Windows job was submitted |
| `pnpm.cmd package:win --config.win.signAndEditExecutable=false` | Passed; current installer built |
| `node scripts/verify-printing-installer.mjs` | Passed; actual installer content and hashes checked |
| `node scripts/verify-hub-runtime.mjs` | Passed: bundled Node/hub, authenticated command, forced child termination/restart and committed data preservation on an isolated random port |
| `node scripts/verify-windows-lifecycle.mjs` | Passed with exit 0: packaged production app, Printer Settings UI/mode/two test buttons, duplicate launch, close/reopen while hub remains available, isolated hub termination/restart, diagnostics recovery and preserved records. Test refuses to run if port 4310 is already occupied. Test harness cleanup was corrected to recognize signal-terminated children. |
| `node scripts/verify-windows-desktop.mjs --packaged` | Final run passed with exit 0: sandbox bridge/isolation, login, desktop/tablet layout, session restore and retry controls. An earlier run completed assertions but exited with Windows invalid-handle error; the repeat completed cleanly. The logged intentional Hub temporarily unavailable IPC error is part of the injected retry test. |
| Clean PC install, elevated SCM operation, ACLs, upgrade/uninstall and actual reboot | Not performed; no disposable VM available |
| LocalService visibility/access to real thermal queues | Not performed; must verify on second PC |
| Physical bill/KOT/test paper output, cutting, margins, offline spooler recovery and forced submission crash | Not performed; on-site acceptance required |

Follow [the A�F physical acceptance checklist](PRINTING_ACCEPTANCE.md). Confirm correct paper output with an operator before deploying this acceptance build for real service.

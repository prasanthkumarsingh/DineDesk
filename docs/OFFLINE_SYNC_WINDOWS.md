# Windows walkthrough: offline operations and automatic cloud delivery

Candidate: POS/hub **0.2.11**, waiter **0.2.4 / Android versionCode 6**. These builds are for staging/pilot review. No hosted migration, deployment, live restaurant modification or live hub shutdown was performed. Physical acceptance is deliberately deferred in [one cumulative checklist](PILOT_ACCEPTANCE_CHECKLIST.md).

## Already worked / fixed / evidence / pending

| Already worked | Fixed in this change | Verified how | Still pending |
|---|---|---|---|
| Activated branch identity, local personal PIN verification and applied policy | Policy exchange no longer blocks hub startup; finite cloud-call deadlines | Activation/staff/restart tests; disposable HTTP exchange | Installed Windows service reboot with WAN blocked |
| Local orders, incremental KOTs, splits, mixed recorded tenders, shifts and independent print worker | New reporting transport never invokes business commands/printing | Domain/printing/staff regressions; packaged scenarios described in saved evidence | Actual Android orders and observed paper |
| Durable waiter drafts, original-ID result lookup and replay checks | Removed false “not sent” certainty after attempted delivery; Checking delivery / Accepted by branch labels | Actual app queue SQL/logic via Node SQLite native bridge; waiter HTTP tests | Native SQLite/SecureStore/process-death/LAN-loss UI on phone |
| Owner policy/configuration and exception exchange | Added complete sanitized business entity delivery instead of optional service-key-only reporting | New SQLite outbox tests; actual PostgreSQL ingestion/RLS | Hosted Auth/PostgREST/network behavior |
| Local audit and linked reversals | Added causal entity versions, transactional dedup receipts, immutable financial history checks, poison-record isolation and retained repair errors | `business-sync.test.ts`, `business_delivery.sql`, RPC failure scenarios | Real disk/power failure and representative longest outage |
| Existing branch policy apply feedback | Added separate local/cloud diagnostics, last received branch data and date totals, read-only reconciliation CLI | Typechecks/builds, real SQLite/PostgreSQL comparison and installer fingerprints | Native screen/scale/performance review |

## Use one installed branch during an outage

1. Sign in to the normal POS with a personal staff account. The POS talks to the local service, not directly to Supabase to bill. Verify **Diagnostics → Hub diagnostics** shows the local hub version and printing mode. First activation and the first provisioning of an account require the normal online setup; an unactivated PC is not a fallback owner account.
2. On the paired phone, sign in to the branch with the personal Waiter account. Pairing uses the POS **Connect waiter** QR and its LAN HTTPS address/certificate. The phone does not require public DNS or internet login for already provisioned local service. Keep Wi-Fi/LAN working when testing WAN loss.
3. Open a shift, take orders, send incremental KOTs, split bills, record tenders and declare cash normally. A reachable local printer works independently of WAN. Owner restrictions remain in force; a sensitive action requiring an absent owner remains pending. An independently authorized local approver can approve within the applied policy.
4. If a phone loses LAN, its personal draft/queue stays on that phone. **Draft — not sent** means unattempted; **Checking delivery** means the hub might already have committed. Open **Connection & sync** and reconcile the original command ID before creating a replacement. **Accepted by branch** means a durable hub acknowledgement, not paper. Review stale sessions/menu/permissions rather than blindly retrying under a new ID.
5. Restore WAN. The hub uploads automatically while POS/phone remain open, using the activated branch identity. No restart, sign-out, reinstall or Sync button is needed. Policy changes also resume; owner changes remain Pending until the branch actually applies/acknowledges them. Provider-dependent money operations still require actual provider confirmation; recorded UPI/card/Pluxee and refunds are not proof of money movement.

## See delivery, repair and owner totals

Open POS **Diagnostics** or **Settings → Connection & integrations → Cloud reporting delivery**. Check local hub reachability separately from cloud reachability, pending count, oldest pending materialized record, backfill state, last successful record upload, invalid count and specific repair IDs/errors. An available cloud heartbeat does not prove all records were received; a zero pending count does not prove reconciliation. `dirty` means materialization/backfill remains, even if the upload count is currently zero. Invalid rows are retained; do not delete the outbox, alter versions or force an older backup onto newer cloud data.

In **Owner Portal → restaurant → branch → Staff & Permissions**, the **Branch reporting delivery** section shows last contact, last business data received, backlog at last contact and totals for the selected original branch business date. Restaurant and branch names appear together. A never-synced branch shows **No business data received; sales are unknown**. Old/offline contacts and pending backfill mean received totals can be incomplete. Cloud reporting does not overwrite local sales or issue duplicate KOTs/bills. Existing legacy POS cloud `report_snapshots` are retained for compatibility, not populated by a second upload; use this new Owner Portal section for activated-branch reporting.

## Read-only reconciliation for one branch and business date

Run on the branch PC after writes have settled and cloud delivery has drained. Use a personal account explicitly permitted to view reports. The CLI reads current sanitized hub business data and cloud records, detecting changes not yet materialized; it does not backfill, requeue or change business/delivery records. It creates and discards only a local login session. Pending, dirty, invalid or unfinished backfill also cause a nonzero exit. The PIN is read securely and never printed by the tool. Adjust the install path if a custom folder was chosen:

```powershell
$hubTools = 'C:\Program Files\DineDesk POS\resources\hub'
$env:DINEDESK_STAFF_ID = 'the-personal-staff-sign-in-id'
$staffSecret = Read-Host 'Personal reporting account PIN' -AsSecureString
$env:DINEDESK_STAFF_PIN = [System.Net.NetworkCredential]::new('', $staffSecret).Password
try {
  & "$hubTools\node.exe" "$hubTools\reconcile-branch.mjs" '2026-11-21' "$env:ProgramData\DineDesk\hub\admin-token"
} finally {
  Remove-Item Env:\DINEDESK_STAFF_PIN
  Remove-Item Env:\DINEDESK_STAFF_ID
  $staffSecret.Dispose()
}
```

From a development checkout, substitute `node scripts/reconcile-branch.mjs YYYY-MM-DD <disposable-admin-token-file> [http://127.0.0.1:PORT]`. The tool restricts its connection to loopback. Output includes missing IDs in each direction, mismatched versions/hashes, duplicate input, counts, invoice/discount/tax/tender/refund totals and expected/declared/variance cash, plus delivery status and undated historical invoices. Exit code 1 means mismatch. A cloud error is a failure, not a zero total. Capture output in pilot evidence after checking that no active sale/configuration change is moving the comparison boundary. The business date is stored at original issuance/payment/declaration, not recomputed from today's timezone.

If invalid/version-chain records exist, retain the local DB/backups and error IDs. Support must reconcile the confirmed branch, cloud receipts and latest consistent local state before an audited repair. Restoring an old backup does not authorize replacing newer cloud data. Unbound old databases require assisted branch identity review; never assign them by matching a restaurant/branch name.

## Exact migration preview and automated commands

Use Windows x64 Node 24.15.0 with the repository's installed dependencies. The portable PostgreSQL 17.6 test runtime is under ignored `artifacts/postgres-runtime/pgsql`; the cluster is disposable, loopback-only on port 55539. These commands do not use a hosted URL:

```powershell
# Start only the disposable test cluster, never the restaurant service.
& .\artifacts\postgres-runtime\pgsql\bin\pg_ctl.exe -D .\artifacts\postgres-runtime\cluster -l .\artifacts\postgres-runtime\cluster.log -o '-h 127.0.0.1 -p 55539' -w start

# Exact forward-migration dry run: creates a new dinedesk_sync_preview_*_test DB,
# applies earlier migrations, validates the new migration inside BEGIN/ROLLBACK,
# and asserts the new reporting table is absent after rollback.
node scripts/preview-offline-migration.mjs

# Apply every migration and run actual SQL/RLS tests on another new test DB.
node scripts/verify-postgres.mjs

# Preview SQLite upgrade only against a NEW disposable file (optional source copy).
pnpm.cmd exec tsx scripts/preview-staff-migration.ts --target artifacts/offline-upgrade-preview.db
# Existing data preview, source opened read-only; choose an unused target name:
# pnpm.cmd exec tsx scripts/preview-staff-migration.ts --source D:\Disposable\old.db --target artifacts/offline-upgrade-copy-preview.db

pnpm.cmd typecheck
pnpm.cmd typecheck:waiter
pnpm.cmd --filter @dinedesk/company-admin typecheck
pnpm.cmd exec vitest run --maxWorkers=2

# After a final build and installer extraction; no rebuild between runtime cases:
node scripts/verify-staff-installer.mjs
node scripts/verify-dynamic-binaries.mjs --offline-sync --desktop-browser

# Stop only the cluster started above when finished.
& .\artifacts\postgres-runtime\pgsql\bin\pg_ctl.exe -D .\artifacts\postgres-runtime\cluster -m fast -w stop
```

The new forward SQL file is `supabase/migrations/202611210001_branch_business_delivery.sql`; prior applied migrations were not edited for this feature. To preview the SQL directly in an **existing disposable pre-delivery database**, use the following exact equivalent (not against a database where this migration already exists):

```powershell
& .\artifacts\postgres-runtime\pgsql\bin\psql.exe -h 127.0.0.1 -p 55539 -U postgres -d dinedesk_your_pre_delivery_test -X -v ON_ERROR_STOP=1 -c BEGIN -f .\supabase\migrations\202611210001_branch_business_delivery.sql -c ROLLBACK
```

No hosted push command was run. Production migration approval/deployment belongs to the normal DineDesk release process. The SQL script above does not substitute a minimal test Auth bootstrap for a hosted Auth integration test.

## Compatibility, artifacts and rollout

| Installation | Compatibility / one-time action |
|---|---|
| Existing POS/hub 0.2.10 | Existing local business, activation and policy protocol retained. **One-time upgrade to 0.2.11 required** for complete activated-device business delivery, background-only startup, diagnostics and reconciliation. Old hub will not acquire this feature from an owner policy edit |
| Existing waiter 0.2.3 | Existing waiter ordering/enrollment API remains compatible with 0.2.11 hub. **Upgrade to 0.2.4 build 6** for truthful uncertain-delivery UI. Old app must not be used to demonstrate the corrected delivery labels |
| Owner Portal | New source/build needed to display `branch_business_*` delivery/date totals. Existing policy/configuration editors reused; restaurant changes thereafter are data changes, not app updates |
| Existing confirmed data | Startup adds SQLite delivery tables/triggers/schema marker 4; keeps existing business IDs/settings; resumes eligible backfill. Automatic pre-migration SQLite backup mechanism retained |
| Unassigned historical data / PC replacement | Assisted activation/recovery review required. Old local IDs are not guessed into a restaurant; DPAPI/TLS/paired devices require the existing recovery process |

Produced artifacts: `release/DineDesk POS Setup 0.2.11.exe` (unsigned Windows x64 installer), `artifacts/DineDesk-Waiter-0.2.4.apk` (standalone release APK, bundled JS; internal development signing). Fingerprints and exact executed runtime evidence are recorded in `artifacts/offline-sync/release.json` and `artifacts/dynamic-config/binary-result.json`. Signing does not establish physical acceptance. Do not distribute the generic APK filename without checking its version/hash.

Rollout after staging/manual acceptance:

1. Review all prior migration dependencies and the new migration on a disposable database; test real staging Auth/PostgREST with two same-named branches. Back up using the normal retention procedure. Apply forward hosted migrations only through the separately approved deployment process.
2. Release Owner Portal source after the database API is available. Confirm no-data/pending/error reporting, owner RLS and branch isolation.
3. In the restaurant's planned maintenance window, preserve a consistent hub backup including activation/TLS/credentials, then install 0.2.11 normally. Do not replace/delete the restaurant DB or reset policy. Sign in once after the service upgrade; normal subsequent owner changes require neither restart nor sign-out.
4. Update phones in place to 0.2.4 code 6, preserving application data/pairing. Verify staged drafts before any reinstall/data-clear operation. No physical phone was upgraded by this task.
5. Confirm activated scope, applied owner policy, backfill, automatic delivery and date reconciliation. Keep local service running during normal later WAN outages. Finish all deferred cases in the cumulative checklist before calling the pilot accepted.

## Verification categories

Automated unit/integration assertions, actual disposable PostgreSQL, extracted packaged runtime, browser renderer, Android emulator/native device and physical paper are separate categories. Final counts and runtime outcomes are in the saved evidence files. No Android emulator run, physical Android acceptance, hosted migration, production deployment, real provider refund or observed printer paper is claimed by this change. All deferred physical/native/hosted checks remain explicitly Pending manual test in the cumulative checklist.

### Recorded final run — 21 November 2026

| Category | Result and exact boundary |
|---|---|
| Automated regressions | **164 tests passed, 26 files**; source, SQLite, API and queue tests. Some installer/Expo-native boundaries use explicit test doubles; this is not physical device acceptance |
| Real PostgreSQL | **8 SQL test files passed** on disposable PostgreSQL 17.6, plus upgrade-preservation fixture; real roles/RLS, device scope, atomic deduplication, malformed-neighbor isolation, schema/scope rejection and older-backup/invoice-ID conflicts |
| Migration previews | New forward PostgreSQL migration validated under BEGIN/ROLLBACK; SQLite preview created only a new disposable DB |
| Final packaged runtime | Same EXE/APK fingerprints throughout cases; extracted bundled hub + actual ASAR renderer in headless browser + HTTP waiter protocol + real PostgreSQL RPCs through a local bridge. WAN outage, local restart, offline waiter KOT and cashier billing/shift declaration, mixed recorded tenders, independent approvals and refund all passed |
| Delivery failures | Each fault hit a **nonempty 20-record batch**: before execution; transaction processed then rolled back; committed response lost. Final normal reconciliation: **115 local / 115 cloud**, no missing/mismatched/duplicated entities, exact matching financial totals |
| Financial comparison | 5 invoices; original invoice totals **346350 paise**; discounts **8000**, tax **7350**, recorded tenders **154350**, refunds **100**. Invoice and tender totals differ because one test bill remains unpaid; all components match the hub independently |
| Actual older SQLite restore | Newer cloud financial records remained unchanged. Reconciliation correctly exposed later records missing from the restored local backup and a staff directory version mismatch even with queue length zero. **Support/newer consistent backup required**; no silent cloud-to-local merge or forced overwrite was claimed |
| APK artifact | Native metadata confirms **0.2.4 / code 6** and bundled Checking delivery text. No Android device/emulator attached; no native runtime pass claimed |
| Deferred acceptance | Installed Windows service/upgrade/reboot, physical Android and LAN/TLS, hosted Auth/PostgREST, actual printer paper and representative pilot load: **Pending manual test**, all together in the cumulative checklist |

Final fingerprints (also machine-checked in `artifacts/offline-sync/release.json`):

```text
DineDesk POS Setup 0.2.11.exe
SHA256 c90efe300eaecb1654fe55ecb039f307a82fdb079662f111fcfb90dba21bcfb9
DineDesk-Waiter-0.2.4.apk
SHA256 22ea3b64da16bf7d1e0e2940f3e44d212b37f36089a972149b86dd29fb3f085e
```

Machine-readable proof: `artifacts/offline-sync/verification.json`, `packaged-result.json`, `postgres-results.json`, `vitest.json`. `node scripts/collect-offline-evidence.mjs` rejects stale evidence belonging to another EXE/APK fingerprint. The internal Windows installer is unsigned (`NotSigned`); the APK uses the existing internal development signing certificate. The disposable PostgreSQL cluster is stopped after verification; test databases/evidence remain for inspection.

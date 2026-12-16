# DineDesk POS activation recovery

Verified 16 December 2026. Local builds only. No hosted migration, installation, release or restaurant mutation was performed.

## Findings

Company Admin derives Activated from pos_primary_hubs. Windows could previously choose Archive on failed release, a DNS failure, pending delivery or open work. That path made a backup and cleared the working files without a cloud receipt. Company Admin then had no recovery action. The existing 202611300001 migration supports device-authenticated release and retry, but does not provide an admin recovery operation or prevent rebinding a retired secret with a new code.

The installed hub and Company Admin point to the same linked Supabase project. Read-only checks found migration 202611300001 installed, two assignments, zero release receipts and no release audit event. The null-input release API probe returned HTTP 200 with assignment_mismatch. Anonymous activation reads and admin status requests returned 401 as expected.

| Activation (IST) | Last business contact (IST) | Last record received (IST) | Last pending / rejected |
|---|---|---|---|
| 22 Nov 2026 17:41 | 1 Dec 09:23 | 27 Nov 08:08 | 0 / 0 |
| 14 Dec 2026 15:53 | 16 Dec 20:08 | 15 Dec 17:41 | 0 / 0 |

Both last reported complete backfill. The installed service was running. The two visible December 8 backup directories lacked the archive warning marker. The evidence establishes no recorded successful release in this project. It does not identify the earlier uninstall's branch or prove the fallback was used. A stale contact or a zero count cannot establish that a missing PC has no offline work.

## Rollout

The linked project is marked production by the CLI. Coordinate the admin site, migration and POS upgrade in a maintenance window. Suspend removals until all three are current. Older uninstallers still have the unsafe archive fallback. Upgrade in place keeping data. Do not use an old uninstaller to prepare for the upgrade.

From the repository root with a logged-in Supabase CLI, verify the target and pending migrations first. On the inspected project only 202612160001_pos_recovery.sql should be pending. A new project needs the complete migration chain including 202611300001.

```powershell
npx.cmd supabase migration list --linked
npx.cmd supabase db push --linked --dry-run
npx.cmd supabase db push --linked
npx.cmd supabase migration list --linked
```

Deploy apps/company-admin/dist to the existing Company Admin host. The Windows x64 development installer is release/recovery/DineDesk POS Setup 0.2.34.exe, built using the configured public project settings. It uses the existing version number and is unsigned. SHA-256 is 8AA8D36D65BC7BF5B8375C66EC733F829BB3D830BC0A88FAE401C313EE51E9C0. Sign and version the production distribution separately. The build includes the existing worktree changes.

## Operator procedure

Open Restaurants, select the restaurant, then Branches & Devices and View activation. Match the branch and device UUID. This identifies the assignment, not a Windows serial number. Review last received data, last contact and delivery status. Select Release POS or Replace primary PC, enter a reason and confirm.

* Available PC. Authorize for 30 minutes. Close orders and shifts, resolve pending or unknown payments, allow delivery to finish, then choose Uninstall and Remove local data on the assigned PC. Windows checks again, verifies a SHA-256 backup and requests release. A lost response leaves local data intact and the hub paused. Retry removal to recover the receipt. Keep local data skips release.
* Unavailable PC. First establish the old counter is out of use. Check for recoverable backups. Explicitly acknowledge the unsynced data risk and confirm immediate revocation. A disconnected computer may still operate locally. Its old secret cannot upload, read cloud records or bind again. Do not use this path simply because a contact is stale.
* After successful release, wait for Not activated and select Set up POS. Generate a fresh 15-minute code. Redeem on a clean installation or revoke the unused code. Verify the restaurant and branch before confirming. Historical sales remain in cloud reporting. Fresh setup does not restore a local sales database. Reconcile any offline work separately.

New activation events identify the authorizing code issuer. Historical events or codes created before migration may lack attribution. Release history records the approving administrator, device, time, operation and reason. Only assignment credentials are removed. The migration also serializes business uploads against release and continues existing snapshot versions for configuration, staff and standalone printing.

## Verification

| Check | Result |
|---|---|
| Root type check, Company Admin build, POS renderer, Electron, hub and NSIS package | Passed |
| Repository Vitest suite | 196 passed across 33 files. Updated activation and removal tests also passed individually. |
| Keep and reinstall, verified reset on same machine | Passed with isolated SQLite directories and Windows PowerShell fixtures. Packaged hub returned fresh after reset. |
| Different PC, different restaurant, duplicate activation, expired, revoked and reused codes | Passed with independent device secrets and disposable PostgreSQL fixtures |
| Missing/expired approval, missing confirmation or reason, unauthorized admin, stale device | Rejected |
| Revoked credential read, upload and reuse with new code | Rejected. Retrying the old receipt preserved the replacement. |
| Offline billing, open work, payment checks, interrupted release and retry | Passed with test doubles and local hub |
| Sales preservation and replacement reporting | Bill and payment JSON unchanged. Next configuration version accepted. |
| Browser | Built admin site in Chrome with intercepted fixture responses. Confirmed warning, release submission, Set up POS and history. |

No physical two-laptop trial, real Windows service uninstall, or hosted write test was run. The PostgreSQL harness loads the relevant migrations with fixture auth and branch tables. The full Supabase SQL suite still requires a disposable Supabase instance. The linked production project was used only for diagnostics.

```powershell
pnpm.cmd typecheck
pnpm.cmd test
pnpm.cmd --dir apps/company-admin build
npm.cmd install --prefix artifacts/recovery-tools --no-save --ignore-scripts @electric-sql/pglite playwright-core
node scripts/verify-pos-recovery.mjs
node scripts/verify-pos-recovery-browser.mjs
powershell.exe -NoProfile -ExecutionPolicy Bypass -File tests/uninstall-data.test.ps1
powershell.exe -NoProfile -ExecutionPolicy Bypass -File tests/uninstall-reset.test.ps1
powershell.exe -NoProfile -ExecutionPolicy Bypass -File tests/uninstall-reset.test.ps1 -Synced -HubDirectory "$PWD\release\recovery\win-unpacked\resources\hub"
```

[Available PC](pos-available.png) | [Unavailable PC](pos-recovery.png) | [Released branch](pos-released.png)

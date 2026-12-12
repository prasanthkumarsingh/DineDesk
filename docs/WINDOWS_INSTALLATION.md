# Windows restaurant installation

## Build and release

Build on Windows 10/11 x64 using Node.js **24.15.0**, pnpm **10.30.3**, and the Windows .NET Framework 4.x C# compiler at `%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe`. These are build-machine requirements. Restaurant machines use the bundled Node runtime and Electron and need no pnpm, terminal or Node installation. First packaging requires network access for Electron/NSIS build dependencies.

From the repository root:

```powershell
corepack enable
corepack prepare pnpm@10.30.3 --activate
pnpm.cmd install --frozen-lockfile
pnpm.cmd typecheck
pnpm.cmd test
pnpm.cmd package:win
```

If electron-builder fails extracting winCodeSign with ?Cannot create symbolic link?, use an elevated build shell or enable Windows Developer Mode for the build account. For an unsigned local acceptance-test installer, the supported fallback is `pnpm.cmd package:win --config.win.signAndEditExecutable=false`; this skips executable metadata/resource editing as well as its tooling.

Output: `release\DineDesk POS Setup 0.2.3.exe`. The installer uses packaged `dist` assets, `dist-electron`, and `resources\hub` with `node.exe`, bundled hub, maintenance tools, and `DineDeskHub.exe`. A C# ServiceBase host supervises Node in a Windows job configured to kill its child if the service host exits. Child failure terminates the host with failure; Windows SCM restarts it after 5, 15, then 60 seconds. The SCM failure counter resets after a day. Normal service stop ends the child; SQLite rolls back incomplete transactions on restart. The POS never launches or terminates the installed hub.

Sign the installer, POS and service executable with the restaurant software publisher's Authenticode certificate before wider distribution; no signing identity is configured in this repository. Increment package/app and hub health versions together for releases. Test on a disposable Windows VM before rollout.

## Install and first setup

1. Back up existing data. Stop `pnpm hub`, any existing developer hub, and the POS before installing. Do not run development commands against the installed restaurant database.
2. Log in as the restaurant's Windows operator and run the single installer. Accept administrator elevation. Installation is per machine. Choose a protected location such as Program Files. An interactive user must be logged in.
3. Setup creates `DineDeskHub` under `NT AUTHORITY\LocalService`, with delayed automatic startup and recovery, then waits up to 30 seconds for health. It creates the local `DineDeskOperators` group and adds the logged-in user. **Sign out and sign in again** to obtain the new group membership before launching POS. Administrators can add other trusted operators using Windows Computer Management → Local Users and Groups. Group members can read the local admin token and business files; grant membership only to trusted staff using this computer. They cannot modify service data or binaries through these ACLs.
4. Launch DineDesk POS from the Start menu. It waits for authenticated hub readiness, displays a retry button, and checks the hub every three seconds. Diagnostics shows address, version and errors. Closing/reopening the POS leaves the service running. Duplicate POS launches focus the existing window. Database ownership is an OS-held exclusive SQLite sidecar transaction, released even after process termination; a second hub fails before opening the business database. Do not remove ownership files while a hub runs or run tools against aliases/hard links to the same database.
5. Existing default standalone data in the logged-in user's `%LOCALAPPDATA%\DineDesk\hub\restaurant.db` is adopted only if no installed database exists. Setup takes a consistent snapshot, makes a backup, and retains the source. It copies the token and waiter TLS material. The source hub must be stopped. Custom `HUB_DB_PATH`/`HUB_DATA_DIR` sources require technician-assisted backup/restore below before first launch. Browser IndexedDB data uses the existing Data migration screen and business export/import procedure. Installation does not merge two restaurants or overwrite an installed database.
6. Check restaurant/menu data, users, PINs and an example transaction before service. Existing fresh-hub PINs are Manager `2468`, Meera/Arjun `1234`; change these during setup with the bundled maintenance tool (set `HUB_NEW_PIN`, then `hub-data.cjs staff-pin Manager`). Printing defaults to **Simulation**. Open Manager Settings ? Printer Settings, refresh service-visible Windows queues, save independent Kitchen/Billing Counter queues and select Physical Printing. Follow [physical acceptance](PRINTING_ACCEPTANCE.md). Older jobs marked printed were simulated and are not evidence of paper output.

## Storage and permissions

All installed hub data resides under `%ProgramData%\DineDesk\hub`, outside the installation directory:

| Path | Purpose |
| --- | --- |
| `restaurant.db`, `-wal`, `-shm` | Business data and SQLite journal |
| `restaurant.db.owner.sqlite` | Exclusive ownership lock; retained safely across crashes |
| `backups\pre-migration-*.db` | Consistent snapshot before existing database schema initialization on each startup |
| `logs\hub.log`, `hub.previous.log` | JSON hub logging plus startup errors, rotation at approximately 10 MiB |
| `admin-token` | Local POS API credential |
| `config.json` | Optional string values `HUB_PAIRING_PORT`, `HUB_PUBLIC_URL`, `HUB_OPENSSL` |
| `waiter-https` | Certificates, private key and saved HTTPS address |

SYSTEM/Administrators have full access; LocalService has modify access; DineDeskOperators has read/execute access. Program Files inherits its normal protected ACL. Desktop window preferences/cache use Electron's per-user application-data folder. Never store private keys or the token in a QR, public share or source control. Backups contain restaurant and credential data: protect them like the live database. Automatic backups are deliberately retained; arrange off-device encrypted backups and a reviewed retention policy to prevent disk exhaustion. Backup failure blocks migration/startup rather than modifying an unprotected database.

The installed admin API is fixed to HTTP `127.0.0.1:4310`; it is not exposed by a firewall rule. Development `HUB_*` path/token/listen overrides remain available in development only. Use `config.json` for installed pairing settings and restart the service after edits.

## Android certificates and firewall

The installer creates exactly one inbound application-specific rule for the bundled hub `node.exe`, TCP pairing port **4311** (or the configured pairing port), **Private** profile, **LocalSubnet** remote addresses. No Public profile or admin-port exception is added. Configure the restaurant's trusted LAN as Private in Windows; keep guest Wi-Fi isolated. Changing the configured pairing port requires rerunning setup to refresh the firewall rule. Do not forward either port from the Internet.

Reserve the POS computer's LAN IP with DHCP. Existing Connect waiter setup can generate a self-signed local identity using OpenSSL. **OpenSSL is not bundled**: a technician can provision certificates in advance (preferred) or configure `HUB_OPENSSL` with the absolute path to a technician-installed OpenSSL executable. Staff do not need this tool for ordinary POS use. If no identity/tool is available, pairing shows a setup error; POS remains usable.

For advance provisioning, stop the service and use your approved certificate tooling to create PEM `waiter-https\local-hub.crt` and unencrypted PEM `local-hub.key`, with matching key, valid dates and an **IP subjectAltName for the reserved IPv4 address**. Keep the key inside the restricted directory. Create `waiter-https\local-https.json` as `{"address":"192.168.1.50","port":4311}` using the actual address. The current implementation validates IP SANs, not DNS-only certificates. Restore inherited service-data ACLs for newly copied files, then restart the service. A CA-issued certificate is also supported if it meets these requirements.

The standalone Android app uses the existing enrollment flow and **pins the certificate supplied during pairing**; it does not disable TLS verification globally. Pair only from the trusted POS display while physically at the restaurant. For browser clients, distribute/install the public CA certificate through your organization's Android device management and ensure the client trusts that CA; Android app trust behaviour varies by app. Never distribute the private key. Replacing/renewing a certificate, changing the address, or expiry requires refreshing/re-pairing devices and their pin; retain existing device/restaurant records. Setup fails clearly if the saved IP no longer belongs to this machine. Verify both Android enrollment and an authenticated order on the actual restaurant network.

## Restart, upgrade, backup and restore

Staff can close/reopen POS freely. A Windows administrator can use Services → DineDesk Restaurant Hub → Restart. After a reboot the service starts without a signed-in user; POS waits during delayed startup. Diagnostics points to logs for unavailable service, permission, port and TLS errors.

Upgrades use the same installer and data directory. The old version's uninstaller stops/removes the old service before replacing binaries; setup recreates it and the scoped firewall rule. Database startup takes a SQLite `VACUUM INTO` backup before schema migration. Original and installed data are never deleted by setup. If setup fails, retain the data, inspect logs, correct the problem and rerun setup. Binary/schema rollback is a deliberate restore operation; do not point older software at a migrated database without checking compatibility.

For a technician's consistent online backup (administrator PowerShell, adjust installation path):

```powershell
$env:DINEDESK_INSTALLED='1'
& 'C:\Program Files\DineDesk POS\resources\hub\node.exe' 'C:\Program Files\DineDesk POS\resources\hub\hub-data.cjs' backup 'D:\RestaurantBackups\restaurant-2026-10-22.db'
```

The destination must not already exist. `VACUUM INTO` includes committed WAL data. Back up configuration, tokens and certificate directory too; stop the service while taking a full directory snapshot for a coherent set. Never copy just an actively written `.db` file. Keep multiple off-device backups and periodically test restore.

To adopt a custom standalone source, stop the source and installed service, preserve the entire source directory, and use bundled `adopt-hub.cjs <source-directory> <ProgramData-hub-directory>` before any installed database exists. It expects source `restaurant.db`; for other filenames first produce a consistent backup under that name in a staging directory. Never delete an installed restaurant to make import possible without first preserving it separately.

To restore, stop the service, archive the entire current data directory, restore the chosen consistent database plus matching config/token/certificates, remove archived WAL/SHM sidecars from the replacement path, restore the documented ACLs, then start the service and compare orders, invoices, payments, command replay and paired-device access. Keep the archived copy until acceptance. Use the current bundled maintenance tool with the service stopped for imports, PIN changes and manual migrations; ownership checks reject mutation tools while the hub is running.

## Uninstall

Windows Settings → Apps → DineDesk POS → Uninstall offers **Keep local data** (selected by default) and **Remove local data**. Keep preserves the counter assignment and restaurant data for reinstallation. Upgrades and silent uninstalls use Keep.

Remove requires Windows administrator authorization and displays the restaurant and branch before confirmation. The uninstaller checks open orders, open shifts and pending cloud delivery while the hub is stopped. It creates and verifies an administrator-only backup in `%ProgramData%\DineDesk\UninstallBackups` before releasing the cloud assignment and clearing local data. The next installation opens **Enter setup code**. Cloud sales and records are preserved. The project must have Supabase migration `202611300001_pos_counter_release.sql` for the release to succeed. If the cloud response is interrupted, retry Remove to confirm release. The local data remains available for backup while the counter is paused.

If orders or shifts remain open, delivery is pending, DNS fails, or release fails before it can commit, **Remove local data** offers a local reset after backup. **No** cancels removal. **Yes** clears the active database and saved logins for all users. Reinstalling asks for hotel activation. The backup is never imported automatically. Unsynced records stay in the backup only. Check RECOVERY-REQUIRED.txt and ask an administrator to reconcile the old counter and records before activation. An interrupted release that may have committed still requires a retry. Integrity and backup errors stop removal.

Run the Windows decision tests with `powershell.exe -NoProfile -ExecutionPolicy Bypass -File tests\uninstall-data.test.ps1`. On a disposable PC also verify cancellation, offline uninstall, backup hashes, same-PC reinstall, sync and online release.

## Verification and release acceptance

Automated checks cover application/domain behaviour, persistent record restart, duplicate hub rejection, pre-migration backup content/integrity and OS lock recovery after forced process termination. They do not substitute for an installed Windows service test.

On a disposable Windows 10/11 x64 VM, record evidence for all of these before restaurant deployment:

- Install from the one EXE as a standard operator with administrator elevation; sign out/in, verify ACLs and staff access, and verify service uses LocalService with automatic delayed start and recovery actions.
- Create recognizable menu/orders/invoices/payments; record counts/IDs. Reboot, do not log in initially, and verify service health remotely through the permitted waiter listener. Log in, open POS, verify records and startup waiting/retry behaviour.
- End the hub node process in Task Manager. Confirm SCM restarts service, health recovers, committed records survive, and interrupted commands can be retried without duplication. End the service wrapper too; its job must end Node and recovery must succeed without orphan processes.
- Close/reopen POS; verify PID/uptime of hub continues and paired Android still works. Launch POS twice; verify one window. Launch a second bundled hub against the same database; verify it refuses ownership without altering records.
- Stop service, launch POS, check unavailable diagnostics/retry; restart service and confirm automatic recovery. Check bad config, expired TLS, port collision and restricted user errors.
- Upgrade over an existing restaurant, inspect pre-migration backup integrity, compare recorded IDs/counts and paired-device access. Also test default legacy adoption and a source still running (adoption must fail).
- Verify Private LocalSubnet Android enrollment/order success and blocked Public-profile/admin-port access. Test certificate renewal and re-pairing on physical Android devices.
- Uninstall on a disposable Windows PC. Verify Keep preserves the counter after reinstall. Close orders and shifts and verify cloud delivery, then repeat with Remove. Verify the external backup, preserved cloud sales, and the **Enter setup code** screen after reinstall.

Actual reboot, elevated installation/SCM failure recovery, installed POS duplicate launch, upgrade/uninstall ACL/firewall behaviour and physical Android provisioning are not claimed verified merely because packaging and unit tests pass. Consult the task's verification report for tests performed in this environment.

Build/test evidence and remaining Windows acceptance checks: [Windows verification](WINDOWS_VERIFICATION.md).

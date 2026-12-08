> Historical 0.1.0 evidence below. For the current 0.2.0 installer and printing implementation, see [Printing verification](PRINTING_VERIFICATION.md) and [counter checklist](PRINTING_ACCEPTANCE.md).

﻿# Windows build verification — 22 October 2026

The repository now produces a combined Windows x64 NSIS installer. The artifact is unsigned and uses the documented `--config.win.signAndEditExecutable=false` fallback because this build account cannot create the symbolic links in electron-builder's winCodeSign archive. Production Vite assets, Electron main/preload, bundled Node 24.15.0 hub runtime, maintenance tools, and the C# Windows service host all built successfully.

Verified in this environment:

- `pnpm.cmd typecheck`: passed.
- `pnpm.cmd test`: **91 tests passed across 14 files**. Includes duplicate database ownership rejection, record persistence and backup integrity, ownership release after forced child termination, adoption refusal while source runs, and adoption without overwriting an installed restaurant.
- PowerShell parser: `installer/service.ps1` has no syntax errors. Service executable compiled successfully with the installed .NET compiler.
- `node scripts/verify-windows-desktop.mjs`: passed using isolated application data and production assets.
- `node scripts/verify-windows-desktop.mjs --packaged`: passed against `release/win-unpacked/DineDesk POS.exe`. Confirmed renderer isolation, production renderer load, login, layout at desktop/tablet sizes, staff session restoration, keyboard interaction, pending locks and retry after an intentionally injected command error. Screenshots/data are under ignored `artifacts/windows-desktop-check`. The logged “Hub temporarily unavailable” IPC error is deliberately injected by this test.
- `node scripts/verify-hub-runtime.mjs`: passed against the **bundled** `resources/hub/node.exe` and `hub.cjs` using isolated development-configurable data/port. Verified health, staff authentication, a committed opening-shift record, forced termination, restart, and preservation of that record. This exercises the actual bundled runtime without a system Node installation for the child hub. It does not exercise SCM or installed ACLs.
- `node scripts/verify-windows-lifecycle.mjs`: **safely refused before launching processes** because `127.0.0.1:4310` is already occupied. The existing hub was left untouched. This harness is available for a clean test machine after packaging; it uses isolated ProgramData/user-data directories and exercises actual packaged POS duplicate launch, close/reopen, continued independent hub operation, unavailable/reconnected indicator and manual hub restart. It does not install a service.

Still unverified and required before restaurant deployment:

- Elevated NSIS install, Windows service registration/account/ACL operation and firewall creation on a clean machine.
- Automatic startup after an actual Windows reboot, including before interactive login.
- SCM automatic recovery after hub or wrapper failure; the job-object supervision path.
- Normal packaged POS close/reopen and duplicate launches with a separately running hub (the lifecycle harness was blocked by the existing port).
- Installed upgrade and uninstall/reinstall preserving data; adoption under Windows installer elevation and service ACLs; actual restore from off-device backup.
- Private/Public firewall enforcement, physical Android certificate provisioning, renewal/re-pairing and authenticated Android orders.
- Authenticode signing/SmartScreen behaviour with a real publisher certificate.

No service was installed on this working computer, no firewall rules or user/group memberships were changed, no reboot was performed, and no existing restaurant process was terminated for these checks. Use the clean-VM acceptance checklist in [Windows installation](WINDOWS_INSTALLATION.md).

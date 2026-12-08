# Installer 0.2.2 — exact Win32_Service CIM types

Artifact: `C:\Users\prasa\OneDrive\Desktop\resturant-pos\release\DineDesk POS Setup 0.2.2.exe`

SHA-256: `dc785ceff5f9f57fa2e93baf278e875979ba832728fd699ef0f0cdb8f5871f7f`

Authenticode: **NotSigned**. Build command: `pnpm.cmd package:win --config.win.signAndEditExecutable=false`.

## Root cause and packaged source

`installer/service.ps1` is copied verbatim to `dist-hub/service.ps1` by `scripts/build-hub.ts`. electron-builder's extraResources places dist-hub into `resources/hub`, and the NSIS custom installation macro invokes that script. The 0.2.1 script passed `[uint32]16` for ServiceType and `[uint32]1` for ErrorControl to Win32_Service.Create. Windows CIM rejected the first mismatched argument.

Read-only `Get-CimClass -Namespace root/cimv2 -ClassName Win32_Service` on this Windows host reports **UInt8** for both parameters of Create. It also reports Boolean for DesktopInteract and String for all other supplied parameters. See Microsoft's [Create method documentation](https://learn.microsoft.com/en-us/windows/win32/cimwin32prov/create-method-in-class-win32-service).

## Fix

| Supplied Create argument | Exact CLR type passed | Live CIM type |
| --- | --- | --- |
| ServiceType = 16 (own process) | System.Byte / [byte] | UInt8 |
| ErrorControl = 1 (normal) | System.Byte / [byte] | UInt8 |
| DesktopInteract = false | System.Boolean / [bool] | Boolean |
| Name, DisplayName, PathName, StartMode, StartName, StartPassword | System.String / [string] | String |

Unused optional parameters, including dependency arrays, remain omitted. The script constructs one typed Create map, validates each supplied value against live method metadata, then passes that same map to Invoke-CimMethod. This validation occurs before service stop, directory creation, adoption or ACL changes, preventing another setup mutation before a CIM type failure.

Change uses only typed String PathName and StartMode arguments, validated against Change's live metadata. It omits StartName and StartPassword so an existing service's identity is not overwritten in the update path. New service creation retains the established `NT AUTHORITY\LocalService` identity. No database, backups, certificates or ProgramData contents are deleted by this fix. Existing retention/adoption behavior is unchanged.

The 0.2.1 native 64-bit PowerShell fix remains present. CheckOnly performs all prerequisite/type checks and returns before any setup/removal mutation.

## Evidence

- `pnpm.cmd typecheck`: passed.
- Full `pnpm.cmd test`: **122 tests / 18 files passed**.
- Strengthened installer-host tests: both passed after final assertions were added. Actual x86 Windows PowerShell relaunches x64, tests Install and Remove read-only paths, compares every supplied argument's CLR type with live CIM types, checks byte/bool fields explicitly, and checks Change does not supply account credentials. Invocation uses the same validated maps.
- `node scripts/verify-installer-powershell.mjs`: passed. A disposable x86 NSIS executable used the real PowerShell selection macro and ran only CheckOnly. This tests host architecture and live CIM metadata, not actual service creation.
- Packaging: passed, version 0.2.2.
- `node scripts/verify-printing-installer.mjs`: passed. Extracted the actual installer without running setup. Embedded service.ps1 hash matches the corrected source and bundled fingerprint manifest; embedded hub/Electron fingerprints match; app version is 0.2.2 and Printer Settings is present.
- Extracted script was also invoked through x86 PowerShell in CheckOnly mode against live Windows metadata. Result saved under `artifacts/printing-installer-inspection-0.2.2/cim-preflight.json`.
- The running development hub was not stopped. No test invoked Create/Change/Stop-Service against restaurant services or opened the restaurant database for mutation.

## Explicitly unverified

No provisioned disposable Windows VM was available; Hyper-V, VirtualBox, VMware and Windows Sandbox launch tools were not found in this session. The disposable NSIS test executable is not a disposable OS.

The following were **not tested**: elevated end-to-end installer execution, actual Win32_Service.Create return success, SCM service registration/identity/ACL/firewall application, service startup/recovery, POS readiness against the installed service, reboot, and physical printing. Read-only type checks do not prove these passed. Perform those checks on the target second PC or a disposable Windows installation before restaurant rollout.

## Retry without deleting data

1. Dismiss the failed setup and close it. Do not delete ProgramData\DineDesk, restaurant.db, backups, waiter-https, tokens or configuration; no cleanup/uninstall is required merely to retry.
2. On the target POS PC, run **DineDesk POS Setup 0.2.2.exe** with administrator elevation and choose the same installation directory. The existing installed database is retained rather than replaced by legacy adoption.
3. After success, sign out/in for DineDeskOperators membership, then verify DineDesk Restaurant Hub in Services and open POS from Start. Confirm Diagnostics shows 0.2.2 and compare existing restaurant records before testing printing.
4. If the development hub occupies port 4310 on the same machine, leave it running and perform acceptance on the second PC/disposable environment instead. Do not run two hubs against the same database or treat development-hub health as installed-service readiness.
5. Continue [the physical acceptance checklist](PRINTING_ACCEPTANCE.md). If setup fails again, retain the exact new error and ProgramData hub logs; do not reset/delete the restaurant to retry.

# Hub service fails during Windows installation

The reported 0.2.12 screenshot says `Start-Service DineDeskHub` failed after service configuration succeeded. It does **not** identify the underlying cause. A successful development-PC run cannot establish the cause on the other laptop. Do not delete `C:\ProgramData\DineDesk`, reinstall Windows, disable the firewall or reset the branch database to investigate this message.

## Collect from the laptop that failed

Copy `artifacts/startup-fix/collect-hub-startup.ps1` to that laptop (the script is also shipped in 0.2.13 under `resources\hub`). Open Windows PowerShell and run, adjusting the script path if needed:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\Downloads\collect-hub-startup.ps1"
```

It writes **DineDesk-startup-diagnostics.txt** on the Windows Desktop. Share that report. If the service/event queries say access denied, run the same read-only script from an Administrator PowerShell. The collector never starts/stops services, changes permissions, reads the restaurant database or reads config/token/key/PIN/log contents. It collects service state/account/error codes, the configured executable path, nearby DineDesk SCM events, a public health check and log existence/size.

If `C:\ProgramData\DineDesk\hub\logs\hub.log` exists, inspect its last error lines locally and share only those relevant lines after removing any credentials. For 0.2.13, also inspect `service-host.log`. Never share `admin-token`, `config.json` contents, private keys or a restaurant database. If neither log exists, the report's SCM event is especially important: Windows may have failed before Node started.

## Changes in diagnostic build 0.2.13

- Compile the Windows service host explicitly for x64, matching the bundled x64 Node runtime and native job structure.
- Record launcher architecture, launch failures with HRESULT, native job errors, unexpected runtime exit codes and early runtime stderr in a rotating `service-host.log`. Previously an early failure could disappear before `hub.log` existed.
- Preserve native Win32 errors instead of replacing them with a generic job supervision exception.
- Include the read-only collector, and point a failed installer start to launcher/runtime logs and SCM events.

These fix diagnostic gaps; **the other laptop's original startup cause is still unconfirmed until its report is received**. Do not claim that the screenshot's failure has been reproduced or resolved merely because another build succeeds.

Tests: `scripts/verify-service-launcher.mjs` compiles and runs the actual launcher with dummy Node programs, testing native job supervision, early stderr and fatal exit capture. Only its log-root expression is redirected to a disposable fixture. This does not register a service or test LocalService/SCM behavior. Installer orchestration regressions use explicit OS-command doubles. The build is produced but not installed here; the live DineDesk service is not stopped or modified.

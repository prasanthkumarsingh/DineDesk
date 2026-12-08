# Local installation readiness — DineDesk 0.2.3

## Direct answer

The packaged Windows desktop application **runs locally**. Its launch, login, Printer Settings, real renderer IPC order flow, duplicate-launch handling, close/reopen and hub-failure recovery passed. A complete elevated NSIS installation with actual SCM service creation **has not been verified** in this session. Do not interpret the automated installer-script tests as a real Windows installation pass.

The host reports Windows 11 Home Single Language x64. WindowsSandbox.exe and VM management tools were not found. Queries of optional Windows features require elevation; the API execution session is not a Windows administrator session. No provisioned disposable Windows OS was available. Running production setup against the existing ProgramData restaurant directory would violate the requirement to keep restaurant data isolated from tests, so it was not done.

## Artifact for the restaurant test

`C:\Users\prasa\OneDrive\Desktop\resturant-pos\release\DineDesk POS Setup 0.2.3.exe`

Version **0.2.3**, x64, **unsigned**. Size: 125,207,901 bytes.

SHA-256: `6b71d73343a51f14297c1341c5e25e6110e9ad1bdd70b066d1f10d05e657930f`

Use this version rather than older installers in release. The adjacent `.sha256` contains the checksum. `scripts/verify-printing-installer.mjs` extracted the actual installer and verified embedded service.ps1, hub and Electron hashes against the source/build fingerprint manifest. The renderer contains Printer Settings, and the embedded version is 0.2.3.

## Defects addressed

1. Native Windows PowerShell is selected for install/uninstall; the script also relaunches x64 if invoked by x86 PowerShell. This fixes unavailable LocalAccounts commands.
2. Win32_Service.Create receives exact live-CIM types: Byte for ServiceType/ErrorControl, Boolean for DesktopInteract and String for the other supplied arguments. The same argument maps are validated before mutation and then used for invocation. Updates omit service account/password, preserving existing identity.
3. Setup no longer treats an unrelated development hub's `/health` response as installed-service success. Readiness checks running service state, the responding hub process's parent service PID, expected packaged version and authenticated API access using the installed token.
4. With no installed service, an occupied port 4310 blocks setup before data changes, with an actionable instruction to leave the existing hub intact and use the second PC.
5. Interactive-operator availability, saved pairing port and build-manifest version are checked before the service is stopped. Invalid configuration does not first stop an otherwise working service.
6. Noisy successful ACL output is suppressed so setup errors remain readable.
7. The Electron dependency pin is restored to 40.2.1 to match pnpm-lock.yaml; app patch version changes must not alter dependency versions by global string replacement.

## Tests actually completed

| Check | Result | Limits |
| --- | --- | --- |
| TypeScript typecheck | Passed | Static validation |
| Full automated suite | 123 tests / 19 files passed | Includes isolated databases and Windows read-only CIM checks |
| Complete installer-script orchestration | 9 scenarios passed | Uses OS-command test doubles, not real service/ACL/firewall changes |
| Installer scenarios | Fresh setup, update, removal, Create failure, startup failure, wrong hub, bad config, absent operator, occupied port | Each retained fixture database, backup, private key and admin-token bytes |
| Packaged application launch | Passed | Test userData and ProgramData directories only |
| Printer Settings UI | Passed | Mode, separate counter/kitchen controls and two test buttons |
| Packaged renderer IPC order flow | Passed | Two teas KOT1, one dosa-only KOT2, two destination jobs per KOT, counter-only bill, repeated KOT/bill deduplication; Simulation only |
| Packaged lifecycle | Passed with exit 0 | Duplicate launch, close/reopen without stopping hub, isolated hub failure/restart, diagnostic recovery and committed shift preservation |
| Bundled Node/hub runtime | Passed | Random test port, authentication, forced test-process restart and committed data retention |
| Actual installer extraction/fingerprints | Passed | Confirmed current source is embedded; installer itself was not run |
| Elevated NSIS installation, actual SCM Create/Change, LocalService startup and readiness | **Unverified** | Needs disposable/target Windows PC with administrator elevation |
| Actual installed ACL/firewall behavior and reboot | **Unverified** | Needs target OS test |
| Physical thermal-printer output and LocalService printer permissions | **Unverified** | Needs on-site hardware |

The nine setup-script scenarios execute the real `installer/service.ps1` with all OS-changing commands intercepted in a child PowerShell process. Test files are under a temporary root. They are useful regression coverage for argument types, ordering, preservation and error paths; they do not demonstrate successful real SCM registration.

The local renderer IPC test used the real packaged executable and real bundled hub, with Simulation selected. The test created and paid for a temporary Table 1 order. It did not submit Windows printer jobs. The real development hub was not stopped and restaurant database/backups/certificates were not changed. The lifecycle harness refuses to run when port 4310 is occupied and only terminates test processes that it launched.

## Tomorrow's acceptance sequence

1. Copy the 0.2.3 installer and `.sha256` to the target second PC. Keep existing ProgramData\DineDesk data/backups/certificates. Do not uninstall or delete data just to retry failed setup.
2. Close the failed setup. Run 0.2.3 with administrator elevation and use the same installation folder. Keep your development hub on its existing PC; never point two hubs at the same database.
3. After successful setup, sign out/in and reboot. Open POS using Start with no developer terminal. Check Diagnostics reports 0.2.3 and Windows Services shows DineDesk Restaurant Hub running under LocalService (or the existing deliberately configured account on an update).
4. Compare existing menu/orders before making a test sale. Close/reopen POS and verify records persist.
5. Complete the [A–F physical printer checklist](PRINTING_ACCEPTANCE.md): Windows test pages, labelled POS slips, 2 teas, 1 dosa-only incremental KOT, final counter bill and counter failure/recovery without kitchen duplication.
6. If setup fails, retain the exact message and hub logs. Do not reset the restaurant database. Record the first failed step: the remaining unverified OS/hardware checks cannot honestly be labelled passed in advance.

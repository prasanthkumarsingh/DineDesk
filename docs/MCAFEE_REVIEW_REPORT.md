# McAfee review: DineDeskHub.exe — 22 November 2026

**Disposition: review pending. No safety verdict or detection fix is established.** No installer or extracted executable was run for this investigation. No binary was rebuilt/modified, uploaded or restored from quarantine; antivirus settings, services and restaurant data were not changed. SHA-256 comparisons establish identity, not safety.

## Incident and sample identity

- Product observed: McAfee LiveSafe. Detection: **`Real Protect-LS!73986e4058b5`**.
- Affected path: **`C:\Program Files\DineDesk POS\resources\hub\DineDeskHub.exe`**. Screenshot detections include 22 November 2026, 11:14 and 11:21 on the affected laptop. Supplied SCM Event 7000 reports antivirus/PUA blocking startup.
- **Exact laptop installer unconfirmed.** An earlier screenshot appears to show `DineDesk POS Setup 0.2.12`; no laptop installer hash was supplied, and the user could not locate the file. The quarantine path/name does not identify the version. We did not recover or hash the quarantined laptop file. Consequently no development sample is a verified byte match to that laptop.
- Separately inspected preserved local **0.2.12 candidate** and **0.2.13 comparison**; do not treat 0.2.13 as a fix. All 15 release-folder installers were hashed before and after inspection and remained unchanged. No release artifacts or sidecars were overwritten.

## Static results

| Sample | SHA-256 | Version metadata | Authenticode |
|---|---|---|---|
| `release/DineDesk POS Setup 0.2.12.exe` | `d2ea571a747cd589d0d25911fcb215fea303a29a378b9d70171e408aaec971df` | File/product 0.2.12; embedded app package 0.2.12 | **NotSigned** |
| Embedded 0.2.12 `DineDeskHub.exe` | `66edbe2b771535cb6b211c000d7f378ab519d5cadf0ef6c90a0892b1ccfa371f` | File/product/assembly **0.0.0.0**; managed AnyCPU, PE32, IL-only; neither requires nor prefers 32-bit | **NotSigned** |
| `release/DineDesk POS Setup 0.2.13.exe` | `047ff522064b37a4bf1ad3d9e637f758086e7b205a80562f8a6b4e843e00ac2e` | File/product 0.2.13; embedded app package 0.2.13 | **NotSigned** |
| Embedded 0.2.13 `DineDeskHub.exe` | `ce51cbc8a0bada8ac7d69bbe31bb1208ff24ac462a773c702035f4d49683ac30` | File/product/assembly **0.0.0.0**; managed AMD64, PE32+, IL-only | **NotSigned** |

Both embedded Node runtimes report 24.15.0 and have a **Valid** OpenJS Foundation Authenticode signature at inspection. This does not sign the wrapper or its JavaScript. Both launchers reference only `mscorlib`, `System`, `System.ServiceProcess`, assembly versions 4.0.0.0, as read in separate reflection-only contexts (no assembly methods/initializers executed). PE certificate tables on both launchers are empty.

Fresh 0.2.12 extraction matches the older saved 0.2.12 launcher extraction and its recorded installer checksum. Its `hub.cjs` matches the embedded build manifest. The old launcher **differs from current `dist-hub` and `release/win-unpacked`**, which now contain 0.2.13. A standalone original 0.2.12 build-output directory is not preserved. Older inspection results claim a build match at that time; they are historical evidence, not a fresh reproduction.

Fresh 0.2.13 launcher matches **both** current packaging/build outputs and the older saved extraction; its installer matches its checksum sidecar and prior inspection result. Every source/output hash entry in its four embedded build manifests matches the current corresponding file. The manifest does not directly record the launcher EXE hash; this investigation records it separately.

## Build provenance and limitations

The traced entry point is `installer/HubService.cs`, compiled in `scripts/build-hub.ts` by `%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe`, referencing `System.ServiceProcess.dll`. Current command: `/nologo /platform:x64 /target:winexe /reference:System.ServiceProcess.dll /out:<dist-hub/DineDeskHub.exe> <installer/HubService.cs>`. Current compiler metadata is **4.8.9221.0**, signature **Valid**, Microsoft Windows. Its exact historical build-time version/hash was not recorded, so it cannot be independently attested retrospectively.

The wrapper starts adjacent `node.exe "hub.cjs"` without a shell/window, sets `DINEDESK_INSTALLED=1`, supervises it with Windows job APIs, kills its child on service stop and exits on unexpected child termination. 0.2.13 adds launcher/error logging and explicitly targets x64. These operations explain the wrapper's intended behavior; they do not explain McAfee's proprietary verdict or prove a false positive. The exact old source/build script was not archived; 0.2.12's embedded source fingerprints differ from current `HubService.cs`, `service.ps1`, `package.json` and the generated hub/Electron bundles, consistently with the diagnostic/version changes. Exact old source reproduction remains unavailable.

`services/outlet-hub/src/main.ts` is separately bundled into `hub.cjs` by **esbuild 0.27.3**, Node24/CommonJS target. It includes hub/domain/SQLite/auth/printing/KDS/sync code and runtime JS dependencies (including Fastify, Zod, QR and Supabase libraries). The wrapper itself has no NuGet dependencies. Node **v24.15.0 Windows x64** is copied from the build runtime; `hub-data.cjs` and `adopt-hub.cjs` are separate helpers. Build dependencies are declared in `package.json`/`pnpm-lock.yaml`.

Packaging command: `pnpm.cmd run package:win:unsigned`, expanding to POS Vite build → Electron build → hub build → **electron-builder 26.7.0**, Electron **40.2.1**, NSIS Windows x64 with `-c.win.signAndEditExecutable=false`. `extraResources` copies `dist-hub` into `resources/hub`; `installer/installer.nsh` invokes `service.ps1`, registering the launcher under LocalService. Build log wording “signing with signtool” is **not** signature evidence: actual files are NotSigned. This investigation did not rebuild or execute them.

No unexpected extra files were found in the inspected hub resource directories: runtime, wrapper, JS helpers/bundle, service script, reconciliation script and four build manifests are expected. 0.2.13 additionally contains the expected read-only collector. Relevant gaps: launcher version metadata is 0.0.0.0; original old source/compiler provenance is incomplete; release-folder `START-HERE.txt` and `USE-LATEST-INSTALLER.txt` still refer to 0.2.7. Those stale instructions are not evidence of what was copied. Files outside hub resources were extracted but not subjected to a complete malware/source audit. No McAfee rescan or clean-machine acceptance occurred.

## Manual review submission — not uploaded

Prepared exact paths and hashes in **`artifacts/mcafee-review/SUBMISSION_MANIFEST.json`**. Submit the two original installers **as separate versioned cases**, with each one's freshly extracted `resources/hub/DineDeskHub.exe`; describe 0.2.12 as an unconfirmed incident candidate and 0.2.13 as an untested comparison. The manifest also identifies matching `hub.cjs`, `node.exe`, `service.ps1` and build metadata if McAfee requests components. Never substitute current dist-hub for the 0.2.12 sample.

Suggested request: “Please review the detection Real Protect-LS!73986e4058b5 on DineDeskHub.exe. Incident installer identity is unconfirmed. Attached samples are preserved development releases with the hashes listed here; we request classification review, not an assertion that they are safe. Please return verdict/sample IDs and any required signature updates.” Use the official [McAfee detection review channel](https://www.mcafee.com/en-us/consumer-support/dispute-detection-allowlisting.html), which requests installer and extracted components. **Do not upload** ProgramData, databases/backups, customer transactions, staff credentials, tokens, private keys, runtime configuration, local logs or an entire workspace. No submission is authorized/performed by this investigation.

## Evidence and remaining acceptance

Authoritative static run: `artifacts/mcafee-review/2026-11-22T07-07-05-327Z/inspection.json` (full hashes, file inventory, metadata, comparisons). Reproduce with `node scripts/inspect-mcafee-release.mjs`; it invokes trusted 7-Zip extraction and PowerShell metadata reads only, writes a new timestamped directory, and asserts original installer hashes remain unchanged. It does not invoke existing installer/runtime verification scripts, which would execute binaries. Earlier failed inspection attempts are retained separately and are not successful evidence.

**P35 in the cumulative pilot checklist remains Pending manual test**: after vendor review, test the exact reviewed hash on a clean Windows PC with updated McAfee enabled, retain installed-file hash evidence, verify service health and POS launch, reboot and verify again. No claim that 0.2.13 resolves this detection, or that any sample is safe, is made.

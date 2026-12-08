# DineDesk Kitchen Display

## What runs where

The kitchen page is served by the **local branch hub**, at **`https://<POS-LAN-IP>:4311/kitchen`** by default. Use the exact address generated in POS, not `localhost` on a tablet. No cloud-hosted page, CDN, Supabase login, public DNS, internet health check or service worker is required to open it. The hub must be running and reachable on the restaurant LAN. This change requires the **one-time POS/hub 0.2.12 upgrade**. Existing waiter **0.2.4** remains compatible; there is no new APK. Owner Portal 0.1.1 is unchanged.

The display is an authorized kitchen device, not a shared staff/manager account. It can read a deliberately small kitchen snapshot and perform Preparing, Ready and cancellation acknowledgment transitions. It cannot use its credential to read the POS state, waiter API, financial data, admin settings or staff controls. A person with the applied **Hardware: printer queues and device pairing** permission (or a verified owner session) authorizes and disables displays. Possessing the POS activation code alone does not authorize one.

## Windows and real tablet setup

1. On a **pilot/test PC**, back up the existing branch using the existing backup guide. Upgrade with the versioned **DineDesk POS Setup 0.2.12.exe**. Preserve the existing branch database, activated identity and staff policy. This development task builds but does not install or deploy the installer. Installing an upgrade restarts the service, so schedule the real pilot upgrade separately.
2. Connect the PC and tablet to the same private restaurant network. Disable Wi-Fi client isolation; reserve the PC's LAN IP in the router. The installed hub listens on loopback TCP 4310 for POS/admin and on its configured LAN HTTPS address/port (normally 4311) for paired devices. Keep the Windows firewall enabled. The existing installer rule permits the bundled hub executable on Private networks from LocalSubnet. Do not expose either port to the internet.
3. Sign into the **Windows POS** with a personal account allowed Hardware, or redeem verified-owner authorization using the existing owner flow. Open **Connect waiter**, then **Connect kitchen display** at the top. Click **Create two-minute kitchen setup link**. First setup uses the existing local HTTPS certificate mechanism; Git for Windows/OpenSSL is needed if a certificate has not already been created. No restaurant JSON or SQL editing is required.
4. Click **Download local hub certificate**. It is the public certificate only. Verify the source with the branch operator; transfer that certificate to the tablet through a trusted local method. Never transfer `admin-token`, a private key, Supabase password or service key. For an installed PC the matching certificate is also at `C:\ProgramData\DineDesk\hub\waiter-https\local-hub.crt`; the private `.key` beside it must stay on the PC.
5. **Android Chrome tablet:** Settings → Security / Security & privacy → More security settings → Encryption & credentials → Install a certificate → CA certificate (labels vary by Android version). Install the operator-provided `.crt`; a screen lock may be required. **Windows tablet/browser:** import that certificate into the current user's Trusted Root Certification Authorities store through Certificate Import Wizard. **iPad/Safari:** install the certificate profile and explicitly enable full trust in Settings → General → About → Certificate Trust Settings. MDM may restrict these steps; record the actual device result in P29. Do not bypass a certificate mismatch or disable browser TLS validation. Browser trust differs from the waiter's existing certificate pinning: scanning its waiter QR alone does not install browser trust.
6. Generate a fresh link if the first expired. Open the exact generated **`https://<actual-POS-LAN-IP>:<port>/kitchen#<one-use-token>`** on the tablet. Enter a display name and tap **Authorize display**. The token lasts two minutes, works once and is removed from the address bar immediately. Redemption rechecks the authorizing operator's current permission. Confirm the restaurant, branch name/immutable branch ID and local hub address on screen.
7. Bookmark **`https://<actual-POS-LAN-IP>:<port>/kitchen`** without the fragment. Reopen this bookmark after browser/device restart. The browser retains a kitchen-only credential in its local storage, and the hub retains its hash and branch scope in SQLite. Do not use private/incognito mode, automatic site-data clearing or a shared untrusted browser profile. The page itself is fetched from the LAN hub, so it can start without internet. If the hub itself is unreachable on a cold start, the browser cannot load a new page; an already-open board retains its visible stale tickets.
8. To remove access, refresh the authorized-display list in POS and click **Disable display**. Existing pages are rejected on their next poll/write. **Forget this display** clears only this browser's credential; it does not revoke the server record. Re-authorize after clearing browser data or replacing a device. Changing IP/expired certificates requires the existing Connect waiter HTTPS repair flow, renewed browser trust if the certificate changes, and updating the bookmark. Do not reuse another branch's certificate/credentials.

## Cook's workflow

- **New → Preparing → Ready.** Tap the large action button once; it disables while saving. “Saved by branch hub” appears only after an acknowledged committed response. Ready/served tickets appear in the recent Ready column (latest 100); pending work is not truncated. Main work is sorted oldest first.
- Each card uses the original committed KOT ID/number, order/table, channel, original timestamp, station, quantities, modifiers and kitchen notes. A later incremental KOT shows only its new changes. Opening, polling, refreshing and state transitions never generate KOTs or print jobs.
- Approved, executed cancellation KOTs are highlighted and require **Acknowledge cancellation**, including when matching food is already Preparing/Ready. The original ticket and quantity remain visible. Matching historical originals and their current preparation statuses are listed; old records identify candidates by order/item/modifier, so identical legacy lines may have several matching originals. Review the order reference rather than guessing which plate. Unapproved approval requests are not kitchen tickets and do not reduce quantities.
- A mixed preparation correction can contain both CANCEL and replacement ADD lines. Acknowledge the cancellation first, then prepare the ADD quantities through Preparing/Ready. Acknowledgment alone does not mark replacement food ready, issue a refund or alter the order.
- Each ticket transition checks its current version in a SQLite transaction. Two displays racing on an old version get a refresh conflict. Identical retries with the same request ID return their original result; a reused ID with changed content/device is rejected. The page does not blindly retry an uncertain write: it refreshes authoritative status. A lost response is not presented as saved.
- Polling runs every two seconds, and on resume/reconnect. When polling fails, visible tickets become stale, action buttons disable and the page says **Disconnected from branch hub**. On reconnect, the full committed snapshot catches missed KOTs/cancellations. An internet outage alone does not affect the LAN page. No display failure blocks POS billing, printing or waiter submission.

## Persistence, migration and reporting

No Supabase migration is needed. Startup adds `kitchen_devices` and `kitchen_receipts` through forward-only, idempotent SQLite DDL; it does not change existing IDs or rewrite issued invoices. Preparation is stored in the existing `State.preparation`, with optional version/time/device/acknowledgment fields. Existing business delivery already includes that preparation in order bundles; its existing dirty marker is committed with state. Kitchen events/audit are evidence, not revenue. Device token hashes/receipts remain local and are not cloud reporting records. No second order/KOT database is introduced.

Rollout: back up → install POS/hub 0.2.12 in the agreed pilot window → verify retained activation/policy/orders → authorize a kitchen display → run P29–P33 alongside the existing pilot order. Do not push hosted migrations for KDS. The older POS/hub 0.2.11 lacks the KDS page, endpoints and setup UI and therefore needs this upgrade. No waiter reinstall is needed.

## Verification boundaries and artifacts

`tests/kitchen.test.ts` exercises actual SQLite/hub routes: incremental tickets, double requests, independent displays, approval then execution, cancellations before/after Ready, mixed correction tickets, persisted restart, wrong-branch/disabled credentials and financial/print invariants. `tests/local-https.test.ts` exercises the actual generated certificate, LAN TLS server, MIME type, one-use KDS enrollment and retained credential after restart. It does not claim a physical tablet browser trusts that certificate.

`scripts/verify-kitchen-browser.ts` drives the actual bundled page in headless Chromium against a disposable SQLite hub: two increments, double taps, display-link loss while another KOT arrives, stale controls, recovery, Ready cancellation acknowledgment and hub restart/browser reload. Browser credentials are fixtures; separate integration tests prove enrollment. No cloud is configured; CDP request blocking simulates display LAN loss. Real router WAN isolation, Android/iPad trust, service upgrades and paper remain **Pending manual test** in the single [pilot checklist](PILOT_ACCEPTANCE_CHECKLIST.md).

Commands (repository root, disposable data only):

```powershell
pnpm.cmd typecheck
pnpm.cmd exec vitest run --maxWorkers=2
pnpm.cmd exec tsx scripts/verify-kitchen-browser.ts
pnpm.cmd run package:win:unsigned
```

Evidence and exact artifact fingerprints are recorded under `artifacts/kitchen/`. The installer is unsigned; do not treat its successful build as proof of installation, certificate trust or physical paper. No live hub is stopped by these verification scripts.

Produced artifacts:

| Artifact | Version / purpose |
|---|---|
| `release/DineDesk POS Setup 0.2.12.exe` | Windows x64 unsigned installer; includes POS setup UI and LAN KDS hub |
| `release/DineDesk POS Setup 0.2.12.exe.blockmap` | Installer update metadata |
| `release/DineDesk POS Setup 0.2.12.exe.sha256` | Installer SHA-256 checksum |
| `dist-hub/hub.cjs`, `dist-hub/node.exe`, `dist-hub/DineDeskHub.exe` | Bundled operational hub, Node runtime and Windows service host; KDS HTML/JS is embedded in hub.cjs |
| `dist-hub/kitchen-build.json` | Source/bundle fingerprints checked against the extracted installer |
| `artifacts/kitchen/release.json`, `browser-result.json`, `vitest.json`, `final-focused.json`, `package-result.json` | Executed packaged-runtime, browser, regression, TLS and build evidence |

Installer SHA-256: `d2ea571a747cd589d0d25911fcb215fea303a29a378b9d70171e408aaec971df`.

The installer was extracted, its embedded hub/Electron/renderer/service host were compared with the build, and its bundled Node/hub ran against a copied fictional database. The restricted page/API, duplicate status retry and persisted status after process restart passed, with **six jobs unchanged** and invoices unchanged. This is a packaged-hub runtime test, not an installed Windows service test. The actual screen browser test uses the source hub and separately records that boundary. The full suite passed **176 tests across 28 files**, and final focused kitchen/TLS checks passed **6 tests**. TypeScript checks and the versioned build passed. There is no new APK, cloud deployment or hosted migration.

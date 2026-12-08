# DineDesk local restaurant hub

Live branch configuration (POS/hub 0.2.10, Waiter 0.2.3 build 5): [What the owner can change without updating the apps](docs/WHAT_OWNER_CAN_CHANGE.md) and [audit, migration and verification evidence](docs/DYNAMIC_CONFIGURATION_AUDIT.md).

Owner-controlled branch staff and approvals: [Windows setup and migration preview](docs/OWNER_STAFF_WINDOWS.md), [permission matrix](docs/STAFF_PERMISSION_MATRIX.md), and [verification and remaining integration checks](docs/STAFF_POLICY_VERIFICATION.md).

The existing React/Electron POS and Expo Android waiter use one independently running Fastify/TypeScript hub with local SQLite persistence. Internet and Supabase credentials are not required for restaurant ordering. Keep the hub running when a POS screen closes. Fresh standalone databases contain floor tables but no menu, orders, invoices, payments or shifts; add your menu in POS or import your original data.

For installed Windows branch setup, see [Activate the first PC at a restaurant branch](docs/BRANCH_POS_ACTIVATION.md).

## Easy waiter pairing

The waiter app now has a faster ordering flow: **table → + items → View order & send**. Install `artifacts/DineDesk-Waiter-0.2.0.apk` as an update. See the [quick-order guide and verification](docs/WAITER_QUICK_ORDER.md).

Pairing prepares local HTTPS from the POS screen; no address or certificate installation is needed on the phone. Use the **standalone APK**, `artifacts/DineDesk-Waiter.apk`, which opens the waiter screens directly and includes its JavaScript. It does not require Expo, Metro, a developer account or internet. The old `app-debug.apk` is for developers and opens Expo's launcher: its QR scanner cannot read restaurant pairing QR codes.

Build the standalone APK from the repository root on this Windows OneDrive checkout:

```powershell
pnpm.cmd --filter @dinedesk/waiter-app apk
```

Copy `artifacts/DineDesk-Waiter.apk` to the phone, open it, allow installation from that file-sharing app if Android asks, and choose **Update**. Keep the existing installation/data. This internal release build currently uses the existing development signing key so it can update installed development APKs. Use a private release signing key before wider distribution; keep the same signing identity for subsequent updates.

1. On the POS, sign in as **Manager**, open **Connect waiter**, and tap **Set up & show QR** on first use, or **Show pairing QR** afterward.
2. On the phone, use the same restaurant Wi-Fi. Open the waiter app and tap **Scan POS QR**. If already in demo mode, open **Profile & more → Connect to POS / scan QR**.
3. Scan the POS screen and sign in with the staff PIN. Address and device token are filled automatically; the live restaurant menu loads after login.

The QR expires in two minutes, pairs one phone, and is replaced when you create another. Pairing does not erase existing unsent drafts. No admin token is shared with the phone. Staff login remains required after pairing.

First-time setup uses OpenSSL (included with Git for Windows; override executable with `HUB_OPENSSL`) to generate a per-restaurant EC certificate/key. The waiter-only HTTPS gateway listens on the computer's LAN IP at port **4311** (`HUB_PAIRING_PORT` override). The existing POS/admin hub stays on loopback port 4310. The QR carries the address, one-use token and **public certificate**. Android verifies the exact scanned certificate, validity dates and hostname in a request-specific TLS context. It never disables certificate verification or changes Android's system trust store. Scan only the QR on your own POS; this physical scan establishes trust. The certificate and paired-device credentials are retained in Android SecureStore. Local updates use six-second authoritative polling; existing publicly trusted HTTPS connections retain WebSocket updates.

The identity is stored beside the database under `waiter-https/` and restored automatically when the hub restarts. Back up this private directory securely with the database; never share `local-hub.key`. Certificate replacement/expiry or a changed POS LAN address requires generating and scanning a fresh QR. Reserve the POS IP in the router for reliable connections. Real-phone camera scanning and your restaurant's Wi-Fi/firewall still need on-site verification.

Allow port 4311 on **Private** networks only, from an elevated PowerShell (never disable the firewall):

```powershell
New-NetFirewallRule -DisplayName 'DineDesk waiter HTTPS' -Direction Inbound -Action Allow -Protocol TCP -LocalPort 4311 -Profile Private -RemoteAddress LocalSubnet
```

Existing deployments with a trusted HTTPS proxy may still set `HUB_PUBLIC_URL`; that route takes priority and uses Android's normal system trust. The manual proxy/certificate instructions below apply to that alternative.

The older `pnpm pair:waiter` command remains an administrator fallback; regular staff use the POS screen.

## Install and start

Requirements: Node **24.x** (built-in `node:sqlite`), pnpm **10.30.3**, Windows 10/11. Run from the repository root:

```powershell
pnpm.cmd install --frozen-lockfile
pnpm.cmd hub:data migrate
pnpm.cmd hub
```

In a second terminal:

```powershell
pnpm.cmd dev
```

Open `http://127.0.0.1:5173`. Both POS and waiter now use the standalone hub. Do not run a second hub on the same database. The browser proxy reads the hub's administrator credential on the server; it never includes it in a browser bundle. A static browser deployment needs an equivalent same-origin `/__hub` proxy; it fails clearly without one and does not accept payments into IndexedDB.

For Electron:

```powershell
pnpm.cmd build
pnpm.cmd build:electron
pnpm.cmd desktop
```

Start `pnpm.cmd hub` first. Electron connects to this hub rather than spawning a separate database. Only the isolated `--smoke-test` harness starts an embedded fixture hub. Future packaging should install a per-user Windows startup task/service supervisor, wait for `/health`, restart the hub after crashes, preserve its data directory and stop it gracefully on Windows shutdown. Closing a renderer must not terminate the restaurant service. That supervisor/installer integration is not implemented.

Defaults: hub admin HTTP `127.0.0.1:4310`; POS `127.0.0.1:5173`. `GET /health` is public and minimal. Set `HUB_PORT`, `HUB_DB_PATH`, `HUB_DATA_DIR`, and `HUB_ADMIN_URL` consistently in terminals if overriding them. For example:

```powershell
$env:HUB_DATA_DIR='D:\DineDeskData'
$env:HUB_DB_PATH='D:\DineDeskData\restaurant.db'
$env:HUB_PORT='4310'
```

Default database: `%LOCALAPPDATA%\DineDesk\hub\restaurant.db` (fallback `~/.local/share/DineDesk/hub`). Startup prints its actual path, listener, LAN addresses and admin-token file path, never the token. `admin-token` in that directory is generated once; restrict the directory ACL to the hub Windows account and administrators. An explicitly set `HUB_TOKEN` overrides that file. Structured JSON logs go to stdout/stderr, with credentials redacted. To retain them: `pnpm.cmd hub *> D:\DineDeskData\hub.log`. Arrange rotation if retaining logs indefinitely.

## Staff and first menu

Fresh installed branches create no known staff/PIN defaults. The verified owner prepares personal accounts and branch policy through [the live configuration guide](docs/WHAT_OWNER_CAN_CHANGE.md). The bootstrap instructions below are for legacy standalone/development fixtures, not new restaurant onboarding.

Bootstrap accounts are Manager / **2468**, Meera / **1234**, Arjun / **1234**. Their PINs are persisted as salted scrypt hashes. These known defaults are development credentials. Before restaurant deployment, set all PINs, then restart the hub to revoke existing sessions:

```powershell
$env:HUB_NEW_PIN='your-4-to-12-digit-pin'
pnpm.cmd hub:data staff-pin Manager
# Repeat for Meera and Arjun with different PINs.
Remove-Item Env:HUB_NEW_PIN
```

Alternatively, set `HUB_STAFF_PINS` to a JSON object containing Manager, Meera and Arjun before the first hub start. It is only used when no credentials exist. Staff login has attempt limiting. Waiter staff sessions expire after 12 hours and are bound to the paired device; hub restart requires login again. These bootstrap identities are for legacy development use. Owner Portal now creates personal staff accounts and applies branch permissions after explicit adoption; follow the owner staff guide linked above.

Sign in as Manager. In **Menu**, add/edit an item and its kitchen station; in **Menu Availability**, control Dine-in availability. Open a shift with the actual opening cash amount before opening a new table. Menu prices are integer paise in SQLite; request prices are never trusted for waiter acceptance.

## Preserve and import existing data

See [inspection and storage inventory](docs/LOCAL_HUB_INSPECTION.md). Do not delete your original databases, IndexedDB or localStorage.

In the original browser origin/profile or Electron installation, **Settings → Business data backup & migration → Export original browser / Electron data** downloads the original IndexedDB snapshot and localStorage keys through the renderer. This control also appears on the hub-unavailable screen. Node does not read renderer localStorage. If running an older packaged binary, use its DevTools Application export or run this updated renderer under the original Electron profile; export before switching profiles/origins. Unrecognized localStorage records are preserved for manual review and never guessed into payment records.

For an existing SQLite database, export without deleting it:

```powershell
pnpm.cmd hub:data export original-business.json --db C:\path\to\dinedesk-dev.db
# Electron's older DB is usually under %APPDATA%\DineDesk POS\dinedesk.db
```

Stop the old application first and retain a consistent backup. The exporter opens the source database read-only and does not migrate or change it. Use a fresh target hub DB for import. Do not initialize it with demo fixtures. Import through Settings as Manager (validate first, then import), or:

```powershell
pnpm.cmd hub:data import original-business.json
# Inspect the dry-run counts; no business records were written.
pnpm.cmd hub:data import original-business.json --commit
```

The CLI also accepts the renderer's original-storage export. Import validates money, duplicate IDs, guest assignments, order/menu/table/ticket/invoice/payment/outbox relationships and totals. Errors identify invalid paths or relationships; the whole import rolls back. IDs and existing payment evidence are retained. No payments, invoices or financial evidence are invented. Importing into populated business data is refused; there is no automatic financial merge. An import identity plus canonical content digest makes exact repeat imports safe and rejects changed content under the same identity. Import before pairing devices. Compare counts and invoice/payment evidence after importing, export the accepted state, and keep the original until independently verified. No source data is automatically erased.

## Connect a real Android phone securely

Connect PC and phone to the same private restaurant LAN. In PowerShell run `Get-NetIPConfiguration` or `ipconfig` and find the active Wi-Fi/Ethernet IPv4 address. Reserve that address in DHCP and disable Wi-Fi client isolation for staff devices. **Never enter localhost in the phone**; it means the phone itself.

Restaurant data always uses authenticated HTTPS/WSS on the phone. Two supported TLS layouts:

1. Recommended: keep hub on loopback HTTP and run a trusted TLS reverse proxy on the POS PC, forwarding **all paths and WebSocket upgrades** to `127.0.0.1:4310`. Use a LAN-resolvable DNS name such as `pos.your-restaurant-domain.example`. Obtain a publicly trusted certificate using DNS validation, or provision an enterprise CA as a trusted system CA through managed Android deployment. The certificate SAN must match the name/IP used by the phone. LAN DNS and the complete certificate chain must remain available without internet. A certificate installed only into Android's user store is not automatically trusted by this app.
2. Direct hub HTTPS: provision a certificate/key with the same trust requirements, then set:

```powershell
$env:HUB_HOST='0.0.0.0'
$env:HUB_TLS_CERT='D:\DineDeskTLS\fullchain.pem'
$env:HUB_TLS_KEY='D:\DineDeskTLS\private-key.pem'
$env:HUB_ADMIN_URL='https://pos.your-restaurant-domain.example:4310'
# For a private CA, Node admin clients also need its CA PEM:
$env:NODE_EXTRA_CA_CERTS='D:\DineDeskTLS\root-ca.pem'
pnpm.cmd hub
```

Copy the same `HUB_ADMIN_URL` / CA settings into the POS terminal. LAN binding without TLS is rejected. Never set `NODE_TLS_REJECT_UNAUTHORIZED=0` or disable Android verification. No trust-all Android network configuration is included. Certificate issuance, enterprise CA provisioning and renewal are operator tasks and have not been performed on your hardware.

For a proxy, expose only its TLS port, for example **443**; for direct HTTPS expose **4310**. From an elevated PowerShell, allow that port on **Private** networks only (adjust the port):

```powershell
New-NetFirewallRule -DisplayName 'DineDesk restaurant HTTPS' -Direction Inbound -Action Allow -Protocol TCP -LocalPort 443 -Profile Private -RemoteAddress LocalSubnet
```

Do not disable the firewall or open the admin HTTP port to public networks. Keep POS web development on loopback. For Android Metro development, separately permit TCP 8081 on Private/LocalSubnet, or use USB `adb reverse tcp:8081 tcp:8081`.

Pairing from the root:

```powershell
$env:HUB_PUBLIC_URL='https://pos.your-restaurant-domain.example'
$env:HUB_TOKEN=Get-Content "$env:LOCALAPPDATA\DineDesk\hub\admin-token" -Raw
pnpm.cmd pair:waiter
```

If using a custom data directory/token, read its actual token file or set the running hub's explicit token. The helper writes `artifacts/waiter-pairing.svg` and prints manual setup details. Scan within **120 seconds**; enrollment tokens are single use. In the waiter setup screen, enter the HTTPS address, **Test HTTPS connection**, then pair using the token and log in as staff. The current restaurant/outlet appears in the connection strip after login. Device secrets remain in Android SecureStore; only hashes and outlet binding are stored on the hub. Never put the admin token into the phone.

Build/install the existing Android development client with Android Studio SDK and JDK 17:

```powershell
pnpm.cmd --filter @dinedesk/waiter-app exec expo prebuild --platform android
pnpm.cmd --filter @dinedesk/waiter-app android
pnpm.cmd waiter
```

See [Android build details](docs/WAITER_APP.md). Windows OneDrive checkouts now build through a managed local copy; the [native debug APK build is verified](docs/ANDROID_BUILD_FIX.md). The Metro QR launches development JS; the hub QR pairs the restaurant device. A production APK must bundle JS so runtime ordering does not require Metro or the internet.

## Ordering, recovery and printing

The waiter joins a specific table session, adds guests and submits new lines with a stable command UUID and expected revision. One `BEGIN IMMEDIATE` transaction validates identity, original session, current Dine-in availability, variants/modifiers and trusted prices; persists order changes, station KOTs, separate kitchen/counter jobs, command result, audit/events and durable outbox; then commits before acknowledgment. Changed payloads under an accepted command ID are rejected. Later tickets contain only additions or explicit preparation changes. Guest bill splits do not create food tickets.

POS refreshes authoritative state every 2.5 seconds and displays waiter orders, KOTs and separate destination states. Waiter uses authenticated WebSocket cursor notifications plus snapshot refresh and pending-result lookup on reconnect. Revision conflicts require review. Phone SQLite retains scoped drafts and queued commands, pinned to original order/session IDs; unreachable drafts show **Not sent to kitchen** and never get a successful KOT. A closed visit cannot be retargeted to a new visit at the same table. Internet reachability is informational and does not block LAN ordering.

**Windows queue printing is implemented in 0.2.0; physical paper output is not yet verified.** Manager Settings ? Printer Settings lists queues visible to the hub identity, saves separate Kitchen/Billing Counter queues and Simulation/Physical Printing mode, and sends labelled test slips. Each incremental KOT creates one combined ticket with independent kitchen/counter jobs; customer bills create only counter jobs. The Windows hub worker submits text through the saved queue's driver without a dialog or default-printer fallback. Known pre-submission failures retry only that destination; interrupted/ambiguous submission becomes outcome unknown and requires an audited manual reprint. Windows acceptance is labelled submitted, never paper confirmed. Older printed entries were simulated. See [counter acceptance checklist](docs/PRINTING_ACCEPTANCE.md) and [0.2.0 build evidence](docs/PRINTING_VERIFICATION.md).

## Backup and restore

Create a transactionally consistent SQLite backup, including WAL-visible accepted records:

```powershell
pnpm.cmd hub:data backup D:\DineDeskBackups\restaurant-2026-10-18.db
```

The destination must not already exist. Protect backups as restaurant data. A backup contains device hashes and staff hashes; back up the admin token separately with restricted ACLs. Do not copy only the live `.db` while ignoring its WAL. For restore, stop hub and clients, retain a backup of current DB and sidecars, move current DB/WAL/SHM aside, copy the backup to `HUB_DB_PATH`, restart hub, verify counts, log in again and reconcile pending command results. Never restore over a running database. POS business JSON exports preserve domain records but do not replace a full DB backup containing device/command/print metadata.

## Verification and boundaries

```powershell
pnpm.cmd typecheck
pnpm.cmd typecheck:waiter
pnpm.cmd test
pnpm.cmd build
pnpm.cmd build:electron
pnpm.cmd --filter @dinedesk/waiter-app export:android
```

[Current verification](docs/LOCAL_HUB_VERIFICATION.md) distinguishes automated checks from real-device/hardware checks. Database migrations retain the compatible `outlet_state` aggregate plus relational, foreign-key-checked projections committed together. One hub DB owns one tenant/outlet; devices cannot choose another outlet via request payload. Multiple restaurants/outlets need independent hub databases and credentials in this milestone. Merging multiple outlet aggregates into one hub is not implemented.

Activated hubs now implement sanitized, versioned branch business reporting delivery, transactional cloud deduplication, resumable backfill and read-only reconciliation. See [offline sync coverage](docs/OFFLINE_SYNC_COVERAGE.md) for each production table/workflow and limitations, [Windows walkthrough and migration preview](docs/OFFLINE_SYNC_WINDOWS.md) for rollout, and [the cumulative pilot acceptance checklist](docs/PILOT_ACCEPTANCE_CHECKLIST.md) for deferred physical/native/hosted checks. No privileged Supabase credentials belong in POS or waiter bundles.

Implemented: shared hub/storage, menu editing and availability, table sessions/guests, atomic incremental KOTs, duplicate protection, paired HTTPS client, scoped offline drafts/recovery, relational projections, migration/backup tooling, Windows queue printing with independent destination recovery, logs/health/shutdown and tests.

Remaining pilot integration: real-phone LAN/certificate and runtime acceptance, physical printer/site acceptance, installed Windows service acceptance, real hosted Auth/PostgREST integration, representative performance/load validation and cross-Windows-identity recovery. Owner staff/configuration screens and automatic cloud reporting are implemented; automated evidence does not replace the deferred pilot checklist.

## Installed Windows restaurant deployment

See [Windows installation and operations](docs/WINDOWS_INSTALLATION.md) for the combined POS/hub installer, service recovery, persistent data, Android certificates, backup, upgrade and uninstall procedures. Build with `pnpm package:win`; `pnpm hub` and `pnpm dev` remain development commands.

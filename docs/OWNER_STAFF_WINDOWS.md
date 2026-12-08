# Set up an owner, manager, cashier and waiter for one branch

This feature uses the existing verified restaurant owner membership, branch activation, local staff PINs, SQLite transactions and print queue. Company Admin accounts and POS setup codes do not confer restaurant refund authority. Use a disposable Windows PC or VM and a separate Supabase test database for initial acceptance. Nothing in this change has been applied to hosted Supabase or a running restaurant hub.

## Versions and build commands

Use POS and hub **0.2.9**, Waiter **0.2.2**, Android versionCode **4**, and the updated Company Admin web application. Earlier waiter builds cannot request and execute the new food corrections and do not display personal staff identities consistently.

From the repository root, on Windows x64 with Node 24.15.0 and the repository's pnpm version:

```powershell
pnpm.cmd typecheck
pnpm.cmd typecheck:waiter
pnpm.cmd --filter @dinedesk/company-admin typecheck
pnpm.cmd exec vitest run --maxWorkers=2
pnpm.cmd --filter @dinedesk/company-admin build
pnpm.cmd package:win:unsigned
pnpm.cmd --filter @dinedesk/waiter-app apk
```

The normal `package:win` remains available for environments with signing tools configured. This machine's normal packaging attempt failed extracting signing-tool symbolic links; `package:win:unsigned` skips executable signing/resource editing. See [the verification record](STAFF_POLICY_VERIFICATION.md) for the actual artifacts and results, rather than assuming a command produced a distributable.

## Preview migrations without using live data

New PostgreSQL migration: `supabase/migrations/202611200003_staff_policy.sql`. Earlier migrations are unchanged. SQLite adds `staff_policy`, `staff_approvals`, `staff_exceptions`, `staff_delivery` and the existing credential table when opening an upgraded database. Existing populated SQLite databases receive a consistent pre-migration backup in their sibling `backups` directory. Startup retains current identities and business data.

Preview SQLite on a new disposable file; the command refuses an existing destination:

```powershell
$preview = Join-Path $env:TEMP ('DineDesk-staff-' + [guid]::NewGuid().ToString() + '.db')
pnpm.cmd exec tsx scripts/preview-staff-migration.ts --target $preview
```

To preview an existing database, explicitly name the source. The source is opened read-only; Node's SQLite backup API makes a consistent copy including committed WAL data. Only the new destination is migrated:

```powershell
$preview = Join-Path $env:TEMP ('DineDesk-upgrade-' + [guid]::NewGuid().ToString() + '.db')
pnpm.cmd exec tsx scripts/preview-staff-migration.ts --source 'D:\DisposableCopies\branch-before-upgrade.db' --target $preview
```

Do not use `hub:data migrate --db ...` as the preview command: its existing argument parser expects a positional file before flags. The new preview script avoids that ambiguity and never falls back to the installed hub path.

For PostgreSQL, install Supabase CLI, Docker Desktop and `psql` first. Run in a new directory and reserve unused ports. These commands create a separate local stack; they never link to a hosted project:

```powershell
$repo = (Get-Location).Path
$stage = Join-Path $env:TEMP ('DineDesk-staff-supabase-' + [guid]::NewGuid().ToString())
New-Item -ItemType Directory -Path "$stage\supabase\migrations" -Force
New-Item -ItemType Directory -Path "$stage\supabase\tests" -Force
Copy-Item "$repo\supabase\migrations\*.sql" "$stage\supabase\migrations\"
Copy-Item "$repo\supabase\tests\*.sql" "$stage\supabase\tests\"
@'
project_id = "dinedesk-staff-disposable"
[api]
port = 55421
[db]
port = 55422
shadow_port = 55420
[studio]
port = 55423
[inbucket]
port = 55424
[analytics]
enabled = false
[db.seed]
enabled = false
[auth]
site_url = "http://127.0.0.1:5180/"
additional_redirect_urls = ["http://127.0.0.1:5180/owner", "http://127.0.0.1:5180/reset-password"]
[auth.email]
enable_signup = true
enable_confirmations = true
'@ | Set-Content "$stage\supabase\config.toml"
Push-Location $stage
Get-Content .\supabase\migrations\202611200003_staff_policy.sql
supabase start
supabase migration list --local
supabase db push --local --dry-run
supabase status
psql 'postgresql://postgres:postgres@127.0.0.1:55422/postgres' -X -v ON_ERROR_STOP=1 -f .\supabase\tests\staff_policy.sql
psql 'postgresql://postgres:postgres@127.0.0.1:55422/postgres' -X -v ON_ERROR_STOP=1 -f .\supabase\tests\company_onboarding.sql
psql 'postgresql://postgres:postgres@127.0.0.1:55422/postgres' -X -v ON_ERROR_STOP=1 -f .\supabase\tests\branch_pos_activation.sql
Pop-Location
```

`supabase start` can apply migrations when it creates the database, so the later dry-run may correctly have no pending migrations. The SQL tests use fictional records inside transactions and roll back. These PostgreSQL commands are provided for the acceptance environment; they were not run here because PostgreSQL, Docker and Supabase CLI were unavailable. Check the CLI version and port availability before running. Keep the disposable stack separate from any existing local project. A production migration is a later, separately scheduled operation after these checks; no hosted push or deployment was performed.

## Prepare the test owner and branch

1. Configure the Company Admin app with the disposable project's `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` in `apps/company-admin/.env.local`. Start `pnpm.cmd --filter @dinedesk/company-admin dev`; open `http://127.0.0.1:5180/`.
2. Use the existing Company Admin onboarding flow to create **Fictional Demo Café**, with **Beach Road** and **MVP**, and invite the restaurant owner. The separate Company Admin account needs its existing `company_staff` membership in the disposable database. See [cloud onboarding](CLOUD_ONBOARDING.md).
3. The **owner** opens the invitation, signs in or creates the invited account, confirms the email and accepts the invitation. Returning owners sign in at `http://127.0.0.1:5180/#/owner`. Do not enter the owner's Supabase password into the branch POS.
4. Install the new Windows installer on the disposable PC. Configure its existing `%ProgramData%\DineDesk\hub\config.json` with `POS_SETUP_URL` and `POS_SETUP_PUBLISHABLE_KEY` for the same test project. Preserve printer and pairing settings. Use only the public publishable/anon key.
5. Company Admin issues the **Beach Road POS setup code**; the PC previews the restaurant and branch and confirms activation. This establishes the hub identity, not a staff role. Follow [branch activation](BRANCH_POS_ACTIVATION.md). Use a separately activated hub for MVP; do not point two hubs at one SQLite file.

## Create the three personal staff accounts

1. The owner opens **Owner Portal → Fictional Demo Café → Staff & Permissions**. Choose **Fictional Demo Café → Beach Road** in the restaurant/branch selector. Same-named branches in other restaurants remain distinct by their IDs and owner membership.
2. Choose **Add staff**, enter **Mira**, select **Manager**, set Mira's personal PIN, and save. Note the **Sign-in ID** in the table. It is the account identifier, not the display name. Personal PINs must have 4–12 digits; use different PINs for each person.
3. Add **Ravi** with the **Cashier** template and a personal PIN. Add **Asha** with the **Waiter** template and a different PIN. Do not create a shared manager PIN.
4. Edit Mira. For **Manual discounts**, select **Allowed within limits**, enter **5** for percent and **100** for rupees. Leave complimentary food, sent-food cancellation, refunds and settled-bill credits at **Requires approval**. Leave reprints, drawer requests, price changes and closed-shift reviews blocked unless you explicitly delegate them.
5. Review the effective permissions in plain English. Every edit affects this person at this branch. Role templates are starting points; there is no global role edit or automatic all-branches operation.
6. Before first adoption, the configuration is a **draft**, and existing branch access is unchanged. Ensure an active personal Cashier with a PIN exists. Choose **Adopt reviewed owner policy at this branch** outside a busy service period. Adoption requires that cashier so a manager-only draft cannot silently lock out ordinary billing.
7. Choose **Refresh**. **Pending at branch** means the hub has not acknowledged that version. **Applied at branch** means the hub has applied and acknowledged it. Delivery normally polls every ten seconds; acknowledgement follows application on a subsequent exchange. An offline branch retains its previous applied policy. A portal save does not claim an offline disable succeeded.

The portal derives a salted PBKDF2 hash in the browser and sends the hash over Supabase's connection. PIN plaintext is absent from policy snapshots, audit entries and delivery events. Existing local scrypt PINs continue to work. Staff creation does not create Supabase owner accounts.

## Where each person signs in

| Person | Sign-in location | Credential and scope |
|---|---|---|
| Owner | Owner Portal in a web browser | Existing Supabase owner account; verified restaurant membership |
| Owner at POS | POS welcome screen **Owner authorization**, or signed-in POS **Approvals** | One-use code issued from the Owner Portal for this branch |
| Manager | Windows POS welcome screen | Personal Sign-in ID from the branch table and personal PIN |
| Cashier | Windows POS welcome screen | Own Sign-in ID and personal PIN; open and declare own shift |
| Waiter | Paired DineDesk Waiter Android app → **Staff login** | Enter own Sign-in ID in **Personal staff account ID**, then personal PIN |

For the phone, install the updated standalone APK as an update and keep application data. Pair using **POS → Connect waiter → Show pairing QR**, on the same LAN. Pairing is separate from staff login. The old demo-name buttons remain shortcuts for isolated demo/legacy installations; new accounts use their personal ID. **Profile & more → Sign out** switches employees without deleting transaction history.

## Approve a discount

1. Mira signs into the Windows POS. Open **Approvals** and select the order. The screen shows the permitted remaining amount before submission. Enter a reason and a discount in rupees.
2. On an eligible ₹2,000 order, ₹80 is permitted under the 5% / ₹100 policy; ₹150 becomes an approval request. On ₹500 the limit is ₹25. Prior manual/complimentary discounts reduce remaining allowance. Guest splitting allocates the one original-order discount; it does not create another allowance for each guest.
3. The owner signs into the Owner Portal, selects this exact restaurant and branch, and chooses **Copy one-use owner code**. Paste it into the branch POS **Approvals → One-use owner code from Owner Portal** within two minutes. Choose **Authorize owner for 15 minutes**.
4. The branch exchanges the code using its activated device identity. Supabase checks current owner membership, branch binding, expiry and single use. The POS never receives the owner's password, Supabase access token or a privileged service key. The resulting local owner session lasts at most fifteen minutes and is lost on hub restart.
5. In **Requests**, inspect requester, action, order, amount and reason. Choose **Approve** or **Reject**. A requester cannot approve their own request. A locally signed-in staff member can also approve someone else's request when the owner has allowed that exact action, within that approver's limit.
6. Owner signs out of the POS; Mira signs back in, opens **Approvals** and chooses **Execute as original requester**. Changed order contents, amount, quantity or policy require a new request. Printer status updates do not invalidate a food/order approval. Retry uses the original operation ID, so it cannot charge or discount twice.

Owner actions can be submitted directly under owner authority and are still audited. An approval request made by the owner does not bypass the independent-approver rule; normally the owner simply performs the authorized action directly.

## Approve one cancelled biryani

1. Asha sends a KOT for two biryanis. The original KOT remains immutable.
2. On the phone, open the table and choose **Request cancellation / correction**, select biryani, enter quantity **1**, a reason and disposition: **not-prepared**, **wasted**, or **complimentary**. Choose **Request approval**. The sent order is unchanged while pending. The POS has the same request path in **Approvals → Cancel sent food**.
3. Owner authorizes the branch POS as above, reviews the request and approves it. A complimentary disposition also requires the approver's complimentary-food authority.
4. Asha chooses **Execute approved requests made by me** on the phone, or the original requester executes from the POS. Exactly one sent biryani is cancelled. Unsent additions are retained. One **CANCELLATION KOT** goes to the kitchen and one to the billing counter through the existing independent print queue. Retrying the same operation produces no additional adjustment or jobs.
5. **Before a KOT**, an employee can correct their own unsent line without a cancellation ticket. **After payment**, use **Approvals → Other sensitive actions → Cancel food on a paid bill**. This appends a linked credit and cancellation ticket without rewriting the original invoice or payment and without automatically issuing a refund.

## Refunds and other sensitive actions

**Approvals → Other sensitive actions** supports refund records, paid-food cancellation, separate bill credits, complimentary food, unsent menu-price overrides, no-sale drawer requests and closed-shift reviews. Reprints continue through the existing **KOT & printing → Audited reprint** control and the separate reprint permission. An action can be blocked, require an independent approval, or be allowed under the applied policy.

Refund records are separate reversals linked to the original invoice and payment. They have `status=recorded` and `providerStatus=not-requested`. This feature has no UPI/card/Pluxee refund-provider integration and never reports provider success. Refund entry is not evidence that a provider returned money. Reconcile the real provider transaction independently. A food credit never automatically creates a refund.

Drawer operations currently record an authorized **request** only; there is no physical drawer driver or hardware confirmation. Closed-shift review adds a reason without changing original expected cash, declared cash or variance. Numeric rewrites of settled payments, audit deletion and numeric rewrites of closed declarations remain unavailable through these interfaces, even to owners.

## Reset, disable and offline operation

Owner chooses **Edit permissions / reset PIN** for one person, enters a replacement PIN and saves, or chooses **Disable**. Wait for **Applied at branch**. Disabling retains the person's ID and historical names. The hub re-resolves current authority before desktop writes and waiter requests, including queued waiter commands. A previously open application cannot retain disabled or downgraded permissions after the hub applies the change.

Restarting the hub requires staff to sign in again. Applied policy and credential hashes persist in SQLite, so ordinary orders, incremental KOTs, cashier billing, mixed payments, split guest bills and shift declaration continue with internet unavailable and LAN functioning. A locally available authorized approver can approve under the applied policy. A request needing an unavailable owner stays pending. New owner authorization requires cloud access; a setup code, typed email address or local Manager login cannot substitute for it.

Owner Portal **Daily exceptions** filters received events by selected branch, business date, employee ID and action. It includes linked order/bill/KOT details, original and changed values, reasons, requesters, approvers and times. Cash declarations retain expected, counted and variance separately in the audit details. Amounts in raw audit details are integer paise. **Staff policy audit** retains owner edits and credential-reset markers without the credential hash. Last branch contact and missing-data states remain visible; absence of received events is not proof of no exceptions. The list shows at most 1,000 recent received exceptions, with 100 recent policy edits.

## Existing branch transition and later upgrade

Before an owner policy is adopted, legacy ordinary cashier/order operations continue. Previously hardcoded Manager menu setup, reports and reprints remain available in this explicit transitional mode. Automatic Manager refund authority is removed; sensitive exception authority is obtained from the verified owner. The old `review` Manager/2468 bypass is removed. Adopted branches use the personal templates and explicit grants, and unmapped bootstrap accounts are disabled for writes. Map any existing operational identities deliberately or replace them with the prepared personal accounts before adoption.

For an existing populated, unactivated legacy hub, activation remains in **review** rather than silently claiming a restaurant. Complete the established assisted adoption/activation process on a test copy first. This feature does not infer ownership or overwrite the legacy branch identity to force adoption.

For a future approved upgrade, retain a consistent SQLite backup, activation binding, `waiter-https` identity and existing configuration. Schedule a service maintenance window, install the new hub/POS package and update Android clients, then perform the acceptance checks in [the verification record](STAFF_POLICY_VERIFICATION.md). Do not delete app data or reinstall into a fresh empty restaurant database. The work in this repository built artifacts only; it did not stop or upgrade the running hub.

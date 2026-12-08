# Activate the first PC at a restaurant branch

Use a disposable Windows x64 PC or VM and an isolated Supabase project for acceptance. Use the same project in Company Admin and the Windows hub. You need a DineDesk company-admin account and the branch's local staff PINs.

## Prepare the test project and PC

1. Review migration `202611200002_branch_pos_activation.sql`. The existing restaurant, branch and owner IDs are retained. The new tables hold setup-code hashes, primary hub bindings and activation audit entries.
2. From the repository root, preview the pending migrations against a disposable local Supabase stack. Run these commands before updating an already running local stack. A new `supabase start` can apply repository migrations on startup, so an empty preview can mean the migration is already present. [Supabase CLI reference](https://supabase.com/docs/reference/cli/introduction)

   ```powershell
   supabase migration list --local
   supabase db push --local --dry-run
   supabase db push --local
   supabase status
   ```

   For a separately approved, linked **test** project, use `supabase migration list --linked` and `supabase db push --linked --dry-run` to preview its migration history. Check the linked project before running either command. On CLI v3, `--remote` is the replacement for `--linked`. [Supabase CLI v3 migration guide](https://supabase.com/docs/guides/local-development/cli/migrating-to-v3)
3. Configure Company Admin using the test project's `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` in `apps/company-admin/.env.local`. Start it with `pnpm --filter @dinedesk/company-admin dev` and sign in as the test company admin.
4. On the disposable Windows PC, run **DineDesk POS Setup 0.2.8.exe**. Sign out of Windows and back in if needed to pick up the installer-created operator group. Before issuing a setup code, an administrator configures `%ProgramData%\DineDesk\hub\config.json`. Preserve existing settings, including the pairing port. For example:

   ```json
   {
     "HUB_PAIRING_PORT": "4311",
     "POS_SETUP_URL": "https://your-test-project.supabase.co",
     "POS_SETUP_PUBLISHABLE_KEY": "sb_publishable_your_test_project_key"
   }
   ```

   The hub accepts a publishable key or a legacy `anon` JWT. Use an HTTPS endpoint the PC can reach. For a local stack on the same PC, use the loopback URL reported by `supabase status`. Restart **DineDeskHub** on the disposable PC after editing its configuration. Normal POS upgrades retain this file.

## Company Admin

1. On **Restaurants**, choose **Create restaurant**. Enter **Restaurant A** and **Beach Road**, then choose **Create restaurant**. Choose **Back to restaurants**.
2. Create **Restaurant B** with **Beach Road**. Use **Add another branch** to add **MVP** before saving. On existing restaurants, use **View details** then **Add branch** to add one later.
3. On **Restaurant B**, choose **View details** if needed and find **Branches & POS**. On the **Beach Road** row, choose **Set up POS**, then **Generate setup code**. Check the panel says **Restaurant B / Beach Road**. Choose **Copy** and hand the code to the installer through your approved private channel. The code expires in 15 minutes.
4. **Manage setup code** offers **Generate replacement code** and **Revoke setup code**. A replacement takes effect immediately. A code can be copied from the panel that generated it while it is valid.
5. To test owner access separately, use **Owner access** > **Generate invitation link** > **Copy**. Share the link with the fixture owner. Once the owner accepts it, Company Admin shows **Owner active**. The owner can return directly to the Owner Portal and sign in with the same account. A valid setup code remains **Code issued** independently of owner acceptance.

## Windows POS

1. Launch **DineDesk POS** and choose **Activate this branch**. Paste the code and select **Preview branch**.
2. Verify the preview reads **Restaurant B / Beach Road**. To test cancellation, choose **Cancel**, then start again with the same code and verify the same preview.
3. Choose **Activate this PC**. The staff sign-in screen should show the assigned restaurant and branch. If the cloud request is interrupted after confirmation, return to the same PC and select **Resume activation**. Keep the original Windows installation and its hub database.
4. Sign in using the existing local staff account and PIN. Open **Settings** and verify the assigned restaurant and branch. On Company Admin, confirm **Restaurant B / Beach Road** is **Activated**, **Restaurant B / MVP** is **Not activated**, and **Restaurant A / Beach Road** is **Not activated**.
5. Close and reopen POS, restart the test hub, then reboot the disposable PC. Check the same assignment in **Settings**. Disconnect internet access while keeping the local network available. Sign in with a local cashier account. On a clean test hub, use the Manager to create Tea and Dosa first. Send KOT 1 with **2 Tea** and KOT 2 with **1 Dosa**, issue the locked invoice, and choose **Print customer bill**. In **KOT & printing**, expect two jobs per KOT, one kitchen and one counter, and a single counter job for the customer bill. In simulation, verify the saved jobs. To verify paper, check the two physical printers.

## Existing local data and assisted recovery

- **Existing local data — setup review required.** Leave the existing hub in operation. Arrange support to record the restaurant and branch IDs, current Windows PC, data path and backup location. In a maintenance window, make a consistent SQLite backup using the bundled tool and keep it on protected storage with the local configuration. A `VACUUM INTO` backup includes committed data from the WAL. Save a new filename for every backup.

  ```powershell
  $hubTools = Join-Path $env:ProgramFiles 'DineDesk POS\resources\hub'
  $sourceDb = Join-Path $env:ProgramData 'DineDesk\hub\restaurant.db'
  & (Join-Path $hubTools 'node.exe') (Join-Path $hubTools 'hub-data.cjs') backup 'D:\DineDeskBackups\restaurant-before-review.db' --db $sourceDb
  ```

  Verify the backup on a disposable copy before scheduling migration. Check the menu, orders, payments, report totals and cashier login against the source. Support must review the source records and get the owner's approval for the intended mapping before planning adoption. Continue using the unassigned hub until an assisted adoption process is available. Earlier installations with an existing database also enter review if they have never been assigned.
- **This branch already has a primary POS.** Have DineDesk support verify the restaurant and branch IDs and the existing binding. Back up the old hub and confirm how its local records will be retained. Retire the old primary PC from service and its waiter network before any release, since it can still operate offline. Coordinate branch release through authorized database maintenance, with the old binding and maintenance approval recorded in the support ticket. This phase has no release button or automated history transfer. After the cloud binding is released, issue a new code for the same branch and activate a clean replacement. Keep access to the old records under the approved retention plan.
- **Restoring the same activated PC.** Restore a verified post-activation database backup to the original Windows installation with the same service identity in a maintenance window. With the service stopped, preserve the current database and its sidecars before replacing the database. Verify the assigned branch in Settings and validate local records before reopening service. A pre-activation backup, copied database, Windows reinstall, or changed service identity requires support review. Preserve the original hub files and the backup. Do not edit the activation record to bypass the review.

## Verification

Run the SQL fixtures against the disposable database URL from `supabase status`.

```powershell
psql '<local database URL>' -f supabase/tests/company_onboarding.sql
psql '<local database URL>' -f supabase/tests/branch_pos_activation.sql
pnpm.cmd typecheck
pnpm.cmd test --maxWorkers=2
pnpm.cmd --filter @dinedesk/company-admin build
node scripts/verify-printing-installer.mjs
node scripts/verify-windows-desktop.mjs --packaged --activation
node scripts/verify-windows-desktop.mjs --packaged
```

**Local integration.** All repository migrations applied to disposable Windows PostgreSQL 18.7 with fixture Supabase roles and schemas. Both SQL fixtures passed, along with a two-session concurrent redemption and a rate-limit check. A loopback HTTP adapter connected the real SQL exchange to the real hub. The hub recovered from a dropped confirmation response after restart, read the assignment from DPAPI-protected SQLite, and accepted local cashier sign-in after shutting down the HTTP endpoint.

**Fixtures and simulation.** Headless Chrome exercised the Company Admin and returning-owner UI with a mock Auth and REST service. The unpacked Windows **0.2.8** app exercised preview, cancel, confirmation, staff login and Settings using a loopback setup fixture. The 131 regression tests covered offline hub billing and the populated unassigned upgrade with disposable SQLite. The packaged cashier smoke test confirmed 2 teas in KOT 1, 1 dosa in KOT 2, two destination jobs per KOT, one counter-only customer bill and one completed cash payment. Printing used simulation.

**Installed acceptance.** The unsigned NSIS **0.2.8** installer was built and its embedded hub, service host, Electron bridge and renderer were inspected. A disposable PC or VM is still needed to test NSIS installation, the LocalService account, service restart and reboot, a real internet disconnect with the LAN available, and physical printers. A hosted test project is still needed to verify Supabase's live gateway and Auth confirmation flow.

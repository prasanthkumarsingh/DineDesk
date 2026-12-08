# DineDesk cloud onboarding

The shared web build serves DineDesk staff at `http://127.0.0.1:5180/` and restaurant owners at `http://127.0.0.1:5180/#/owner`. Both use Supabase Auth and share a session within a browser profile. Use one browser profile for DineDesk staff and a separate browser profile for the restaurant owner. Without cloud settings, Company Admin opens its existing demo.

The onboarding migrations add customer and branch records, company staff, restaurant memberships, branch permissions, owner invitations and audit records. Owners get access to all branches of their assigned restaurants. A restaurant staff membership needs a branch permission for each visible branch. SQL grants restrict writes to three scoped RPCs. Company staff provisioning uses privileged SQL. The SQLite hub, Desktop POS, waiter, billing, KOT and printing continue to use their existing local services.

## Frontend configuration

In PowerShell at the repository root:

```powershell
Copy-Item apps/company-admin/.env.example apps/company-admin/.env.local
notepad.exe apps/company-admin/.env.local
pnpm.cmd --filter @dinedesk/company-admin dev
```

Set both values in `C:\Users\prasa\OneDrive\Desktop\resturant-pos\apps\company-admin\.env.local`:

- `VITE_SUPABASE_URL` gets the project URL.
- `VITE_SUPABASE_PUBLISHABLE_KEY` gets the publishable key. For a local CLI stack that shows a legacy anon key, that key also works.

For hosted development, get both values from **DineDesk → dinedesk-dev → Connect** or the project's API settings. For local development, use `supabase status`. Restart Vite after changes. Keep database passwords, secret keys and service-role keys out of the frontend. The repository-root `.env.example` documents the older operational integration.

In `dinedesk-dev` under **Authentication → URL Configuration**, set **Site URL** to `http://127.0.0.1:5180/` and add `http://127.0.0.1:5180/reset-password` under **Redirect URLs**. Keep the base URL `http://127.0.0.1:5180/` available for owner account confirmation. In **Authentication → Providers → Email**, enable email signups and require email confirmation. Configure working SMTP for test recipients as needed. [Supabase email testing guide](https://supabase.com/docs/guides/auth/testing-auth-flows).

Add `http://127.0.0.1:5180/owner` under **Redirect URLs** for owner email confirmation. A static deployment must serve the app at `/owner` and `/reset-password`. Apply `202611200001_owner_invitation_status.sql` before deploying the updated web build.

On the Company Admin sign-in screen, choose **Forgot password**. Open the emailed reset link in the same browser profile that requested it so Supabase can complete the PKCE exchange. If the link is expired or has already been used, choose **Request a new link**. The reset uses Supabase's standard recovery email link (`{{ .ConfirmationURL }}`).

## Bootstrap the first company admin

For the hosted setup, first verify that the dashboard shows the confirmed **dinedesk-dev** reference. In that project's **Authentication → Users**, create a user for an email address you control with a strong unique password. Auto-confirm only after verifying you control the address. Copy the resulting Auth user UUID. For local development, the Auth users page in local Supabase Studio supports the same setup.

Run the following once in the matching project's SQL Editor while signed in to Supabase as a trusted project operator. Substitute the Auth UUID on both lines and confirm the returned email is yours before granting access.

```sql
select id, email, email_confirmed_at from auth.users where id = '<AUTH_USER_UUID>';
```

```sql
insert into public.company_staff (user_id, role) values ('<AUTH_USER_UUID>', 'admin');
```

Sign in to Company Admin with that Auth account. To revoke company access, a trusted project operator can delete the matching `company_staff` row.

## Create and invite

1. In Company Admin, enter the restaurant name and its two branch names, then select **Create restaurant**.
2. In the restaurant card, enter its owner's email and select **Generate invitation link**. Share the link privately with the owner. A new link for the same restaurant and email replaces an outstanding one.
3. Open the link in the owner's browser profile. Sign in or select **Create an owner account**. Open the confirmation email in the same profile to return to the invitation. If a different account is already signed in, choose **Switch account**.
4. Select **Accept invitation**. The dashboard opens with the restaurant name in its header and lists its branches. The link expires after seven days and can be accepted once by the account with the matching verified email. Return through the Owner Portal URL to sign in again and load the saved memberships.

## Local verification

With Docker running and the Supabase CLI installed, run the following in PowerShell:

```powershell
supabase start
supabase migration list
supabase status
psql 'postgresql://postgres:postgres@127.0.0.1:54322/postgres' -v ON_ERROR_STOP=1 -f supabase/tests/company_onboarding.sql
```

The rollback-only SQL test expects a disposable local database with empty onboarding tables. It checks two owner identities and cross-restaurant IDs, denied writes and privilege escalation, verified email matching, invitation reuse and replacement, atomic onboarding, branch staff grants and auditing.

For the browser and HTTP check, configure the frontend with the local URL and key, bootstrap a local admin, then create **Juniper Kitchen** (Market and Riverside) and **Cobalt Cafe** (Park and Station). Use different fictional emails for the two owners. Confirm the accounts in the local email inbox shown by `supabase status`, accept both links in separate profiles, and verify that each profile lists its two branches. Then run this local-only REST check from the repo root in PowerShell 7:

```powershell
$env:DINEDESK_LOCAL_PUBLISHABLE_KEY = Read-Host 'Local publishable key'
$env:DINEDESK_OWNER_A_EMAIL = Read-Host 'First local owner email'
$env:DINEDESK_OWNER_A_PASSWORD = Read-Host 'First local owner password' -MaskInput
$env:DINEDESK_OWNER_B_EMAIL = Read-Host 'Second local owner email'
$env:DINEDESK_OWNER_B_PASSWORD = Read-Host 'Second local owner password' -MaskInput
try { node scripts/verify-cloud-onboarding.mjs }
finally {
    Remove-Item Env:DINEDESK_OWNER_A_PASSWORD, Env:DINEDESK_OWNER_B_PASSWORD
}
```

## Hosted migration commands for dinedesk-dev

Use Supabase CLI v3. In the Supabase dashboard, open **DineDesk → dinedesk-dev**, copy its **project reference**, and match the reference and organization in `projects list`. The project name and its reference are distinct. Nestique Studio is outside this workflow. [Supabase CLI target selection](https://supabase.com/docs/guides/local-development/local-and-hosted-projects).

Run the following in PowerShell at the repository root:

```powershell
supabase --version
supabase login
supabase projects list
$DineDeskRef = (Read-Host 'Project reference verified for DineDesk / dinedesk-dev').Trim()
if ($DineDeskRef -cnotmatch '^[a-z]{20}$') { throw 'Expected a Supabase project reference' }
supabase link --project-ref $DineDeskRef
if ($LASTEXITCODE -ne 0) { throw 'Project link failed' }
if ((Get-Content supabase/.temp/project-ref -Raw).Trim() -cne $DineDeskRef) { throw 'Linked project reference mismatch' }
supabase migration list "--remote=$DineDeskRef"
supabase db push "--remote=$DineDeskRef" --dry-run
```

Review the printed target and migration list. A fresh project can show all six repository migrations. The two onboarding migrations are `202611190001` and `202611190002`. If the target or migration history differs from what you expect, stop before applying. After confirming the reference against the dashboard and reviewing the preview, run in the same shell:

```powershell
if ((Get-Content supabase/.temp/project-ref -Raw).Trim() -cne $DineDeskRef) { throw 'Linked project reference mismatch' }
supabase db push "--remote=$DineDeskRef"
if ($LASTEXITCODE -ne 0) { throw 'Migration push failed' }
supabase migration list "--remote=$DineDeskRef"
supabase db query "select tablename, rowsecurity from pg_tables where schemaname = 'public' and tablename in ('restaurants','branches','company_staff','restaurant_memberships','branch_permissions','owner_invitations','company_audit') order by tablename" "--remote=$DineDeskRef" --read-only
```

Check that the two onboarding versions appear in both migration history columns and that all seven tables show `rowsecurity = true`. Bootstrap the admin and repeat the create-and-invite steps to verify the hosted workflow.

# DineDesk Pages release review · 16 December 2026

**Decision — hold publication.** Two static production builds are available for review. No public deployments, Auth configuration changes, remote migrations, restaurant writes, permission changes or live counter releases were performed. Windows POS and Android packages were left alone. The repository already had substantial uncommitted changes, including the recovery migration and components. These results cover that working tree. Include those dependencies in the reviewed source revision before relying on a fresh checkout.

## Live backend evidence

The existing frontend environment matches the linked Supabase project `dinedesk-dev` (CLI environment production). Confirm this is the intended customer backend. All 22 local migration versions match the remote ledger through `202612160001_pos_recovery.sql`. **Zero pending versions.** This checks version history, not byte equality or every schema detail. No database push or reset is required for these web changes.

Read-only catalog checks found RLS enabled on all 39 public tables. Authenticated clients lack direct insert on company_staff and update on branch_business_records and item_channel_availability. Portal RPC names were checked against live execute grants. Authenticated execution still requires per-function authorization. Anonymous grants include device exchange endpoints, with device checks tested locally. Auth settings returned HTTP 200 with signup enabled. Anonymous Owner workspace RPC and company staff requests both returned 401. No production user session or device credential was used.

## Verification

| Area | Evidence and scope |
|---|---|
| Production assets | Both TypeScript and Vite builds passed. JS about 653 KB Admin and 621 KB Owner before gzip. Both exceed Vite's 500 KB warning threshold. No source maps, environment files, private key markers, service-role markers, JWT credentials or database URLs found in the upload assets. Only public URL and publishable key are needed for Supabase. Router and Auth dependencies contain loopback fallback strings. Browser assertions detected no loopback API calls. |
| Routing and access | Chrome at 1440 and 390 px with intercepted HTTPS and the built CSP. Direct links, refresh, reset requests and invalid recovery, Owner signup redirect, restaurant selector, Owner session denied on Admin and forced Admin path on Owner passed. Owner JS excludes the Admin directory, invitation and release calls. [Denied access](pages/admin-owner-session-1440.png) · [Owner mobile](pages/owner-login-390.png) · [Recovery](pages/owner-recovery-390.png) |
| Company | [12 checks](pages/results.json) with real disposable PostgreSQL and fixture Auth, including sign-in, [dashboard](pages/overview.png), [mobile directory](pages/restaurants-mobile.png), branch creation, setup code issuance and revocation, pending invitation, [subscriptions](pages/subscriptions.png), workspace block, [sales](pages/restaurant-sales.png), filters and denied export. |
| POS lifecycle | In-memory PostgreSQL and intercepted Admin build exercised activation, release, replacement and history. [Replacement](pages/pos-recovery.png) · [Released fixture](pages/pos-released.png). No live counter touched. |
| Owner | [Floor editor](pages/owner-floor.png) and [mobile floor](pages/owner-floor-mobile.png), local hub login, multi-branch workspace, sales route and cross-restaurant denial. SQL and unit coverage for staff policy, permissions, POS grants, menu configuration, availability, payments and audit. Full manual coverage of every editor and audit screen remains unverified. |
| Data and offline | 22 migrations and 10 SQL regressions passed in memory and on disposable PostgreSQL. Excel branch import, rejection of missing permission and stale preview, historical bills, both reports, replay and isolation passed. Local tests exercised upload, delivery, offline queues, retry, acknowledgment and restart. No live device round trip. |
| Regression | 196 root tests passed across runs. Two Windows sandbox failures passed on unrestricted rerun. All 27 portal tests passed. The two counts overlap. Fixed malformed SQL test delimiters and a browser wait that raced session loading. |

## Reproduce from repository root

Use Node 24 and pnpm 10.30.3. Install with `pnpm install --frozen-lockfile`. Use the existing ignored `apps/company-admin/.env.local` or supply these build variables.

- `VITE_SUPABASE_URL` — HTTPS project origin without trailing slash.
- `VITE_SUPABASE_PUBLISHABLE_KEY` — the project's `sb_publishable_...` key. Never supply a secret key, service role, DB password or management token to Vite. [Supabase key guidance](https://supabase.com/docs/guides/api/api-keys)
- `VITE_OWNER_ORIGIN` — required for Admin. Use the confirmed Owner origin without a trailing slash. Leave unset for combined local development.

| Project proposal | Build from repository root | Only upload this directory |
|---|---|---|
| dinedesk-owner | `pnpm -C apps/company-admin pages:owner` | `apps/company-admin/dist/owner` |
| dinedesk-admin | `pnpm -C apps/company-admin pages:admin` | `apps/company-admin/dist/admin` |

Use the following combined PowerShell workflow to create the upload manifest. The ordinary combined app build empties the parent dist directory, so run it separately. Never upload that parent. Both workbooks under public/workbooks are publicly downloadable sample assets.

```powershell
$env:VITE_OWNER_ORIGIN = 'https://dinedesk-owner.pages.dev'
./scripts/pages.ps1
pnpm -C apps/company-admin test
pnpm test
# One-time test tooling if missing. Use installed Chrome.
npm.cmd install --prefix artifacts/recovery-tools --no-save --ignore-scripts @electric-sql/pglite playwright-core
node scripts/verify-pages-db.mjs
node scripts/verify-pages.mjs
node scripts/verify-pos-recovery.mjs
node scripts/verify-pos-recovery-browser.mjs --pages
```

Browser fixtures read the same project URL from .env.local. Run the full suite only with disposable test infrastructure. Review screenshots and compare the generated dist/pages-sha256.json to the approved manifest. The script checks local file hashes before upload. Keep a separate trusted copy of each reviewed manifest and build pair.

## After approval only

1. Use two [Direct Upload projects](https://developers.cloudflare.com/pages/get-started/direct-upload/) with production branch `main`. Authenticate locally with `pnpm dlx wrangler@4 login`. For CI, use secret store variables `CLOUDFLARE_API_TOKEN` with Pages Edit limited to the account and `CLOUDFLARE_ACCOUNT_ID` only in the upload job. Keep them out of frontend configuration. Create the projects once.

```powershell
pnpm dlx wrangler@4 pages project create dinedesk-owner --production-branch main
pnpm dlx wrangler@4 pages project create dinedesk-admin --production-branch main
```

2. Verify both assigned hostnames before enabling links. The names below are proposals and availability is unconfirmed. Substitute actual hostnames everywhere and rebuild Admin if Owner changes. In Supabase Auth → URL Configuration, preserve unrelated existing redirects. Review existing clients before changing the project-wide Site URL. The proposed default is `https://dinedesk-owner.pages.dev/`. Add these exact [redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls) without broad preview wildcards.

```text
https://dinedesk-owner.pages.dev/
https://dinedesk-owner.pages.dev/owner
https://dinedesk-owner.pages.dev/reset-password
https://dinedesk-admin.pages.dev/
https://dinedesk-admin.pages.dev/reset-password
```

Keep email/password enabled. Verify confirmation and recovery templates use the Supabase confirmation link with its redirect preserved. Sign-in stays on the current portal. Admin generates a private Owner link at `/#/owner?invite=...`. Registration confirms at `/owner`. PKCE requires the same browser profile and origin for each mail flow. Do not redirect an in-flight callback to a new domain. Local Supabase settings and the POS hub are unchanged.

3. After review, publish the reviewed Owner bundle first and verify its hostname before publishing Admin. Future releases repeat the build, tests, review and these commands. No automatic pushes are configured.

```powershell
./scripts/pages.ps1 -Publish -Portal owner -Project dinedesk-owner
./scripts/pages.ps1 -Publish -Portal admin -Project dinedesk-admin
```

4. Record deployment IDs. Check HTTPS, [response headers](https://developers.cloudflare.com/pages/configuration/headers/), direct loads and refresh on /restaurants, /owner/reports/sales and /reset-password. The builds use root asset paths and the [Pages SPA fallback](https://developers.cloudflare.com/pages/configuration/serving-pages/) with no top-level 404.html. Keep the built _headers file. Check sign-in, invite email confirmation, both resets, isolation and sign-out with disposable accounts. Verify a disposable hub sends a sale and receives a menu change after offline replay exactly once. Verify payment totals and audit actors. These live checks, DNS, mail delivery and Wrangler upload remain outstanding.

5. For later [custom domains](https://developers.cloudflare.com/pages/configuration/custom-domains/), attach each domain to its own Pages project, verify DNS and TLS, allow the corresponding exact callbacks, update the default URL where appropriate and rebuild with the new Owner origin. Retain the old callbacks while pending links expire.

## Rollback

Record the last known-good production deployment for each project before releasing. In Workers & Pages → project → Deployments, choose the previous successful production deployment and [roll back](https://developers.cloudflare.com/pages/configuration/rollbacks/). Restore both if their invitation origins depend on each other. For a first release without an earlier deployment, restrict access or publish a reviewed maintenance page. Restore prior Auth URL settings if changed, then repeat sign-in and callback checks. Static rollback does not undo database changes. Never reset the shared database or release active counters as part of web rollback.

[Reviewed SHA-256 manifest](pages/sha256.json) · [All screenshots](pages/)


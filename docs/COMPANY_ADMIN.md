# DineDesk Company Admin

## Operations dashboard

The signed-in Company Admin dashboard uses PostgreSQL for the directory, activity, subscriptions and overview counts. Development requires the normal Supabase URL and publishable key. Seed data for dashboard verification is in the test fixtures.

- Usage means an authenticated branch delivered a recorded invoice or kitchen ticket with an operational timestamp in the preceding 720 hours. Setup codes, activation and hub contact are tracked independently.
- Subscription dates are inclusive Asia/Kolkata calendar dates. Expiring soon means the current term ends from today through today plus seven days. Renewals append a non-overlapping term. A scheduled renewal becomes current on its start date and the existing term keeps its status until it ends. A renewal starting today for an expired restaurant immediately changes the current status. A restaurant with no terms is Not configured.
- The existing Company Admin role can assign or renew terms and block or unblock the verified Owner Portal workspace. Each change records the actor and reason or term information. Blocks affect the verified workspace checks and associated owner-authorized features, including owner reports. Existing trusted-device authentication, hub delivery and local POS billing remain independent of this check. Subscription expiration never creates a block.
- Sales in Company Admin uses the existing explicit restaurant grant and report RPC for each request, including export pages. Sales business dates come from the original branch calendar and are independent of the subscription calendar.

Apply `202611270004_company_operations.sql` after the company restaurant sales and business audit migrations when the dashboard is deployed. The browser verification script uses the actual React app with a local fixture HTTP transport for auth and PostgreSQL RPCs. Run it with a disposable local PostgreSQL cluster on port 55549 or set `DINEDESK_TEST_PG_PORT`.

## Historical frontend demo notes

The following notes describe the original prototype. The signed-in dashboard has replaced the demo entry point.

Standalone **frontend demo** at `apps/company-admin`. It is for DineDesk employees, not restaurant owners, POS operators, waiters or kitchens. All seed identities are fictional `.example` contacts. No cloud authentication, email, payment collection, tax invoice generation, POS activation or restaurant data changes are implemented.

## Repository inspection and integration

The repository uses pnpm 10.30.3 with a hoisted linker, React 19.2.4, TypeScript 5.9.3, Vite 7.3.1, Tailwind 4.1.18, React Router 7.13.0, Radix Dialog, Lucide, React Hook Form and Zod. Company Admin reuses these versions and the existing accessible `packages/ui` Dialog. TanStack Query 5.104.3 was already present locally and is now declared explicitly in this app's manifest and workspace lockfile. Vite deduplicates React/ReactDOM across hoisted dependencies.

Inspected root/package workspace files, root TypeScript configuration, POS entry point, UI library, hub authentication/routes/storage ownership/adoption, Windows hub bundling, existing tests and scripts. No applicable repository/ancestor AGENTS.md was found. Existing uncommitted work was preserved.

The actual hub is Fastify with local SQLite; waiter enrolment and staff sessions are separate. The code includes incremental order/KOT flows, simulated printing and Windows runtime/installer scripts. Passing existing automated tests is evidence for the tested paths, not proof of working physical printing, installed phone behaviour or deployment readiness. Company Admin imports no hub, SQLite, Supabase or Electron modules. The existing Electron file allowlist excludes the new app and its nested build output.

## Run and build

From the repository root, on Windows PowerShell:

```powershell
pnpm.cmd install --frozen-lockfile
pnpm.cmd --filter @dinedesk/company-admin dev
# http://127.0.0.1:5180

pnpm.cmd --filter @dinedesk/company-admin typecheck
pnpm.cmd --filter @dinedesk/company-admin test
pnpm.cmd --filter @dinedesk/company-admin build
# output: apps/company-admin/dist

pnpm.cmd typecheck
pnpm.cmd typecheck:waiter
pnpm.cmd test
pnpm.cmd build

# Optional isolated Chrome/Edge acceptance test after the admin build:
node scripts/verify-company-admin.mjs
```

No environment variables or credentials are needed. In this Windows sandbox, Vite/esbuild builds and app-local Vitest config loading require filesystem approval; that is an execution-environment limitation, not an application permission.

## Source map and demo state

- `model.ts`: entities, company roles, central permissions and Zod validation.
- `api.ts`: `AdminApi`, typed command union, scoped mock domain rules and persistence validation.
- `seed.ts`: fictional independent customer accounts and branch relationships.
- `context.tsx`, `main.tsx`: query boundary, persona state, routes, guards, shell, confirmation and notifications.
- `restaurants.tsx`: customer list/detail, onboarding and branches.
- `screens.tsx`: owners/invitations, plans/subscriptions, devices, company team, support, audit and settings.
- `ui.tsx`, `style.css`: shared form primitives, accessible Radix dialogs and responsive styling.
- `api.test.ts`: domain, access, scoping, validation, persistence and failure regression tests.
- `scripts/verify-company-admin.mjs`: isolated built-bundle UI acceptance; screenshots in `artifacts/company-admin-*.png`.

`AdminApi.read(role, restaurantId?)` returns a typed view and aggregate company summary. `execute(role, command)` returns a command result (for example, the new account ID). TanStack keys include the demo role and customer scope. Branch filtering happens within scoped views; future branch-specific server queries must include both restaurant and branch IDs in their query keys. Customer and role switches remount scoped UI; role switches clear admin query caches. There is no restaurant operational dataset to query.

The only persisted key is `dinedesk-company-demo-v1`. The versioned payload is structurally validated with Zod and checked for tenant relationships, unique identities/codes, owner/admin invariants and hub uniqueness. Invalid/outdated data falls back to fresh fictional fixtures. Storage write failures leave in-memory domain state unchanged. If browser storage is unavailable, the demo runs in memory. Reset requires confirmation and affects this key only. Personas are held in memory; there are no passwords, auth/session tokens or service credentials. Demo activation strings are intentionally not valid POS tokens.

The mock uses cloned state per synchronous commit after simulated latency, checks duplicate onboarding request IDs and validates writes before persistence. It is not a multi-tab transaction engine. Browser-generated audit data can be changed through developer tools; it is not trusted evidence. Failed mock mutations return errors without committing partial state. The current demo audit stream records successful mutations, including before/request summaries; production must also record rejected privileged attempts.

## Separate deployment

1. Build only `@dinedesk/company-admin`.
2. Publish only `apps/company-admin/dist/` to an independent static host/origin, for example `admin-demo.example.com`. Never publish repository files, `.env`, restaurant databases or the existing POS `dist` under that artifact.
3. Serve `index.html` as the entry point. Hash routing supports direct nested URLs such as `/#/customers/<opaque-id>/branches` without server rewrite rules. Relative asset paths support a static subdirectory.
4. Use HTTPS. Keep demo labelling visible. Each browser/origin has its own fictional dataset; this is not a shared administration service.
5. Do not add the app to Electron or the Windows installer. No hosting account or deployment has been created by this change.

Before a production release, replace the demo composition root and persona selector with company employee authentication and the authorised API adapter. Merely hiding the demo selector does not secure the application. Do not enable this demo adapter against production records.

## Future cloud/local responsibility split

| Area | Central cloud | Existing local hub |
| --- | --- | --- |
| Identity | Supabase Auth company employees; separate restaurant owner/staff membership records | Restaurant staff login, branch/device sessions and local authorisation |
| Customer control | Restaurant accounts, branches, subscriptions, entitlements, enrolment metadata | Verified account/branch assignment and cached signed policy |
| Operations | Approved minimum diagnostic metadata; separately designed sync ingest | SQLite ordering authority, guest/order/payment records, incremental KOTs, print jobs and offline recovery |
| Administration | Authorised server functions/API, approvals and immutable audits | Authenticated, versioned policy consumption; no arbitrary remote SQLite access |

Use one central multi-tenant PostgreSQL system, not a cloud database/deployment per restaurant. Each branch may retain its existing independent local SQLite hub. Restaurant account IDs are tenant boundaries; branch IDs belong to one tenant; device IDs belong to one tenant/branch. Owner/staff memberships are separate from company employees. A restaurant subscription is not restaurant food-sales revenue.

## Proposed authorised API contract (not implemented)

All endpoints use verified company sessions. The server derives the employee identity, active status, role and permitted scopes from trusted records. Never trust a browser-provided actor, role, permission, restaurantId or branchId. IDs in URLs/payloads are resource selectors only; authorisation and relationship validation are mandatory.

Return typed JSON with opaque IDs, server timestamps and record versions. Paginated list responses use `{items, nextCursor}`; validate bounded search/filter inputs server-side. Mutations accept `Idempotency-Key` and optimistic record version/`If-Match` where appropriate. Errors use `{code, message, fieldErrors?, requestId}` with 400 validation, 401 authentication, 403 authorisation, 404 unavailable resource, 409 conflict, 410 expiry and 429 rate limit. A single failed mutation must not leave partial account/device state.

| Endpoint | Permission and behaviour |
| --- | --- |
| `GET /company/summary` | Authorised aggregate company metrics; label observation times, separate subscription revenue from food sales. Analysts receive aggregates without individual customer records. |
| `GET /restaurants`, `GET /restaurants/:rid` | Authorised customer/commercial views; minimise owner contact visibility by role. No restaurant operational data is implicitly included. |
| `POST /onboarding-drafts`, `PATCH /onboarding-drafts/:id` | Operations/Sales/Super Admin; resumable, server-owned drafts with concurrency/version checks. |
| `POST /restaurants` | Atomic idempotent onboarding: account, first branch, initial owner invitation and subscription assignment; invitation acceptance is a separate verified workflow. |
| `PATCH /restaurants/:rid` | Authorised business/contact edits with audit before/after summaries. Editable customer codes never serve as foreign keys. |
| `POST /restaurants/:rid/branches`, `PATCH /restaurants/:rid/branches/:bid` | Operations; validate branch ownership, code uniqueness within tenant and entitlements. No editable restaurant reassignment field. |
| `POST /restaurants/:rid/invitations`, `POST .../:iid/resend`, `POST .../:iid/cancel` | Authorised owner onboarding; real delivery status from provider evidence, expiring acceptance tokens, verified recipient, revocation and rate limits. No shared passwords. |
| `POST /restaurants/:rid/owner-transfers` | Dedicated approval/verified acceptance workflow; transactional last-owner protection and immutable audit. Do not copy the demo's immediate membership switch into production. |
| `GET /plans`, `POST /restaurants/:rid/subscription-previews`, `POST .../subscription-changes` | Billing; server-calculated entitlements, commercial preview, effective dates and explicit confirmation. Payment provider/tax integration is a separate project. |
| `POST /restaurants/:rid/branches/:bid/activations` | Authorised devices role; branch-bound short-lived request, expected device type and optional same-branch replacement target. |
| `POST /device-activations/redeem` | Rate-limited, hashed token lookup, expiry and one-use check; idempotent request. Atomic hub uniqueness/replacement and minimum device identity verification. This endpoint never signs staff into POS. |
| `POST .../activations/:aid/revoke`, `POST .../devices/:did/revoke` | Scoped authorisation, session/token revocation, policy revision and audit. Device relocation requires explicit replacement/re-enrolment, not branchId editing. |
| `GET/POST /company/users`, `PATCH /company/users/:uid` | Super Admin only; transactional last-active-Super-Admin protection, real verified invitations, role changes and session revocation. |
| `GET/POST /support/tickets`, `POST /support/tickets/:id/notes` | Scoped company Support/Operations/Super Admin access; tenant/branch validation, internal-note retention and no default operational data. |
| `POST /support/access-requests`, `POST .../:id/approve`, `POST .../:id/revoke` | Required reason, exact data scope, short expiry, independently authenticated authorised customer approval. Server checks approval/expiry on every read and revokes sessions; approval is never self-granted by Support. |
| `GET /audit` | Authorised, filtered, paginated immutable server events; append in mutation transaction/outbox. Actor from session, result, target, server time, redacted before/after, correlation/idempotency IDs. No client audit editing endpoint. |

## Required production safeguards (not implemented here)

- PostgreSQL composite foreign keys `(restaurant_id, branch_id)` enforce all device/staff/activation/support references; tenant ID is immutable. RLS and server endpoint tests cover cross-tenant reads and writes. Company employee tables and policies remain separate from restaurant staff.
- Unique `(restaurant_id, branch_code)` and customer-code constraints; a partial unique index on active primary hub per branch; permit additional POS terminals. Lock affected records during replacement and redemption.
- Last active owner/Super Admin checks run transactionally under appropriate row/advisory locks or serialisable isolation. Test concurrent removals/demotions; browser counts cannot protect these invariants.
- Store only activation token hashes, short expiry, one-use redemption state and device/branch binding. Use high-entropy tokens, constant-time comparisons where appropriate, attempt limits, cancellation, device proof and replay-safe idempotency. Never reuse demo strings.
- Idempotency records bind key, authorised actor and canonical request digest. Same key with changed payload is a conflict. Commit account/enrolment result and audit together; define retry retention.
- Supabase service-role credentials exist only in server secret storage. Never put them in source, browser storage, `VITE_*` environment variables, bundles or public hosting configuration. Browser code may later use only deliberately public configuration and a normal authenticated session.
- Employee suspension/role changes revoke sessions and refresh authorisation. Add server-side tests for every company-role route/action, tenant boundary, support approval/expiry and escalation attempt. Frontend guards are usability, not security.

## Offline policy, grace and delayed revocation

Do not silently stop an operating restaurant when a trial date passes. Product/legal/operations must decide notice schedules, grace duration, permitted offline ordering, print recovery and eventual suspension. Hubs cache a versioned, signed branch/device policy with issued-at, expiry and allowed operations; use a monotonic policy revision and define clock-skew behaviour. A disconnected hub cannot observe immediate cloud revocation. Show the last acknowledged policy time and pending revocation state honestly. On reconnect, verify signatures, reconcile revisions and revoke affected sessions before privileged operations. Never claim cloud revocation has reached a disconnected hub without acknowledgement. POS staff login and policy activation remain independent.

## Safe adoption of existing unassigned hubs

The existing installer adoption helper copies local data safely between local directories; it does **not** implement cloud tenant assignment. A future migration must:

1. Inventory existing hub identities, schema version, local credentials and operational state read-only; take and verify a consistent backup with the operator.
2. Create/select a restaurant and branch under authorised company and customer approval. Detect already assigned or conflicting hub identities; never infer ownership from restaurant names or customer codes.
3. Generate a short-lived, one-use migration claim bound to the selected tenant/branch and a hub proof challenge. Verify possession over an authenticated channel without exposing hub admin credentials to this frontend.
4. Commit cloud claim/idempotency record, unique primary-hub reservation and immutable audit. Apply a versioned local assignment migration transactionally; preserve original order, payment, KOT and print identifiers. Retain a reconciliation/checkpoint record for retries and power failures.
5. Reconcile cloud/local assignment acknowledgements before enabling optional sync. Never overwrite restaurant records, merge unrelated hubs, move devices silently or mutate SQLite from Company Admin. Preserve a documented operator rollback path and test conflicting claims/offline interruption.

General order/payment cloud synchronisation remains separate work; the current local outbox alone is not a complete reconstruction protocol.

## Verification

See `COMPANY_ADMIN_VERIFICATION.md` for exact commands, results, browser coverage and remaining limitations.

## Manual subscriptions and POS access

1. Apply the database migrations through `202612190002_annual_subscription.sql` before deploying the updated hub or portals. The publishable app key cannot install functions.
2. In Company Admin open **Subscriptions → View subscription → Activate subscription**. Enter a plan and a start date, review the calculated one-year expiry, then save. A term starting February 29 runs through February 28 the next year. Existing terms and trials retain their dates. Use **Renew subscription** for subsequent terms. Check **Subscription history** and company activity for the saved change.
3. Ensure every live restaurant has a current term before updating its counters. Install the updated hub and POS together. Each activated counter needs the internet for its first successful subscription check. Existing demo and unbound legacy workspaces have no restaurant subscription identity.
4. Each counter verifies its own restaurant every 30 seconds. After verification it can sign in offline through the last covered date in India. A consecutive renewal extends offline access once downloaded. A gap requires returning online during the new term. Expiry clears POS sessions and prevents new POS commands. It preserves shifts, orders, delivery and the Owner Portal. After renewal, reconnect the counter and sign in again.
5. Use **Stop subscription** to suspend all branches. Enter a reason and confirm. Connected hubs check every 30 seconds. Offline hubs enforce the stop after reconnecting or block access at the locally verified expiry, whichever comes first. **Resume subscription** restores the original schedule. It does not extend coverage. Resume before adding another term. Both changes appear in the audit log.
6. The Owner header, POS login and POS footer show the inclusive last day of uninterrupted coverage. Owners see a dismissible reminder for the selected restaurant from 30 days remaining through expiry. The seven-day Company Admin directory filter is separate.

Hub logs record subscription state changes, cloud failure and recovery. For an unknown state check the connection, installed POS setup URL, public key and migration. For a clock warning correct the PC time and reconnect. Offline enforcement relies on the PC clock and saved local state. A disconnected counter cannot receive changes until it reconnects.

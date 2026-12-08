# Company Admin verification — 22 October 2026

## Completed automated checks

| Command (repository root) | Result |
| --- | --- |
| `pnpm.cmd install --offline --lockfile-only` | Passed; added the app importer using cached compatible dependencies. No unrelated package upgrades requested. |
| `pnpm.cmd --filter @dinedesk/company-admin typecheck` | Passed. |
| `pnpm.cmd --filter @dinedesk/company-admin test` | Passed: 24 tests in 2 files. |
| `pnpm.cmd --filter @dinedesk/company-admin build` | Passed: TypeScript and Vite production output in `apps/company-admin/dist`. |
| `pnpm.cmd typecheck` | Passed, including Company Admin and existing POS/hub/shared source. |
| `pnpm.cmd typecheck:waiter` | Passed. |
| `pnpm.cmd test` | Passed: 115 tests in 16 files, including 24 Company Admin tests and existing domain, waiter, hub, pairing, local HTTPS, printing workflow, migration/adoption and Windows-installation regression tests. |
| `pnpm.cmd build` | Passed: existing POS production bundle. |
| `node scripts/verify-company-admin.mjs` | Passed against the standalone production build using an isolated headless Chrome profile. |

The initial app-local build/test attempts hit sandbox filesystem restrictions while esbuild resolved parent directories. They passed when rerun with approved execution outside that sandbox. The first browser run found duplicate React resolution from hoisted dependencies; `resolve.dedupe` corrected it and subsequent full UI runs passed. The acceptance script was also corrected to wait for completed customer navigation rather than review text already present in the onboarding wizard.

## Company Admin regression coverage

- Central role-route matrix across all six roles, direct and nested routes, and unknown-route rejection.
- Service action denial when bypassing frontend controls; analyst aggregate-only projection and support data restrictions.
- Restaurant-scoped reads and edits, cross-restaurant branch/device/owner/ticket/access rejection, and atomic failure.
- Branch-code uniqueness within one restaurant, reuse across independent restaurants.
- Last active owner and last active Super Admin protection; dedicated audited mock owner transfer.
- Invitation draft creation, simulated expiry/cancellation/resend, with no delivery.
- Duplicate primary hub prevention at request and redemption, additional terminals, same-branch replacement, expiry at the boundary, one-use redemption and revocation.
- Invalid forms at schema/service boundaries, idempotent concurrent onboarding, resumable browser drafts.
- Invalid/outdated/cross-tenant stored payload recovery; one-shot mock request failures; storage write failure rollback.
- Subscription usage-limit rejection and valid assignment history.

## Browser acceptance coverage

The script serves only the built Company Admin artifact on an ephemeral loopback port, creates a new browser profile and never starts or contacts the restaurant hub. It exercises actual form controls and route transitions:

1. Five-step restaurant onboarding with a fictional owner, first branch and plan.
2. Editing the created restaurant by stable customer route.
3. Creating a second branch within that account.
4. Drafting another owner invitation.
5. Previewing and confirming a sample plan assignment and entitlements.
6. Generating and redeeming a simulated branch-bound primary hub activation.
7. Switching between the new restaurant and Juniper Table and checking for stale customer names.
8. Switching to Sales and verifying denial of the company-team route/actions.
9. Desktop (1440×1050), tablet (900×1100) and mobile (390×844) rendering, page-overflow check and uncaught-runtime-exception monitoring.

Screenshots: `artifacts/company-admin-overview.png`, `artifacts/company-admin-tablet.png`, `artifacts/company-admin-mobile.png`. Desktop and mobile screenshots were visually inspected. Generated browser profiles are ignored under `apps/company-admin/.browser-qa/` and contain fictional demo state only.

## Not verified or implemented

- No deployed hosting endpoint, real Supabase Auth/RLS/server endpoints, employee sessions, invitation delivery/acceptance, payment provider or tax invoices.
- No real device activation, hub communication, remote SQLite access, production tenant isolation or immutable audit enforcement.
- Not a complete accessibility audit, screen-reader validation, exhaustive keyboard test, cross-browser/device matrix, multi-tab concurrency test, load test or exhaustive UI walkthrough of every confirmation/error state. Radix provides the dialog focus/keyboard primitive; forms have labels and validation, but that is not a substitute for an accessibility audit.
- Existing installer/Electron artifacts, Android APK and physical printers were not rebuilt or manually retested for this frontend change. Existing relevant automated tests and POS build passed; these do not prove hardware or installed deployment behaviour.
- Browser draft resume, last-owner/admin protection, all role permutations and activation race/expiry cases were tested at the domain/schema level; only the listed acceptance flows were exercised through the browser.

All permission enforcement and auditing here is demonstrative and client-editable. No production-security or bug-free claim is made. See [architecture and integration contract](COMPANY_ADMIN.md) for the backend safeguards still required.

# Staff policy verification for DineDesk 0.2.9

Verification date: 20 November 2026. All mutable runtime checks used disposable SQLite files, in-memory databases, fictional accounts or isolated child processes. The existing installed service, restaurant database and hosted Supabase were not changed or stopped.

## Implemented paths

Owner Portal provides branch selection, personal Manager/Cashier/Waiter accounts, permission overrides, hashed PIN resets, disable/enable, explicit initial policy adoption, branch acknowledgement, policy audit and received exception filters. POS provides branch owner authorization, approvals, exact-action execution and exception forms. Waiter provides personal account IDs and cancellation requests/execution. The hub resolves applied authority and does not accept actor, permission or approval claims from request payloads.

New PostgreSQL migration: `202611200003_staff_policy.sql`. It separates restaurant-owner authority from Company Admin, restricts policy/events/history reads with RLS, delivers snapshots through activated device credentials, and issues one-use branch-bound owner grants. SQL isolation acceptance lives in `supabase/tests/staff_policy.sql`; it has not been executed in this environment.

SQLite applies additive tables and append-only exception triggers. Sensitive execution, approval consumption, adjustment tickets, printer jobs, exception events and command receipts commit together. Approval requests and decisions are auditable. Order versions are hashes of affected order/invoice state and policy; unrelated print updates do not invalidate them. Audit sync carries policy, approval-related exception events and exceptions, not a full sales replica.

## Verification table

| Category | Check | Result and scope |
|---|---|---|
| Automated | Full Vitest suite | **148 tests passed across 23 files**, `pnpm.cmd exec vitest run --maxWorkers=2`. Includes original billing, printing, activation, waiter, report and installation regression suites. |
| Automated | Feature tests after final request-visibility restriction | **17 passed**, `tests/staff-policy.test.ts` and `tests/staff-delivery.test.ts`. |
| Automated | Root, waiter and Company Admin TypeScript | Passed `pnpm.cmd typecheck`, `pnpm.cmd typecheck:waiter`, `pnpm.cmd --filter @dinedesk/company-admin typecheck`. |
| Automated | Discount examples | ₹80 permitted on ₹2,000; ₹150 requires approval; ₹25 permitted and ₹26 requires approval on ₹500. Integer-paise lower caps, cumulative discounts and split allocation tested. |
| Automated | Approval integrity | Self-approval, altered amounts, stale order versions, policy rollback and downgrade tested. Printing revisions do not invalidate food/order approval. |
| Automated | Sent cancellation | Two fictional biryanis → request one; pending request leaves state unchanged; approval preserves original KOT and creates exactly one job per destination; retry produces no duplicates. Unsent additions remain unsent. |
| Automated | Paid cancellation and refund | Paid-food credit leaves invoice lines, original total and payment unchanged, with two cancellation jobs and no automatic refund. Cashier denied refund; owner reversal is idempotent; UPI reversal remains `recorded / not-requested`, without provider confirmation. |
| Automated | Disable and historical identity | Applied disable rejects an existing identity and queued waiter submission. Historical waiter identity retained. Applied role downgrade removes billing authority; browser-compatible PBKDF2 reset authenticates. |
| Automated | Restart without cloud | Applied policy and credential persistence, offline staff login, KOT, cashier invoice/payment and cash declaration tested on a disposable reopened database. Existing waiter restart/recovery tests also pass. |
| Automated | Separate sensitive grants | Reprint authority does not grant drawer, price or closed-shift authority; manager denied credential administration and owner impersonation. SQLite exception UPDATE/DELETE triggers reject mutation. |
| Real local integration | Activated-device exchange over HTTP | Passed against a real local HTTP fixture service and real hub/SQLite: public-key exchange, apply-before-ack, one-use code consumption, old-policy retention during outage, session disable after apply, event deduplication and offline restart. The fixture is not Supabase/PostgreSQL. |
| Real Windows integration | DPAPI activation secret round-trip | Passed outside the sandbox using Windows cryptography. |
| Real Windows integration | Installer read-only preflight | Passed x86→x64 PowerShell/CIM checks and isolated OS-command installer doubles. No installed service was replaced or stopped. |
| Real packaged Windows integration | Actual installer extraction and isolated runtime | `node scripts/verify-staff-installer.mjs` passed. Embedded renderer, Electron, hub, service host and staff manifest match the final source/build. Extracted `node.exe` ran the embedded hub against a new test database: health/version/PID, offline Manager login and denial of owner authority on an unactivated PC passed. The script stopped only its own fixture child. |
| Real SQLite integration | Migration preview | Created `artifacts/staff-policy-preview-20261120.db`, a new empty disposable database. Confirmed five policy/credential/delivery tables and no applied policy or business revision. Source-copy preview is implemented with the SQLite backup API; the guide gives an explicit disposable-source command. |
| Build | Owner Portal production bundle | `pnpm.cmd --filter @dinedesk/company-admin build` passed. No web deployment performed. |
| Build | Android standalone release | Built Waiter 0.2.2. `aapt dump badging` confirms package `in.dinedesk.waiter`, versionName 0.2.2, versionCode 4. This is artifact inspection, not phone acceptance. |
| Build | Windows unsigned NSIS | Built POS/hub 0.2.9 with `package:win:unsigned`; final artifact inspection is recorded below. No installation performed. |
| Still needed | PostgreSQL migration and RLS/API isolation | Supabase CLI, PostgreSQL and Docker were unavailable. Run `supabase/tests/staff_policy.sql`, onboarding and activation SQL tests in the disposable stack described in the Windows guide. Confirm owner A cannot SELECT or mutate restaurant B staff/events/history, same-named Beach Road branches stay isolated, and Company Admin cannot acquire owner grants. |
| Still needed | Owner invitation and returning owner against real Supabase | Existing source paths retained; recovery/onboarding unit tests pass. Real signup/email confirmation, invitation acceptance, returning-owner login, RLS queries and one-use grant RPCs require the isolated Supabase stack. |
| Still needed | Owner Portal delivery against real Supabase | Confirm draft/adopt/pending/applied states against actual PostgreSQL RPCs and an activated Windows hub, including a disconnected disable and reconnect. UI labels alone do not verify enforcement. |
| Still needed | Android device and LAN | Install the new APK on a test phone; personal login, QR/TLS trust, cancellation request/approval/execution, disabled open app and queued draft rejection, background recovery, disconnected internet with LAN available. Existing pairing credentials and drafts must remain after update. |
| Still needed | Fresh Windows VM and installed-service upgrade | Run installer/upgrade in a disposable VM, verify operator ACLs, existing config and DPAPI identity, printer setup, service recovery and offline cashier/waiter use after restart. Packaged child-process tests do not replace a real installation test. |
| Still needed | Physical kitchen/counter printing | Two biryanis → approved cancellation of one; check one labelled cancellation slip at each device, original KOT retained, counter-only bill and independent destination retry with one printer unplugged. No paper output is claimed verified. |
| Outside implemented adapters | Provider money return and physical drawer opening | No refund-provider or drawer hardware driver is added. Refunds and drawer actions are records/requests only; no provider return or physical opening is reported successful. |

## Artifacts

- Windows: `release/DineDesk POS Setup 0.2.9.exe`, unsigned NSIS installer, 125,234,053 bytes. SHA-256: `ced55b5120ac2b10514b0dbb86af9dcf1c7d3cabb2a77243610b2f77d044d8dd`. `Get-AuthenticodeSignature` returned `NotSigned`. Normal packaging failed extracting signing-tool symlinks; unsigned packaging skips executable resource editing. Explorer metadata may retain Electron defaults; use package version, hash and hub health version.
- Android: `artifacts/DineDesk-Waiter-0.2.2.apk`, also copied to the existing `artifacts/DineDesk-Waiter.apk` delivery path. SHA-256: `9cba8a11050a0aab5946394476cff33e6a04184bffe7107659ad2712fd57c88e`.
- Android signing follows the repository's existing internal development-key release configuration, allowing updates of previous internal builds signed with that identity. Production distribution needs the established private release-signing process.
- Web: `apps/company-admin/dist/`, built but not deployed.
- Embedded Windows source fingerprints: `resources/hub/staff-policy-build.json` and the existing `printing-build.json`.

`node scripts/verify-staff-installer.mjs` was run after final packaging. It extracted the actual installer, compared embedded files with final source fingerprints, checked POS screen markers and started only an isolated packaged hub fixture. Results are saved under `artifacts/printing-installer-inspection-0.2.9/staff-result.json` and the adjacent `result.json`. It did not install or operate the existing service.

## Acceptance work still required before restaurant rollout

Use two fictional restaurants, each with a Beach Road branch, and an MVP branch. Execute the SQL checks before UI acceptance. Then follow [the Windows walkthrough](OWNER_STAFF_WINDOWS.md) and [permission matrix](STAFF_PERMISSION_MATRIX.md). Close and declare an existing legacy shift before adopting personal roles, and open the next shift under the personal cashier.

Do not treat a rendered permission, queued job, recorded refund, successful build, test double, missing received data, or extracted installer as evidence of database isolation, physical delivery or provider money return. Each has a separate row above.

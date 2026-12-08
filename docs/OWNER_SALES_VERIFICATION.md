# Sales report verification record

See [owner walkthrough, formulas and migration preview](OWNER_SALES_REPORTS.md). Evidence is generated under `artifacts/owner-sales/` using only fictional, disposable data. Physical and hosted acceptance remains in the cumulative pilot checklist, P24–P28.

Executed for this change: **171 tests passed in 27 Vitest files**, root and Owner Portal TypeScript checks passed, and the Owner Portal **0.1.1** production build passed. All **9 disposable PostgreSQL SQL test files** passed, including migrations/RLS and the Sales report checks. The additional SQLite-to-PostgreSQL financial scenario, reconciliation API, retry, paginated CSV and independent totals checks passed. The actual React component passed Today/custom/branch/month, CSV download, stale coverage and 390px layout checks against that database. Authentication in the local integration/browser bridge is fictional; this is not hosted Auth/PostgREST or physical-device acceptance.

`portal-build.json` records source and production asset SHA-256 hashes. `summary.json` cross-checks those source hashes against the browser, integration and rollback-preview evidence. No Windows installer or Android APK rebuild is required by this web/report-only change.

| Already worked | Added or fixed | Verification boundary | Still pending |
|---|---|---|---|
| Synced order/invoice/payment/credit/refund bundles and stable IDs | Read-only owner sales views/RPC on the same ledger; no second database | Actual SQLite exporter/outbox → activated-device ingest RPC → PostgreSQL query; literal independent oracle | Real hosted Auth/PostgREST |
| POS report gross/discount/net/tax formulas and CSV quoting | Owner sales summary, dynamic tender breakdown, daily/monthly/yearly buckets, branch comparison, paginated bills/adjustments, complete CSV | SQL/RLS integration, API/CSV parsing, unit tests, unchanged POS regressions | Physical hosted owner workflow and representative load |
| Original business dates, timezone/cutoff, historical price/tax snapshots | Per-branch presets; stored dates take precedence; inferred/unusable dates disclosed; missing calendar withheld | Late upload, year/month/cutoff/DST cases; source menu price intentionally differs from invoices | Staging business-calendar transitions on actual pilot devices |
| Existing last-received/acknowledgement/pending/backfill diagnostics | Unknown never-synced branches and Partial consolidated totals; no invented online indicator | Actual report RPC before MVP first sync and after stale acknowledgement | WAN-only outage with physical PC/Android/printers |
| Existing branch reconciliation command | Reconciled report against its actual read-only API path | Original Saturday invoice, discount, tax and recorded-tender components match; guide explains separately dated credits | Full staged pilot reconciliation/sign-off |

`verification.json` records executed financial/RLS checks and manual oracle values. `browser-result.json` records the real React component checks when successfully executed, with fixture authentication rather than hosted sign-in. `migration-preview.json` records BEGIN/ROLLBACK validation. Build/tests have their own saved evidence. No test is passed merely by a displayed number or screenshot, and no provider payment/refund movement or observed paper is claimed.

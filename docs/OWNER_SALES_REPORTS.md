# Owner Portal Sales Reports

This adds **Owner Portal → Reports → Sales** over the existing `branch_business_records` ledger and `branch_business_status` diagnostics. It creates two ordinary read-only views and helper/RPC functions, with no reporting tables, copied sales database, POS write path or new sync stream. The older POS `report_snapshots` API is retained unchanged; it is not added to the new ledger totals.

## Owner walkthrough

1. Sign in through the existing Owner Portal and select your restaurant. Open **Reports → Sales**. It starts on **Today**, with **All branches** selected.
2. Choose **Yesterday**, **This month**, **This year**, or **Custom dates**. Custom dates include both endpoints. Choose one authorized branch or All branches; choose Daily, Monthly or Yearly grouping. Each branch's date window/timezone appears in its comparison card. Current month/year are full calendar periods, matching the existing report presets; future empty buckets do not create sales.
3. Read the three sections separately: **Sales**, **Collections**, **Activity**. Tap an amount or bill count to inspect its bills, discounts or adjustment evidence. The Evidence selector and Previous/Next controls filter and page the backend drill-down; filtering evidence does not change the financial summary.
4. Check branch coverage before relying on an all-branch total. **Partial received total** means at least one selected branch has incomplete coverage. A branch with no received data has **Unknown** amounts, not ₹0. A missing business calendar is labelled unavailable and its amounts are withheld until configuration is received. No client health ping is used as an online indicator. Last business data received is the successful cloud commit time; last delivery contact does not assert that the hub received a particular HTTP response.
5. Use **Export CSV** for the complete report under the same restaurant, branch, date and grouping filters. It includes summary, branch coverage, payment methods, period buckets and every page of source evidence, regardless of the display-only Evidence selector. If records or business-date windows changed since the displayed report, the screen refreshes and asks you to export again. If business records change during export, the download is cancelled with a refresh/retry message. Access is checked again for every page.

The report refreshes about every 30 seconds and on window focus/reconnect. Refresh is available explicitly. Network/auth/query errors display an error instead of invented totals. Restaurant/branch labels and tender methods come from the authorized directory, received configuration and payment records.

## Dates and formulas

Amounts are calculated in **integer paise** from issued invoice snapshots. Display currency is the existing DineDesk INR/paise convention. Menu changes never recalculate old invoice prices, discounts or tax.

For each branch, a stored `businessDate` takes precedence over every timestamp. Upload/receipt time is never used to assign sales or collections to a day. For legacy entries lacking that field, the original transaction timestamp is converted using the received branch timezone and business-day cutoff; the date is the preceding local calendar day when the local time is before the cutoff. These inferred financial dates are disclosed as incomplete coverage because a later timezone change cannot reconstruct a missing original calendar with certainty. Invalid dates are flagged and excluded, rather than assigned today's date. The existing hub default calendar applies only when a received configuration omits optional calendar fields; an entirely unreceived configuration is not presented as known.

Today/Yesterday/current month/current year are anchored separately in each branch's configured business calendar. Around midnight or New Year, branches can have different current business dates or years; the branch cards disclose their exact windows. Grouping uses original business date, not upload date. An offline Saturday invoice uploaded Monday therefore remains a Saturday sale. A Sunday refund or Monday credit has its own original event business date.

Legacy timestamps without an explicit timezone offset are withheld and flagged rather than interpreted in the cloud database's session timezone.

| Metric | Formula and scope |
|---|---|
| Gross sales | Sum original gross on non-void issued invoices dated in the selected branch window. Use captured invoice gross, otherwise rounded sum of captured line gross/rate × quantity |
| Discounts | Sum captured invoice discount, otherwise original gross minus original invoice subtotal. Do not add the order discount again; its allocation is already in invoice lines |
| Net sales | Original invoice subtotals minus separately recorded credit-note net amounts dated in the window |
| Tax | Original invoice tax minus credit-note tax dated in the window |
| Charges | Captured invoice charges minus credit-note charges dated in the window; no new charge-setting engine is introduced |
| Final billed | Original invoice totals minus credit-note net + tax + charges dated in the window. Net sales + tax + charges equals final billed for the supported snapshots |
| Bill count | Number of non-void issued invoice IDs in the window, scoped by branch. Each guest invoice counts once; the original order is not another bill |
| Recorded collections | Successful recorded payments dated in the window, by method. Pending/unknown/failed records are disclosed separately. Legacy mock/simulated collections are excluded from this figure and disclosed separately |
| Refunds | Separate refund records dated in the window, linked to their original payment method. They do not subtract sales a second time or prove provider money was returned |
| Unpaid on selected bills | For invoices issued in the window: sum `max(original billed − all received credit notes − all successful recorded nonsimulated payments, 0)`. This is the **latest known balance on that bill cohort**, not a historical balance frozen at the period's closing date. A refund does not silently reopen an invoice |

Sales, collections and unpaid balances answer different questions. A later collection can appear without a new bill that day. A credit without a new invoice can make that day's net sales/final billed negative while bill count remains zero. Credits and refunds are separate business records and need not have identical dates or amounts. Do not force billed minus collections to equal unpaid when corrections/refunds/overpayments cross periods.

Provider settlement is **unconfirmed by these reporting records**. A manually recorded UPI/card/Pluxee tender or a `recorded` / `not-requested` refund is not provider confirmation. Enabling a tender does not add an integration. Method rows are a union of received enabled tenders and actual historical payment methods, rather than a hardcoded four-row list.

Orders, KOTs, cancellation tickets, print outcomes/reprints, approvals, transport receipts and audit rows are **not additional revenue**. KOT cancellation quantities and audit evidence are available in drill-down but carry no extra sales amount. Refund and credit rows each use their own canonical record once. An audit description of the same correction is evidence, not a second financial adjustment.

## Coverage and reconciliation

Coverage reuses the hub's received data timestamp, delivery contact, pending count, invalid count and backfill flag. Last business data received and last successful delivery contact are displayed independently. Missing data/configuration, pending or unknown backlog, invalid/unknown error status, unfinished backfill, stale acknowledgement (over the existing 30-second diagnostic threshold), unusable dates and inferred legacy financial calendars make coverage incomplete. These are received-data diagnostics, not a guarantee that no later local write exists.

Known branch contributions remain visible when another branch is missing, with the consolidated total labelled Partial. If all selected branches lack reportable data, totals are Unknown. A known branch with current coverage and no bills in the selected window can legitimately show zero.

Use the existing branch command from [the offline Windows guide](OFFLINE_SYNC_WINDOWS.md) to compare local/cloud IDs, versions, original invoice totals, tax, discounts, recorded tenders and refunds. On a date without credits/voids/simulation, those raw components match the Sales report directly. For dates with credit notes, reconcile **original invoice totals from the tool minus separately dated credit totals** to final billed, and deduct credit net/tax/charges from the corresponding Sales metrics. Do not subtract a refund from billed again. The integration test exercises the actual `/v1/sync/reconcile?date=…` API path used by that command, including original Saturday invoice totals of 147000 paise at Beach Road. Restoring an older backup can still require support/newer consistent local data; queue length zero is not a reconciliation result.

## CSV contract

CSV uses the existing report CSV writer, with quoted fields, UTF-8 BOM, escaped quotes/newlines and spreadsheet-formula protection for text. Negative numeric credit amounts remain numeric. Summary includes exact paise and rupees; branch/period/detail monetary columns explicitly end in `_paise`. `Unknown` represents missing coverage, never zero. Metadata includes restaurant UUID/name, preset, grouping, reference time, coverage and source fingerprint; branch rows include exact date windows/timezone and receipt/contact timestamps. The reference time anchors period presets; it does not claim a historical point-in-time database restore.

Every page calls the same read-only RPC with the same scope/calendar parameters. A fingerprint over the selected source record IDs/versions/hashes detects changed business data; export aborts instead of blending different sales versions. Replayed sync acknowledgements do not manufacture a new financial row. Exports contain business reporting fields only, not staff credentials, device secrets, owner passwords or spool payloads.

## Permissions and implementation

`owner_sales_report` is a `STABLE SECURITY INVOKER` RPC. It requires the caller's verified owner membership, validates selected branch ownership within that restaurant and relies on existing ledger RLS as an additional boundary. Owner membership grants the owner's own branches; a branch assignment to ordinary staff or Company Admin onboarding rights does not grant this Owner Portal report. Direct normalized views also apply verified-owner checks and underlying RLS. Anonymous, foreign-owner, cross-restaurant branch, assigned-staff, Company Admin and unverified-owner requests are denied in automated API/database tests. UI dropdowns are convenience, not authority.

The migration uses forward-only definitions in `202611220001_owner_sales_reports.sql`. Existing migrations, local sales, printing, KOTs, staff policy, refunds and sync delivery are not rewritten. Report queries/exports do not write the ledger or update the last-sync timestamp.

## Preview and rollout

From the repository root, with the existing Windows x64 development dependencies and **disposable** PostgreSQL runtime:

```powershell
& .\artifacts\postgres-runtime\pgsql\bin\pg_ctl.exe -D .\artifacts\postgres-runtime\cluster -l .\artifacts\postgres-runtime\cluster.log -o '-h 127.0.0.1 -p 55539' -w start
node scripts/preview-owner-sales-migration.mjs
pnpm.cmd exec tsx scripts/verify-owner-sales.ts
pnpm.cmd exec tsx scripts/verify-owner-sales-browser.ts
pnpm.cmd typecheck
pnpm.cmd --filter @dinedesk/company-admin typecheck
pnpm.cmd exec vitest run --maxWorkers=2
pnpm.cmd --filter @dinedesk/company-admin exec vite build --configLoader runner
& .\artifacts\postgres-runtime\pgsql\bin\pg_ctl.exe -D .\artifacts\postgres-runtime\cluster -m fast -w stop
```

The exact dry-run command is **`node scripts/preview-owner-sales-migration.mjs`**. It creates a new loopback-only `dinedesk_sales_preview_*_test` database, applies prerequisite migrations, validates the Sales migration inside `BEGIN/ROLLBACK`, and confirms the report function is absent after rollback. No hosted URL is accepted by that script. `verify-owner-sales.ts` creates another fresh disposable database via the existing migration/RLS runner and uses fictional SQLite hubs; `verify-owner-sales-browser.ts` reads that test database with fixture authentication.

Rollout, through the separately approved release process: **forward cloud migration → Owner Portal web build → confirm branch delivery/coverage → reconcile and pilot acceptance**. No deployment or hosted migration push was performed. Existing hub/POS **0.2.11** and waiter **0.2.4** remain compatible and need no new EXE/APK for this report. Branches still on a pre-business-sync hub must adopt the already documented 0.2.11 sync upgrade; unreceived legacy `report_snapshots` are not invented into new report figures.

## Independent fictional oracle and verification boundaries

The test fixture is in `tests/fixtures/owner-sales.ts`; expected amounts are literal hand calculations, independent of the report query. It uses Beach Road and MVP in one restaurant, plus another restaurant's Beach Road. Current menu price and tax settings deliberately differ from captured invoice rates/tax. An unpaid bill, split guest bills, mixed Cash/UPI, discount, partial UPI refund, separate credit, cancelled KOT, reprint, year rollover and Saturday sale received Monday all enter through the actual SQLite exporter/outbox and activated-device ingest RPC.

| Period | Gross | Discount | Net after credit | Tax | Final billed | Bills | Recorded collections | Refunds | Unpaid cohort |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Saturday 14 Nov 2026 | ₹1,700 | ₹100 | ₹1,600 | ₹80 | ₹1,680 | 3 | ₹1,155 | ₹0 | ₹525 |
| Sunday 15 Nov | ₹300 | ₹0 | ₹300 | ₹15 | ₹315 | 2 | ₹315 | ₹100 | ₹0 |
| Monday 16 Nov | ₹0 | ₹0 | −₹105 | ₹0 | −₹105 | 0 | ₹0 | ₹0 | ₹0 |
| November 2026 | ₹2,000 | ₹100 | ₹1,795 | ₹95 | ₹1,890 | 5 | ₹1,470 | ₹100 | ₹525 |
| Calendar 2026 | ₹2,200 | ₹100 | ₹1,995 | ₹105 | ₹2,100 | 6 | ₹1,680 | ₹100 | ₹525 |
| Calendar 2025 | ₹100 | ₹0 | ₹100 | ₹5 | ₹105 | 1 | ₹105 | ₹0 | ₹0 |

November payment oracle: Cash ₹557.50; UPI ₹702.50; Card ₹210; enabled Pluxee ₹0; UPI refund ₹100 separately. The two split bills total ₹315, not ₹630. Audit/reprint/cancellation evidence adds no revenue. The Monday ₹105 credit and Sunday ₹100 refund deliberately demonstrate separate sales/collection timing and amounts.

Actual executed results are recorded in `artifacts/owner-sales/verification.json`, `browser-result.json`, `migration-preview.json` and the saved test/build evidence. Real disposable PostgreSQL functions/RLS, SQLite sync, report API/CSV and existing branch reconciliation are separate from mocked/unit boundaries. Browser tests render the actual React report component against the real SQL query with fixture authentication; they do not verify hosted Supabase login or the full hosted Owner Portal navigation/authentication flow. Physical/native/hosted checks are appended to the single [pilot acceptance checklist](PILOT_ACCEPTANCE_CHECKLIST.md) as **Pending manual test**. No UI screenshot alone is evidence that a financial calculation, provider transfer or printer output succeeded.


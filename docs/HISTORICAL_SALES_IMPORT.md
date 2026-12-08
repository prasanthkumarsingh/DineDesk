# Historical sales imports

In Company Admin, open **Data Imports → Import historical sales**, choose a restaurant and branch, and download an Excel or Word template. Enter the data using the labels from the template. Word accepts one regular table immediately below each label. The required tables are **Menu**, **Orders**, **Lines**, **Bills** and **Payments**. **Daily** is optional. When provided, it must cover the dates represented by the detail tables and reconcile to the underlying records.

Use text for IDs, rupees for amounts, ISO business dates, and local timestamps in `YYYY-MM-DD HH:MM` or `YYYY-MM-DD HH:MM:SS`. Desktop Excel date and datetime cells are also accepted. Historical receipts must be closed and paid. Each order subtotal is checked against its line totals, and each bill is checked against its payments. The original order and bill business dates are retained. Payment dates come from the local payment timestamps, as in the sample workbook.

The preview shows the selected branch, date span, historical menu, counts and financial totals. Review it and confirm the branch to save. The import reference links the saved batch to its administrator, timestamp, restaurant and branch. Exact retries return the original receipt. Identical normalized sales are also blocked if selected for a second branch in the same restaurant. Historical menu IDs can be reused in later imports when every menu field matches.

Live POS data and imported data have separate storage. Reports include the imported sales and mark the historical bill and collection entries. Select the imported branch and its dates in **Reports → Sales**. A branch with imported records and no POS delivery can still show the imported totals. Its coverage notices describe the missing POS data.

## Access

A verified `company_staff` administrator needs a row in `company_restaurant_sales_grants` for the restaurant and a row in `historical_sales_branch_grants` for each authorized branch. The latter references the branch's ID. These grants are provisioned by a database administrator. The import API checks both grants and the branch-to-restaurant relationship on preview and confirmation.

## Verification

Use the synthetic workbook `DineDesk_Six_Months.xlsx` and a fresh disposable PostgreSQL database with the repository migrations applied. Set `DINEDESK_TEST_DATABASE` to its `dinedesk_*_test` name and `DINEDESK_TEST_PG_PORT` to its local port. Set `DINEDESK_TEST_PSQL` and `DINEDESK_TEST_BROWSER` if the defaults in the verifier do not match your tools.

Run `pnpm exec tsx scripts/verify-historical-sales.ts DineDesk_Six_Months.xlsx`. The verifier parses Excel and Word in Chromium and exercises the PostgreSQL import and report functions as separate authenticated test users.

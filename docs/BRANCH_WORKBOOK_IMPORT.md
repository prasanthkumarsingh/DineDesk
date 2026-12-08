# Import a branch workbook

In Company Admin, go to **Data Imports → Import branch workbook**. Download the blank template. Choose the restaurant and branch using the IDs shown in the selectors, upload the workbook, review both parts, and confirm the branch. Use the six-month test workbook only with a disposable branch.

| Sheet | What to enter |
| --- | --- |
| Branch | One row with the display name to use at the counter. The selected branch ID determines the destination. |
| Categories | Each category name. Assign any new category to at least one item. |
| Menu Setup | Stable item code, name, listed category, rupee price and Yes or No for availability. Existing codes update the matching items. |
| Sections | Floor section names. |
| Tables | Stable table code, table name, section and seats from 1 to 999. Existing codes update the matching tables. |
| Menu, Orders, Lines, Bills, Payments | Optional historical sales. Leave all five sheets blank for setup only. Use the names and prices from the original sales on Lines. |
| Daily | Optional cross-check for historical sales. Remove this sheet or leave it blank if unused. |

Keep IDs as text and retain the headers. Items and tables omitted from the workbook are retained. Existing dishes keep their station, variants, modifiers, and per-channel overrides. New dishes start at the Kitchen station with a Regular variant. The existing historical-only Excel and Word import remains available on the same page.

The counter needs to have sent its current floor and menu before the first setup import. The restaurant owner can adopt the staff policy under **Staff** to enable the existing menu delivery channel. After those steps, the counter can be offline when a workbook is confirmed. Company Admin waits for acknowledgements of the saved menu and floor versions. Historical sales are available to reports as soon as confirmation succeeds. On **Reports → Sales**, select the branch and date range, then click **Open imported bill** on a historical bill to see its original items and payments.

## Branch access

A database administrator can grant a verified Company Admin access to a single branch using the user's auth ID and the branch ID.

```sql
insert into public.branch_workbook_setup_grants (user_id, branch_id)
values ('<company-admin-user-id>', '<branch-id>')
on conflict do nothing;
```

For historical sales, also grant the existing restaurant and branch permissions.

```sql
insert into public.company_restaurant_sales_grants (user_id, restaurant_id)
values ('<company-admin-user-id>', '<restaurant-id>')
on conflict do nothing;

insert into public.historical_sales_branch_grants (user_id, branch_id)
values ('<company-admin-user-id>', '<branch-id>')
on conflict do nothing;
```

## Local verification

The six-month sample derives from DineDesk_Six_Months.xlsx. The historical sheets are retained as archived in the original workbook. SKU-1 is Harbour Filter Coffee at ₹45 in Menu Setup. Original lines retain their names and prices. To regenerate the two downloadable workbooks, run `node scripts/generate-branch-workbooks.ts` using Node with TypeScript stripping.

Apply the migrations to a disposable local database and set DINEDESK_TEST_DATABASE and DINEDESK_TEST_PG_PORT. Run `node scripts/verify-historical-sales.ts apps/company-admin/public/workbooks/DineDesk_Branch_Six_Months.xlsx --branch-workbook` for the combined flow and `node scripts/verify-historical-sales.ts DineDesk_Six_Months.xlsx` for the existing historical flow. Use a fresh disposable database for each run.

For the browser acceptance flow, add `--prepare-screens` to the combined verifier command on a fresh database named `dinedesk_branch_*_test`, then run `pnpm exec tsx scripts/verify-branch-workbook-screens.ts`. This runs the Company Admin, Owner Portal and POS components against disposable PostgreSQL and SQLite through a local test sign-in transport. It uses simulated printing and writes screenshots under `artifacts/branch-workbook-screens-*`.

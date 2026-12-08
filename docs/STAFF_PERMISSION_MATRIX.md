# Owner staff permission matrix

These defaults apply after explicit owner policy adoption at one branch. Personal accounts retain independent overrides; templates are starting points, not global mutable roles. Owner authority comes from verified restaurant membership and a branch-bound one-use authorization code, not the local Manager role.

| Action | Owner across own branches | Manager at assigned branch | Cashier at assigned branch | Waiter at assigned branch | Owner delegation |
|---|---|---|---|---|---|
| Tables and orders | Allowed | Allowed | Ordinary POS ordering | Take orders | Role template |
| Correct own unsent items | Allowed | Allowed | Allowed | Allowed, own lines | Role template |
| Incremental positive KOT | Allowed | Allowed | Allowed | Allowed | Role template |
| Invoice, split guest bills, payments | Allowed | Allowed | Allowed | Blocked | Cashier/Manager role |
| Open and declare shift cash | Allowed | Allowed | Own shift | Blocked | Cashier/Manager role |
| Cash paid-in/out/drop | Allowed | Allowed | Blocked under adopted policy | Blocked | Manager role |
| Manual discount | Allowed | Requires approval | Blocked | Blocked | Blocked / approval / allowed; optional percent and paise caps |
| Owner-enabled preset percentage | Owner configures | Applied by invoicing | Applied by invoicing | Cannot invoice | Existing branch discount setting; no arbitrary cashier setting change |
| Complimentary food | Allowed | Requires approval | Blocked | Blocked | Blocked / approval / allowed |
| Cancel sent KOT food | Allowed | Requires approval | Blocked | Request correction | Blocked / approval / allowed |
| Cancel paid food and append credit | Allowed | Requires approval | Blocked | Request via branch workflow | Same cancellation permission; original payment unchanged |
| Record refund reversal | Allowed | Requires approval | Blocked | Blocked | Blocked / approval / allowed |
| Separate settled-bill credit | Allowed | Requires approval | Blocked | Blocked | Blocked / approval / allowed |
| Reprint bill or KOT | Allowed | Blocked | Blocked | Blocked | Separate reprint permission |
| No-sale drawer request | Allowed | Blocked | Blocked | Blocked | Separate drawer permission; hardware driver unavailable |
| Menu prices / unsent price override / financial settings | Allowed | Blocked | Blocked | Blocked | Separate price permission |
| Closed-shift review | Allowed | Blocked | Blocked | Blocked | Separate closed-shift permission; declaration amounts stay immutable |
| Menu availability and printer/pairing setup | Allowed | Allowed | Blocked | Blocked | Manager role |
| Reports | Allowed | Allowed | Blocked | Blocked | Separate reports permission |
| Staff policy, reset, disable | Allowed | Blocked | Blocked | Blocked | Owner only; staff cannot promote themselves |
| Approve own exception request | Blocked | Blocked | Blocked | Blocked | Never |
| Approve another person's exception | Allowed | Only explicitly allowed action, within limits | Only explicitly allowed action, within limits | Only explicitly allowed action, within limits | Implicit in allowed authority for that exact action |
| Erase audit or overwrite original settled payment | Blocked | Blocked | Blocked | Blocked | Never |
| Claim provider refund success | No provider integration | Blocked | Blocked | Blocked | Never inferred from a ledger entry |

Where the owner delegates an action to a cashier or waiter, the explicit sensitive-action permission takes precedence over its blocked template default. Existing billing-role restrictions still apply to ordinary payment collection. Percentage/rupee caps apply to manual discounts, use integer paise, and enforce the lower cap. Cumulative original-order discounts, including complimentary values, reduce remaining allowance before guest splitting.

An independently authorized approver must have the same action allowed. Cancelling prepared food as complimentary also requires complimentary authority. Approval binds the exact action payload, affected order/invoice state and applied policy version. A changed payload, order or policy requires a new approval. A printer-only revision does not change the order version.

Company Admin can onboard restaurants and activate branches. It has no automatic access to restaurant staff policy, restaurant exception events or restaurant refund authority. A Company Admin user would need a separate verified owner membership to act as an owner.

The legacy transition is documented in [the Windows guide](OWNER_STAFF_WINDOWS.md). Its retained Manager menu/reprint access is not the adopted-policy default.

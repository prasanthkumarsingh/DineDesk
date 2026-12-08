> Current shared-hub milestone: [setup and checklist](../README.md), [verification](LOCAL_HUB_VERIFICATION.md). Older browser-only persistence descriptions below are superseded.

# Feature checklist

| Capability | Status |
|---|---|
| Original desktop/tablet layout, routing, sidebar/status | Working; inspected in Electron Chromium |
| Demo staff login; open shift | Working, demo credentials only |
| 20-table map, indoor/outdoor/family, dine-in/takeaway | Working |
| 39 menu items, vegetarian marks, variants/modifiers/local SVG fallbacks | Working |
| Guest assignments, equal sharing, whole/custom-quantity split previews | Working |
| Quantity, notes, holds/releases, session movement, cancellation reasons | Working |
| Incremental station KOT and independently tracked kitchen/counter jobs | Working |
| Command IDs, revisions, atomic persistence, event/outbox recording | Working |
| SQLite offline desktop and IndexedDB browser-only persistence | Working; restart tested for SQLite |
| Locked invoice snapshots, exact paise allocation, receipt preview | Working |
| Cash, UPI, card, Pluxee, mixed tender, reference/status capture | Manual recording and mock simulation |
| Pluxee item eligibility / remaining amount | Working domain constraint; not merchant acceptance |
| Refund correction | Working local manual record; no provider reversal |
| Windows queue printing, destination retry, outcome unknown, audited reprints | Implemented in 0.2.0; paper acceptance pending |
| 80 mm KOT/receipt templates, separate route labels | Working preview; hardware pending |
| Float, cash sales/refunds, paid-in/out, drops, denomination close/variance | Working |
| Closed declaration preservation and manager review | Working demo workflow |
| Local sales/tender/state reports, active/completed orders | Working |
| Menu name/price/availability/eligibility and modifier administration | Working; new menu/category creation pending |
| Tax/discount configuration and invoice snapshots | Working illustrative tax settings |
| Supabase owner sign-in | Implemented; requires credentials; not live tested |
| Supabase tables, RLS, private storage migration and SQL assertions | Supplied; database execution not performed |
| Cloud sync retry/cursor/duplicate adapter boundaries | Partial; full durable synchronization disabled |
| Production staff auth/RBAC, tenant provisioning and audit authorization | Pending |
| Provider payment reconciliation, pending/unknown resolution, chargebacks | Pending |
| Signed/installed Windows app, tested NSIS installer | Packaging instructions supplied; install verification pending |
| Physical printer acceptance, real payment integrations, LAN waiter/KDS acceptance | Pending on-site verification |

This is a tested development starter. Commercial production readiness depends on printer hardware testing, payment integration, tenant isolation execution, operational validation and the pending controls above.

# What the owner can change without updating the apps

Use one **DineDesk POS/hub 0.2.10** installer and one **DineDesk Waiter 0.2.3, Android build 5** APK for every restaurant. Restaurant and branch identity, employees, menu and business choices are data. After this one-time upgrade, the supported changes below need no code edit, rebuild, reinstall, application restart or employee sign-out.

## Screens and timing

| Change | Exact screen | Who may edit | When it takes effect | Internet outage with LAN available |
|---|---|---|---|---|
| Staff access and sensitive-action permissions | Owner Portal → restaurant → Staff & Permissions → restaurant/branch → employee → Edit permissions | Verified restaurant owner | Branch policy commits, then hub acknowledges. Existing sessions are rechecked; desktop refreshes authority about every 2.5 seconds, waiter about every 6 seconds and on resume/reconnect. | Last applied policy stays in force. Remote changes remain Pending. No automatic exception override. |
| Send KOT, take orders, billing, shift, availability, hardware and serving rights | Same employee permission editor | Verified owner; individual branch and employee | Same delivery path. KOT sending is separate from ordering. Existing queued submissions are checked again before commit. | A revoked permission already applied at the hub remains revoked. A cloud-only change cannot disable an offline device before delivery. |
| Discount percent and rupee caps | Employee editor → Manual discounts → Allowed within limits | Verified owner | Current session sees the new allowance after policy acknowledgement and refresh. The hub immediately enforces the lower cap in paise. | Current applied limits continue. Existing order discounts count cumulatively across guest splits. |
| Restaurant display name, tax, owner-enabled preset discount, timezone, business-date cutoff, hiding unavailable items | Owner Portal → selected branch → Branch business settings | Verified owner; local business edits can also be explicitly delegated | Save business settings and prepared menu changes; apply and acknowledge atomically with policy. New invoices use current settings; issued invoices retain their snapshots. | Previously applied settings remain available. Pending remote changes wait for reconnection. |
| Enabled supported payment methods and sales channels | Same Branch business settings form | Verified owner | Cash/UPI/Card/Pluxee and supported channels are selectable data subsets. Open clients refresh, and the hub checks writes. | Existing applied selection continues. Disabling a channel prevents new sessions on that channel; accepted work and historic bills remain intact. |
| Menu names, price, category, station, active/disabled and eligibility | Branch business settings → Menu and channel availability → Edit / Add menu item → Stage item change → Save business settings | Verified owner. Local POS → Menu remains an authorized source for a person with menu-price permission. | Both POS and waiter receive the branch menu. New additions use current prices. Existing order lines, sent KOTs and issued bills retain original values. | Local authorized edits work on the LAN. Remote changes wait. Queued drafts with changed restaurant data require review. |
| Channel-specific availability | Owner Portal menu row checkboxes and Save; or POS → Menu Availability | Verified owner, or a person explicitly allowed availability control at this branch | Existing availability rows and validation are reused. Local changes are immediate; cloud changes follow commit/ack. | Local availability works. An unavailable unsent item cannot be sent by a stale or queued client. |
| Floor tables | Branch business settings → Floor tables → Stage new table / Stage removal → Save | Verified owner | Branch commits validated table data. Removing an occupied table fails the whole update with a visible error. | Last valid floor remains; normal service continues. |
| Kitchen/counter queues, station routing and printer mode | Windows POS → Settings → Printer Settings | Signed-in branch operator explicitly allowed Hardware, or verified owner authorized at this POS | Next unattempted job reads current routing. An attempted job retains its pinned queue for safe independent retry. No restart. | Works locally; no cloud connection required. A queued or simulated job is not proof of paper output. |
| Device pairing | Windows POS → Connect waiter | Operator explicitly allowed Hardware, or authorized owner | New one-use QR enrolment immediately. Device pairing does not grant a staff role. | LAN/local HTTPS works with the existing certificate. Initial setup needs the local prerequisites documented in the pairing guide. |

The staff role selector supplies a starting template. Adopted authority is the saved grant map, not the role name. For normal operational permissions, use Blocked or Allowed. Sensitive actions can require an independent approval. Staff administration and owner authorization remain owner-controlled; a local Manager name or PIN cannot create owner membership.

## Make a change safely

1. Sign into the existing Owner Portal. Select the **restaurant and branch together**, for example **Fictional Café A → Beach Road**. Another restaurant's Beach Road and the MVP branch have separate policies.
2. Edit one person or the branch business form. Menu and table edits are staged until **Save business settings and prepared menu changes**. Retain existing item/table IDs when editing. Disabling an item does not delete history.
3. Initial policy preparation stays a draft until the owner explicitly adopts it. Prepare an active personal Cashier with a PIN before adoption. Existing branches should finish the current legacy shift before transitioning to personal accounts.
4. Observe **Pending at branch**, **Applied**, or an actionable apply error. A save is not an acknowledgement. The status polls about every five seconds and stops presenting a stale heartbeat as current after thirty seconds. An offline change remains Pending even when the owner has internet.
5. Leave the POS and phone signed in. The hub re-resolves authority at every write; clients refresh the display. A stale screen cannot restore revoked rights. When editing after a change made locally at the POS, use the Owner Portal **Refresh** to load the last reported branch configuration before preparing another edit.

An invalid configuration, an older version, or a wrong branch is rejected atomically. The last valid settings and policy remain usable. Correct the reported problem and save a new version. Unrelated staff edits do not reapply an unchanged business configuration, so they do not reset a newer local choice. An explicit business save publishes a new business revision.

## Existing installations and rollout order

| Existing capability | 0.2.9 POS/hub and 0.2.2 APK build 4 | One-time upgrade benefit |
|---|---|---|
| Sensitive discount caps, approval payloads, disable/downgrade | Hub already rechecked several sensitive actions; displayed permissions and allowance could stay cached | 0.2.10 refreshes authority and allowance while open and removes remaining role gates |
| Independent KOT-send revocation/restoration | No independent configurable KOT grant or live Android authority refresh | Requires hub/POS 0.2.10 and waiter 0.2.3 build 5 |
| Local menu price/availability and printer settings | Already persisted and generally polled; some hardware endpoints still required Manager-derived authority | New releases use explicit grants and honour station routes |
| Cloud business settings, enabled tenders/channels, floor editor and actionable delivery errors | Not supported by the earlier policy schema/transport | Requires forward migration 004, updated Owner Portal and hub 0.2.10; new POS filters the choices |
| Fresh multi-restaurant setup | Existing activation stored a binding without replacing provisional SQLite IDs; fresh credentials used development defaults | 0.2.10 binds new empty hubs atomically and has no known production bootstrap PINs. Existing populated IDs are preserved through the verified binding |

Roll out only after staging acceptance:

1. Review and apply `202611200004_dynamic_branch_configuration.sql` to an isolated Supabase test database, then follow the organization's approved hosted migration process separately. No hosted migration or deployment was performed by this task.
2. Publish the updated Owner Portal through DineDesk's normal deployment process. The restaurant owner does not edit `.env`, JSON or SQL.
3. In a planned maintenance window, upgrade each branch hub and POS with **DineDesk POS Setup 0.2.10.exe**. Retain the database, activation binding, PIN hashes, TLS identity and printer configuration. Do not install over a running restaurant without the normal upgrade procedure. The running hub was not stopped here.
4. Update waiter phones with **DineDesk-Waiter-0.2.3.apk**, versionCode **5**, preserving app data and pairing. Older waiter builds can still be denied by the hub, but do not reliably reflect the new KOT grant while open.
5. Confirm the branch acknowledges its expanded policy, sign in once after the hub upgrade, then make subsequent business/permission changes without restarting or signing out.

Migration 004 preserves IDs and owner overrides, expands old defaults into explicit grants, increments policy versions and leaves old acknowledgements unchanged until the branch commits. Legacy operational access is captured once in SQLite for existing accounts. Login no longer assigns privileges from a fixed account name; a missing applied policy fails closed instead of resurrecting Manager rights.

## What remains a product or deployment decision

DineDesk owns the cloud project, trusted service endpoints, public deployment keys, supported integration identifiers and app compatibility. Installed hubs continue to read deployment configuration provisioned by DineDesk; it contains no restaurant staff policy and no owner's password. A single configured deployment serves all restaurants through membership and activated-device isolation. Changing restaurant settings never requires editing that deployment configuration.

Currency arithmetic in paise, supported provider/channel identifiers, no self-approval, append-only audit, original invoice/payment integrity, primary-hub identity and idempotent execution stay in code. Selecting a supported tender does not install a new provider integration. Fixed preparation disposition codes have free-text reasons; this feature does not download executable rules or arbitrary expressions.

There is no new refund-provider, physical drawer, arbitrary surcharge or new currency engine. Refund records do not prove provider money returned; drawer requests do not prove hardware opened. See [audit and verification evidence](DYNAMIC_CONFIGURATION_AUDIT.md) for the exact checks run and remaining desktop/Android/paper acceptance.

# Restaurant counter acceptance checklist

Use a disposable Windows test installation with a copy of existing data or an empty test branch. Keep production service, orders and payment records out of this test. Use physical cash amounts for test reconciliation only. Record the Windows device, operator account, app/hub version, display scaling, queue names, test time and result for each step.

## Install and recover

- [ ] Upgrade using the patch installer from a previously installed copy with known orders, invoices, printer mappings, staff PINs, and backups. Sign out and back into the Windows POS account. Launch from Start.
- [ ] Verify the hub service runs, Diagnostics shows its version and actual printing mode, the Windows operator can start the POS normally, and historical orders, invoices and queue settings remain readable.
- [ ] Reboot, reopen and check the same records. On the disposable system, verify the Windows service health and perform a separate restore drill from a consistent backup.
- [ ] Disconnect internet access while keeping the restaurant LAN connected. Verify local ordering still works. Restore internet. In a separate disposable interruption test, stop the test hub, verify unavailable status and no false confirmation, then restart the test hub.
- [ ] Pair a real Android waiter device from **Connect waiter**. Enter items from the phone and check that the same table and accepted KOT appear on POS. Exercise a simultaneous POS edit and confirm any conflict is visible and no accepted edit is silently replaced.

## Counter and money

- [ ] Sign in with normal staff. Open a shift with known cash float. Find T01 by search, open it, switch away and return. Confirm there is one order for T01 and unsent items remain.
- [ ] Send **2 Tea**, including a note if desired. Click Send KOT twice. Confirm one kitchen job and one counter job with 2 Tea. Add **1 Dosa** and send again. Confirm one new job per destination with only 1 Dosa.
- [ ] Choose **Bill & pay**, issue the whole-table invoice, then click **Print customer bill** twice. Confirm one billing-counter bill with all three items, no extra KOT, no new payment and an unpaid balance. Previewing a receipt should leave the queue unchanged.
- [ ] Record part in Cash with excess cash received, verify change, then record the rest in UPI with an external reference. Confirm each payment appears once, the outstanding balance reaches zero, and the invoice remains available in Orders.
- [ ] On a separate order, split a shared item between guests and then test a quantity-based split. Check original quantities and paise totals, including discount and tax. Pay one guest and check the others remain outstanding.
- [ ] On a separate order, reduce an already sent quantity with a cancellation reason; send the adjustment and compare it with the original KOT. Transfer the table and check the original order and KOT identities and audit entry.
- [ ] Sign in as ordinary staff and check that audited reprint and refund require Manager. As Manager, record an authorized test refund with a reason and verify it links to the original tender. Reprint with a reason after checking the queue and confirm the REPRINT label.
- [ ] Close the shift with denominations. Verify expected float plus successful cash sales less cash refunds, adjusted by cash movements. UPI/card/Pluxee should not add to drawer cash. Verify variance and that an open order can be resumed in the next shift.

## Menu, status and hardware

- [ ] Under Menu Availability, switch **All** off, then turn only **Takeaway** on in **Show all channels**. All should read **Mixed**, and other channels should remain off. Switch All on and verify the change on another connected client. Verify scheduling in the original channel tabs.
- [ ] Verify Swiggy and Zomato order feeds show **Not connected** and manual entry is labelled. Verify manual UPI, card and Pluxee entries remain distinct from provider verification.
- [ ] In Printer Settings, refresh under the hub service identity. Confirm the exact Windows kitchen and billing queues, print one labelled slip per destination, and verify physical paper, width, cutter and notes. Configure 58/80 mm in the Windows driver.
- [ ] Run the exact Tea/Dosa counter sequence above in Physical Printing with the actual drivers. A Windows submission in the POS queue is one observation. Record paper separately.
- [ ] Interrupt only the counter printer. For a known pre-submission failure, restore it and confirm the kitchen succeeds once and only the counter retries. If Windows already accepted the job, inspect Windows queues for eventual paper. For **outcome unknown**, verify nothing automatically retries and use an audited reprint only after checking paper and the spooler.
- [ ] Check Tables, Orders, bill and payment dialogs at 1366×768 and 1920×1080, including the actual Windows scaling used at the counter. Check keyboard focus and scrolling to the final action.

## Development and verification commands

Run from the repository root with Windows x64 Node 24.15.0 and the existing dependencies. Run the CIM tests from a shell with access to Windows service metadata. The Electron verifier creates a new isolated data directory every run.

```powershell
$env:HUB_DATA_DIR = Join-Path $env:TEMP 'dinedesk-pos-acceptance-only'
$env:HUB_PORT = '14310'
pnpm.cmd dev:hub
```

In a second PowerShell window:

```powershell
$env:HUB_DATA_DIR = Join-Path $env:TEMP 'dinedesk-pos-acceptance-only'
$env:HUB_PORT = '14310'
pnpm.cmd dev:pos
```

Use separate development shells and configure a disposable hub data directory if reproducing cashier mutations. The all-in-one verifier below isolates its own database without attaching to either development or restaurant service.

```powershell
pnpm.cmd typecheck
pnpm.cmd typecheck:waiter
pnpm.cmd test
pnpm.cmd build
pnpm.cmd build:electron
node scripts/verify-windows-desktop.mjs
pnpm.cmd package:win --config.win.signAndEditExecutable=false
node scripts/verify-printing-installer.mjs
node scripts/verify-windows-desktop.mjs --packaged
```

The packaging flag produces the local unsigned installer when executable resource editing cannot run. Artifact inspection verifies hashes and bundled code. An elevated service upgrade, a reboot, and physical printer acceptance are separate counter tests.

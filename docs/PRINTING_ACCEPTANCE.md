# DineDesk 0.2.3 Windows printing acceptance

This is an unsigned Windows x64 acceptance build. Physical paper output has NOT been verified. Do not use the older 0.1.0 simulated installer. Installer: `release\DineDesk POS Setup 0.2.3.exe`. Compare its SHA-256 with the adjacent `.sha256` file. POS Diagnostics must show hub version **0.2.3**. Record the tester, date, Windows version, printer models/drivers, queue names, service identity, slip counts and photographs.

## Installation and identity

Use a second Windows 10/11 x64 PC or disposable VM, away from the active restaurant hub/database. No Node.js, pnpm or developer terminal is needed on that PC. Install with administrator elevation while the cashier is logged in; sign out/in to obtain DineDeskOperators membership. The installer bundles Electron, Node 24.15.0, the hub, Windows printer helper and service wrapper. The LocalService service has delayed automatic startup and recovery. POS waits for authenticated readiness. Restaurant data lives in `%ProgramData%\DineDesk\hub`, and is retained on uninstall. Closing POS leaves the hub running. Do not install over a live restaurant for this test.

Printer Settings queries Windows from the **hub process**, installed as `NT AUTHORITY\LocalService`. Install USB or TCP/IP thermal printers as machine-wide Windows queues. A per-user shared queue may not be visible to LocalService. If unavailable, have a Windows administrator install the queue for the machine and grant LocalService Print permission in Printer properties ? Security. LocalService uses anonymous credentials for remote resources, so a local Standard TCP/IP queue is preferable to a shared queue requiring a cashier's network credentials. Refresh Printer Settings and confirm both exact names are listed under the service identity. Do not change service credentials casually; service data ACLs must still permit access.

Configure the driver's receipt paper (80mm or 58mm), one copy, no separator page, and the desired cutter setting. DineDesk renders text through Windows PrintDocument/GDI using that queue's driver; it never substitutes the default queue. Driver support for paper size, cutting, character glyphs and margins needs on-site verification. Avoid PDF/OneNote/file-output drivers, which can request a filename.

## Counter checklist � perform in this order

**A. Install, reboot, open.** Run the 0.2.3 installer on the second PC. Sign out/in, reboot, and launch DineDesk POS using its Start shortcut without a terminal. Wait for hub readiness; Diagnostics must show 0.2.3. Check Services ? DineDesk Restaurant Hub is running as LocalService with delayed automatic startup. Close/reopen POS and confirm records remain. Start an empty test table/shift if needed; do not use live restaurant records. Manager setup PIN in a fresh seeded installation is 2468; change it before real use.

**B. Install and test printers.** Install Kitchen and Billing Counter queues in Windows. Observe a Windows test page from each printer. Sign in as Manager in POS, open Settings ? Printer Settings, refresh queues and check the Windows identity. Select the two exact queues independently, select **Physical Printing**, and save. Send the labelled KITCHEN test slip and then COUNTER test slip. Expect exactly one at its selected destination, labelled `DINEDESK PRINTER TEST`, destination, time and test ID. Inspect KOT & printing for status/errors. Both Windows test pages and both POS slips must be observed before continuing.

**C. KOT 1.** Open Table 1 (T01), add **2 teas**, and Send KOT once. Expect **one kitchen slip and one counter slip**, each containing 2 teas. Double-click Send KOT and confirm it adds no duplicate batch. Record ticket ID and both job states. If Tea is absent, add Tea and Dosa via the existing menu screen first; the repository's seeded demonstration menu is not a tea/dosa menu.

**D. KOT 2.** Add **1 dosa** to the same order and Send KOT. Expect **one slip at each destination containing only 1 dosa**. The 2 teas must not appear again. Mixed menu stations still produce one combined slip per destination per send.

**E. Final bill.** Choose Bill & pay, issue a whole-table invoice, then use **Print customer bill** in the payment window. Expect **one counter bill for 2 teas + 1 dosa** and **nothing new in the kitchen**. Clicking Print customer bill again must reuse the original job. A deliberate extra bill copy uses KOT & printing ? Audited reprint with a reason. Receipt preview itself does not submit a job.

**F. Counter failure and recovery.** Use a new test order (the invoiced order is locked). Disconnect/power off the counter printer and send a new KOT. Observe exactly one kitchen slip. Check counter state. If Windows reports a known failure, it must show failed with an error and retry independently after about 15 seconds. Restore the printer; expect one counter slip and no extra kitchen slip. Windows may accept an offline queue: then the state is submitted to Windows and Windows retains the job for delivery when restored; DineDesk must not resubmit it. Record which path the driver used. If the state is outcome unknown, inspect the Windows queue and paper before deciding on an audited manual reprint.

## Additional recovery checks

- With a known failed counter job, close/reopen POS and then reboot. The kitchen copy must stay completed and the counter must recover independently. Do not manually reprint while a Windows job is still queued: restoring the printer could produce both copies.
- On a disposable installation, force hub termination during Windows submission. On restart any persisted `submitting` job becomes **outcome unknown**. It must not retry automatically. Check queue and paper, then use Audited reprint only if appropriate and give a reason. Confirm REPRINT appears on paper and the audit records job/reason/time. A crash before recording Windows acceptance cannot be solved with automatic exactly-once delivery.
- Stop the service only on the disposable PC: POS should show unavailable/retry diagnostics. Restart service, verify automatic readiness recovery and records. Confirm duplicate POS launches focus one window. Reboot and confirm delayed startup is handled without a terminal.

## States and troubleshooting

| State | Meaning / action |
| --- | --- |
| queued | Durable job waiting for the worker. Simulation jobs never go to hardware. |
| submitting | Submission intent was committed before launching the Windows helper. Do not manually duplicate it. |
| submitted to Windows | Driver/Windows submission returned successfully; this does **not** prove paper emerged. Inspect the Windows queue/printer. No DineDesk automatic retry. |
| failed | Helper rejected the job before calling Print (missing/offline/inaccessible queue). Only this destination retries, every 15 seconds. Fix power, paper, network or service Print access. |
| outcome unknown | Helper timeout/crash, Print exception, or restart during submission. No automatic retry. Inspect paper/Windows queue; audited manual reprint if appropriate. |
| simulated | No Windows submission. Historical `printed` entries from 0.1.0 are also simulation evidence only. |

Destination names are pinned after an attempt so settings changes cannot silently reroute pending copies. To replace an unavailable queue, save the new destination, inspect/cancel old Windows work safely, then choose Audited reprint with a reason; the reprint uses the newly saved destination. Switching modes never automatically releases old simulated jobs to hardware. Station overrides from earlier simulation builds are superseded by the two branch queues.

Windows Spooler acceptance, mock adapters and automated tests are not physical acceptance. Release for real counter use only after an operator observes the correct paper output and signs off A�F.

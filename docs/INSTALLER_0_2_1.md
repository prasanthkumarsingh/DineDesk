> Superseded by 0.2.2, which corrects the Win32_Service CIM parameter types. See [0.2.2 verification](INSTALLER_0_2_2.md).

# Installer 0.2.1 � PowerShell architecture fix

The 0.2.0 installer failed with `Get-LocalGroup is not recognized` while provisioning DineDeskOperators. NSIS is a 32-bit process; its unqualified powershell.exe command selected 32-bit Windows PowerShell, where Microsoft.PowerShell.LocalAccounts is unavailable on a 64-bit Windows system. Confirmed by launching SysWOW64 PowerShell: Is64BitProcess=False and Get-Command Get-LocalGroup=False. Microsoft's module restriction is documented at https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.localaccounts/get-localgroup.

The 0.2.1 fix:

- Install and uninstall macros explicitly invoke native Windows PowerShell through Sysnative when hosted by 32-bit NSIS on x64 Windows.
- service.ps1 also relaunches itself through Sysnative if started manually from 32-bit PowerShell.
- Required LocalAccounts, CIM and firewall modules/commands are checked before stopping a service, creating directories or changing permissions.
- The read-only `-CheckOnly` switch validates prerequisites without performing setup/removal.
- Printing behavior is unchanged from the 0.2.0 implementation. Hub/app version and installer are now 0.2.1.

Validation:

- Typecheck passed; all **122 tests across 18 files** passed.
- Regression test starts actual x86 PowerShell and validates both Install/Remove preflight relaunch into x64, preserving an installation path containing spaces.
- `node scripts/verify-installer-powershell.mjs` compiled and ran a disposable x86 NSIS executable using the real installer PowerShell-selection macro. It successfully reached the read-only x64 preflight with all eight required commands. This reproduces the actual host architecture without installing a service.
- Windows installer build passed. Actual installer extracted without running setup; embedded service.ps1, hub, Electron and source fingerprints match. The renderer contains Printer Settings.
- Authenticode status: **NotSigned**.
- Full elevated installation/service provisioning, reboot and physical printing were not performed. The tests did not stop or mutate the restaurant hub/database.

Artifact: `C:\Users\prasa\OneDrive\Desktop\resturant-pos\release\DineDesk POS Setup 0.2.1.exe`

SHA-256: `bc568dedcb23d416788e319bd40fd4789cff7cc9cc8808ca59730b88778fafcb`

Recovery: dismiss the failed 0.2.0 setup, close it, then run 0.2.1 and select the same installation folder. Do not delete ProgramData\DineDesk or restaurant data to retry. After successful setup, sign out/in for operator membership, open POS from Start and check hub version 0.2.1. Continue the [physical acceptance checklist](PRINTING_ACCEPTANCE.md). If setup reports a different error, retain its exact message and service logs; the architecture fix does not prove every subsequent installation step passed.

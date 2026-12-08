!include "x64.nsh"
!include "nsDialogs.nsh"
# NSIS runs as x86 even when packaging an x64 application. Sysnative bypasses WOW64.
!macro DineDeskPowerShell
 ${If} ${RunningX64}
  StrCpy $0 "$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe"
 ${Else}
  StrCpy $0 "$WINDIR\System32\WindowsPowerShell\v1.0\powershell.exe"
 ${EndIf}
!macroend
!macro customUnWelcomePage
 UninstPage custom un.DataChoice un.SaveDataChoice
!macroend

!macro customHeader
 !ifdef BUILD_UNINSTALLER
  Var DineDeskRemoveRadio
  Var DineDeskRemoveData

  Function un.DataChoice
   ${If} ${isUpdated}
    Abort
   ${EndIf}
   nsDialogs::Create 1018
   Pop $0
   StrCmp $0 error 0 +3
    SetErrorLevel 1
    Quit
   ${NSD_CreateLabel} 0 0 100% 20u "What should happen to the restaurant data on this PC?"
   Pop $0
   ${NSD_CreateRadioButton} 0 23u 100% 12u "Keep local data"
   Pop $0
   ${NSD_Check} $0
   ${NSD_CreateLabel} 12u 37u 94% 26u "Uninstall the app but keep this counter's data and branch assignment. Reinstalling resumes the same counter."
   Pop $0
   ${NSD_CreateRadioButton} 0 66u 100% 12u "Remove local data"
   Pop $DineDeskRemoveRadio
   ${NSD_CreateLabel} 12u 80u 94% 48u "Uninstall the app and clear this PC's DineDesk data and activation. The next installation starts at Enter setup code. Cloud records and sales history are kept."
   Pop $0
   nsDialogs::Show
  FunctionEnd

  Function un.SaveDataChoice
   ${NSD_GetState} $DineDeskRemoveRadio $DineDeskRemoveData
  FunctionEnd
 !endif
!macroend

!macro customCheckAppRunning
 InitPluginsDir
 SetOutPath "$PLUGINSDIR"
 File /oname=close-pos.ps1 "${PROJECT_DIR}\installer\close-pos.ps1"
 SetOutPath "$INSTDIR"
 !insertmacro DineDeskPowerShell
 DetailPrint 'Checking that DineDesk POS is closed...'
 nsExec::ExecToStack /TIMEOUT=15000 '"$0" -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\close-pos.ps1" -AppPath "$INSTDIR\${APP_EXECUTABLE_FILENAME}"'
 Pop $0
 Pop $1
 ${If} $0 != 0
  DetailPrint "DineDesk POS could not be closed safely. $1"
  MessageBox MB_ICONSTOP|MB_OK "DineDesk POS could not be closed within 15 seconds. Close all DineDesk POS windows from the taskbar and retry. Setup stopped before changing the restaurant data. $1" /SD IDOK
  SetErrorLevel 1
  Quit
 ${EndIf}
!macroend

!macro customInstall
 !insertmacro DineDeskPowerShell
 nsExec::ExecToStack '"$0" -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\resources\hub\service.ps1" -Action Install -InstallDir "$INSTDIR"'
 Pop $0
 Pop $1
 StrCmp $0 0 +3
 MessageBox MB_ICONSTOP 'Hub setup failed. Review Windows services and ProgramData\DineDesk\hub\logs. Restaurant data has been retained. $1'
 Abort
!macroend
!macro customUnInit
 # electron-builder otherwise honors this flag even on silent upgrades.
 ${GetParameters} $R0
 ClearErrors
 ${GetOptions} $R0 "--delete-app-data" $R1
 ${IfNot} ${Errors}
  SetErrorLevel 2
  Quit
 ${EndIf}
!macroend
!macro customUnInstall
 !insertmacro DineDeskPowerShell
 ${IfNot} ${Silent}
 ${AndIfNot} ${isUpdated}
  ${AndIf} $DineDeskRemoveData == ${BST_CHECKED}
   nsExec::ExecToStack '"$0" -NoProfile -STA -ExecutionPolicy Bypass -File "$INSTDIR\resources\hub\uninstall-data.ps1" -InstallDir "$INSTDIR"'
   Pop $R0
   Pop $R1
   ${If} $R0 != 0
    ${If} $R0 != 1
    ${AndIf} $R0 != 2
     MessageBox MB_ICONSTOP 'The uninstall data check could not start. $R1'
    ${EndIf}
    SetErrorLevel 1
    Abort
   ${EndIf}
 ${EndIf}
 nsExec::ExecToStack '"$0" -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\resources\hub\service.ps1" -Action Remove -InstallDir "$INSTDIR"'
 Pop $0
 Pop $1
 StrCmp $0 0 +3
 MessageBox MB_ICONSTOP 'Unable to remove the hub service. Restaurant data has been retained.'
 Abort
!macroend

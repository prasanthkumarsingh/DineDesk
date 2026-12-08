import {execFileSync} from 'node:child_process';
import {mkdirSync,writeFileSync,readFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
const root=resolve('artifacts/installer-powershell-check');mkdirSync(root,{recursive:true});
const compiler=join(process.env.LOCALAPPDATA,'electron-builder/Cache/nsis/nsis-3.0.4.1-nsis-3.0.4.1/makensis.exe');
const exe=join(root,'host-check.exe'),result=join(root,'result.txt');
const quote=s=>s.replaceAll('$','$$');
const script=`Unicode true
!include "LogicLib.nsh"
!include "${quote(resolve('installer/installer.nsh'))}"
OutFile "${quote(exe)}"
RequestExecutionLevel user
SilentInstall silent
Section
 !insertmacro DineDeskPowerShell
 nsExec::ExecToStack '\"$0\" -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File \"${quote(resolve('installer/service.ps1'))}\" -Action Install -InstallDir \"C:\\Program Files\\DineDesk POS\" -CheckOnly'
 Pop $1
 Pop $2
 FileOpen $3 "${quote(result)}" w
 FileWrite $3 "$1$\\r$\\n$2"
 FileClose $3
 SetErrorLevel $1
SectionEnd
`;
const source=join(root,'host-check.nsi');writeFileSync(source,script);execFileSync(compiler,['/V2',source],{windowsHide:true,stdio:'pipe'});execFileSync(exe,[],{windowsHide:true,timeout:30000});
const output=readFileSync(result,'utf8');const [exit,...lines]=output.split(/\r?\n/);const preflight=JSON.parse(lines.join('\n'));
if(exit!=='0'||!preflight.ok||!preflight.is64BitProcess||preflight.installDir!=='C:\\Program Files\\DineDesk POS')throw Error('NSIS host check failed: '+output);
console.log('NSIS_X86_TO_X64_PREFLIGHT_PASS',JSON.stringify(preflight));

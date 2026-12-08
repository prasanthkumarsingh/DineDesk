import {it,expect} from 'vitest';
import {execFileSync} from 'node:child_process';
import {join,resolve} from 'node:path';
import {existsSync,mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
it.skipIf(process.platform!=='win32' || process.arch!=='x64')('installer read-only preflight relaunches x86 PowerShell as x64 for install and remove',()=>{
 const directory=mkdtempSync(join(tmpdir(),'dinedesk-host-'));
 try{
  const executable=join(process.env.WINDIR!,'SysWOW64/WindowsPowerShell/v1.0/powershell.exe');
  const baseline=execFileSync(executable,['-NoProfile','-NonInteractive','-Command','[Environment]::Is64BitProcess; [bool](Get-Command Get-LocalGroup -ErrorAction SilentlyContinue)'],{encoding:'utf8',windowsHide:true});
  expect(baseline.trim().split(/\r?\n/)).toEqual(['False','False']);
  for(const action of ['Install','Remove']){
   const installDir=join(directory,'Application with spaces');
   const result=JSON.parse(execFileSync(executable,['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',resolve('installer/service.ps1'),'-Action',action,'-InstallDir',installDir,'-CheckOnly'],{encoding:'utf8',windowsHide:true}));
   expect(result).toMatchObject({ok:true,is64BitProcess:true,action,installDir});expect(result.commands).toContain('Get-LocalGroup');
   expect(result.serviceArgumentTypes).toEqual(expect.arrayContaining([
    {method:'Create',name:'ServiceType',cimType:'UInt8',dotNetType:'System.Byte'},
    {method:'Create',name:'ErrorControl',cimType:'UInt8',dotNetType:'System.Byte'},
    {method:'Create',name:'DesktopInteract',cimType:'Boolean',dotNetType:'System.Boolean'}
   ]));
   for(const parameter of result.serviceArgumentTypes){const expected=parameter.cimType==='UInt8'?'System.Byte':parameter.cimType==='Boolean'?'System.Boolean':'System.String';expect(parameter.dotNetType).toBe(expected);}
   expect(result.serviceArgumentTypes.filter((p:{method:string})=>p.method==='Change').map((p:{name:string})=>p.name).sort()).toEqual(['PathName','StartMode']);expect(existsSync(installDir)).toBe(false);
  }
 }finally{rmSync(directory,{recursive:true,force:true});}
},30000);
it('NSIS install and uninstall explicitly select native Windows PowerShell',()=>{
 const source=readFileSync('installer/installer.nsh','utf8');
 expect(source).toContain('$WINDIR\\Sysnative\\WindowsPowerShell\\v1.0\\powershell.exe');
 expect(source.match(/!insertmacro DineDeskPowerShell/g)).toHaveLength(3);
 expect(source).toContain('UninstPage custom un.DataChoice un.SaveDataChoice');
 expect(source).toContain('nsExec::ExecToStack /TIMEOUT=15000');
 expect(source).not.toContain("ExecToStack 'powershell.exe");
 const service=readFileSync('installer/service.ps1','utf8');
 expect(service).toContain('-MethodName Create -Arguments $createArguments');
 expect(service).toContain('-MethodName Change -Arguments $changeArguments');
});


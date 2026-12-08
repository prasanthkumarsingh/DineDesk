import {it,expect} from 'vitest';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
const scenarios=['fresh','upgrade','restricted-config','remove','create-failed','start-failed','wrong-hub','bad-config','no-operator','port-busy'] as const;
it.skipIf(process.platform!=='win32')('runs the complete setup script against isolated OS-command test doubles',()=>{
 for(const scenario of scenarios){
  const root=mkdtempSync(join(tmpdir(),'dinedesk-setup-'));
  try{
   const output=execFileSync(join(process.env.WINDIR!,'System32/WindowsPowerShell/v1.0/powershell.exe'),['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',resolve('tests/helpers/installer-scenario.ps1'),'-Source',resolve('installer/service.ps1'),'-Root',root,'-Scenario',scenario],{encoding:'utf8',windowsHide:true,timeout:15000});
   const result=JSON.parse(output);expect(result.retained).toEqual({'restaurant.db':'DATABASE SENTINEL','backups\\saved.db':'BACKUP SENTINEL','waiter-https\\local-hub.key':'PRIVATE KEY SENTINEL','admin-token':'fixture-token'});
   if(['fresh','upgrade','restricted-config','remove'].includes(scenario))expect(result.error,scenario).toBe('');else expect(result.error,scenario).not.toBe('');
   if(scenario==='fresh'){expect(result.events).toContain('cim-Create');expect(result.events).toContain('authenticated-ready');expect(result.events).toContain('create-firewall');}
   if(scenario==='upgrade'){expect(result.events).toContain('cim-Change');expect(result.arguments.Change).toEqual({PathName:expect.any(String),StartMode:'Automatic'});expect(result.events).toContain('authenticated-ready');}
   if(scenario==='restricted-config'){
    expect(result.events.slice(0,4)).toEqual(['grant-config','own-config','grant-config','stop']);
    expect(result.config).toBe('{"HUB_PAIRING_PORT":"4312"}');
    expect(result.events).toEqual(expect.arrayContaining(['inherit config.json','inherit restaurant.db','inherit local-hub.key']));
    expect(result.events).toContain('authenticated-ready');
   }
   if(scenario==='remove'){expect(result.events).toContain('sc delete DineDeskHub');expect(result.events).not.toContain('start');}
   if(scenario==='create-failed')expect(result.events).not.toContain('start');
   if(scenario==='wrong-hub')expect(result.events).not.toContain('authenticated-ready');
   if(['bad-config','no-operator','port-busy'].includes(scenario))expect(result.events).toEqual([]);
  }finally{rmSync(root,{recursive:true,force:true});}
 }
},120000);

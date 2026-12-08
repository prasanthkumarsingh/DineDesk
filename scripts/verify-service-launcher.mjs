// Executes native job supervision in a disposable directory, not Windows SCM or LocalService.
import {readFileSync,writeFileSync,mkdirSync,copyFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {execFileSync,spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';
const root=resolve('artifacts/startup-fix/launcher-'+Date.now());mkdirSync(root,{recursive:true});
// Only the log root is substituted so no real ProgramData log is touched.
const production=readFileSync('installer/HubService.cs','utf8'),source=production.replace('Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData)','@"'+root.replaceAll('"','""')+'"');
assert.notEqual(source,production);writeFileSync(join(root,'HubService.cs'),source);
writeFileSync(join(root,'Probe.cs'),`using System; public class Probe:HubService { public static new void Main(){var p=new Probe();p.OnStart(new string[0]);System.Threading.Thread.Sleep(800);p.OnStop();Console.WriteLine("NATIVE_SERVICE_LAUNCHER_PASS");} }`);
copyFileSync(process.execPath,join(root,'node.exe'));
const csc=join(process.env.WINDIR,'Microsoft.NET/Framework64/v4.0.30319/csc.exe');execFileSync(csc,['/nologo','/platform:x64','/target:exe','/main:Probe','/reference:System.ServiceProcess.dll','/out:'+join(root,'Probe.exe'),join(root,'HubService.cs'),join(root,'Probe.cs')],{stdio:'pipe',windowsHide:true});
writeFileSync(join(root,'hub.cjs'),`process.stderr.write('FICTIONAL_EARLY_BOOTSTRAP_MARKER\\n');setInterval(()=>{},1000);`);
const okay=spawnSync(join(root,'Probe.exe'),[],{encoding:'utf8',windowsHide:true,timeout:10000});assert.equal(okay.status,0,okay.stderr);assert(okay.stdout.includes('NATIVE_SERVICE_LAUNCHER_PASS'));
let log=readFileSync(join(root,'DineDesk/hub/logs/service-host.log'),'utf8');assert(log.includes('process bits=64'));assert(log.includes('Runtime stderr: FICTIONAL_EARLY_BOOTSTRAP_MARKER'));assert(log.includes('Hub runtime launched; pid='));
writeFileSync(join(root,'hub.cjs'),`process.stderr.write('FICTIONAL_FATAL_BOOTSTRAP_MARKER\\n');setTimeout(()=>process.exit(42),100);`);
const failed=spawnSync(join(root,'Probe.exe'),[],{encoding:'utf8',windowsHide:true,timeout:10000});assert.equal(failed.status,1);log=readFileSync(join(root,'DineDesk/hub/logs/service-host.log'),'utf8');assert(log.includes('Hub runtime exited; exit code=42'));assert(log.includes('FICTIONAL_FATAL_BOOTSTRAP_MARKER'));
const result={passed:true,nativeJobSupervision:true,processBits:64,earlyRuntimeStderrCaptured:true,unexpectedExitCodeCaptured:true,logRootSubstitutionOnly:true,SCM:false,LocalService:false,liveHubTouched:false};writeFileSync('artifacts/startup-fix/launcher-result.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));

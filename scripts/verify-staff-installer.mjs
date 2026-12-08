// Extracts artifacts and starts only its own isolated fixture process. Never installs a service.
import './verify-printing-installer.mjs';
import {createHash,randomUUID} from 'node:crypto';
import {readFileSync,readdirSync,mkdirSync,writeFileSync} from 'node:fs';
import {join,resolve,basename} from 'node:path';
import {createRequire} from 'node:module';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
const require=createRequire(import.meta.url),{version}=require('../package.json'),asar=require('@electron/asar');
const root=resolve('artifacts','printing-installer-inspection-'+version);
const find=(dir,predicate)=>readdirSync(dir,{withFileTypes:true}).flatMap(e=>{const p=join(dir,e.name);return e.isDirectory()?find(p,predicate):predicate(p)?[p]:[];});
const manifestFile=find(root,p=>p.endsWith('staff-policy-build.json'))[0];if(!manifestFile)throw Error('Staff manifest missing from actual installer');
const manifest=JSON.parse(readFileSync(manifestFile,'utf8')),hash=buffer=>createHash('sha256').update(buffer).digest('hex');
for(const [path,expected] of Object.entries(manifest.hashes))if(hash(readFileSync(path))!==expected)throw Error('Final source differs from installer manifest: '+path);
const hub=find(root,p=>basename(p)==='hub.cjs')[0],node=find(root,p=>basename(p)==='node.exe')[0],archive=find(root,p=>basename(p)==='app.asar')[0];
if(hash(readFileSync(hub))!==manifest.hashes['dist-hub/hub.cjs'])throw Error('Embedded staff enforcement bundle mismatch');
const source=readFileSync(hub,'utf8');for(const marker of ['hub_redeem_owner_grant','hub_staff_exchange','Independent approval required','Append-only audit','pbkdf2:'])if(!source.includes(marker))throw Error('Missing enforcement marker: '+marker);
const frontend=asar.listPackage(archive).filter(p=>p.includes('assets')&&p.endsWith('.js')).map(p=>asar.extractFile(archive,p.slice(1)).toString()).join('\n');
for(const marker of ['Approvals & exceptions','One-use owner code','Other sensitive actions'])if(!frontend.includes(marker))throw Error('Missing POS screen: '+marker);
const directory=join(root,'runtime-'+randomUUID());mkdirSync(directory,{recursive:true});
const reserve=createServer();await new Promise(resolve=>reserve.listen(0,'127.0.0.1',resolve));const port=reserve.address().port;await new Promise(resolve=>reserve.close(resolve));
const token=randomUUID(),child=spawn(node,[hub],{windowsHide:true,env:{...process.env,DINEDESK_INSTALLED:'0',HUB_DATA_DIR:directory,HUB_DB_PATH:join(directory,'fixture.db'),HUB_PORT:String(port),HUB_HOST:'127.0.0.1',HUB_TOKEN:token,HUB_SUPABASE_URL:'',HUB_SUPABASE_SERVICE_KEY:'',HUB_TLS_CERT:'',HUB_TLS_KEY:'',HUB_PUBLIC_URL:''},stdio:['ignore','pipe','pipe']});
let output='';child.stdout.on('data',b=>output+=b);child.stderr.on('data',b=>output+=b);let spawnError;child.on('error',e=>spawnError=e);
const base='http://127.0.0.1:'+port;let health;
try{
 const until=Date.now()+20000;while(Date.now()<until){if(spawnError)throw spawnError;if(child.exitCode!==null)throw Error('Isolated packaged hub exited: '+output);try{const r=await fetch(base+'/health');health=await r.json();if(health.pid===child.pid)break;}catch{}await new Promise(resolve=>setTimeout(resolve,100));}
 if(health?.pid!==child.pid||health.version!==version)throw Error('Isolated packaged hub health/version mismatch');
 const headers={authorization:'Bearer '+token,'content-type':'application/json'};
 let response=await fetch(base+'/v1/staff/login',{method:'POST',headers,body:JSON.stringify({staff:'Manager',pin:'2468'})});if(!response.ok)throw Error('Packaged offline staff login failed');const identity=await response.json();headers['x-staff-session']=identity.session;
 response=await fetch(base+'/v1/owner/authorize',{method:'POST',headers,body:JSON.stringify({authorizationCode:'a'.repeat(64)})});if(response.status!==403)throw Error('Unactivated PC acquired owner rights');
 response=await fetch(base+'/v1/staff/control',{headers});if(!response.ok)throw Error('Packaged approvals API unavailable');
 const result={version,installerManifestMatchesFinalSource:true,embeddedStaffEnforcementMatchesManifest:true,posApprovalsScreenEmbedded:true,isolatedPackagedHubHealth:true,isolatedOfflineStaffLogin:true,unactivatedOwnerAuthorizationDenied:true,installedServiceTested:false,hostedRlsTested:false,physicalPrintersTested:false,runtimeDirectory:directory};writeFileSync(join(root,'staff-result.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));
}finally{if(child.exitCode===null){child.kill();await Promise.race([new Promise(resolve=>child.once('exit',resolve)),new Promise(resolve=>setTimeout(resolve,5000))]);}}

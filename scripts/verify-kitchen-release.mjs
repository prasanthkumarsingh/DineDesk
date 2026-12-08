// Extracts and starts only its own disposable copied fixture; never installs/stops a service.
import './verify-printing-installer.mjs';
import {createRequire} from 'node:module';
import {createHash,randomUUID,randomBytes} from 'node:crypto';
import {readFileSync,readdirSync,mkdirSync,writeFileSync,copyFileSync} from 'node:fs';
import {join,resolve,basename} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import assert from 'node:assert/strict';
const require=createRequire(import.meta.url),{version}=require('../package.json');
const root=resolve('artifacts/printing-installer-inspection-'+version),find=(dir,name)=>readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?find(join(dir,e.name),name):e.name===name?[join(dir,e.name)]:[]);
const manifest=JSON.parse(readFileSync(find(root,'kitchen-build.json')[0])),hash=b=>createHash('sha256').update(b).digest('hex');for(const [p,h] of Object.entries(manifest.hashes))assert.equal(hash(readFileSync(p)),h,p);
const hub=find(root,'hub.cjs')[0],node=find(root,'node.exe')[0];assert.equal(hash(readFileSync(hub)),manifest.hashes['dist-hub/hub.cjs']);
const fixtures=readdirSync('artifacts/kitchen').filter(p=>/^browser-[0-9]+$/.test(p)).sort(),fixture=join('artifacts/kitchen',fixtures.at(-1),'fictional.db');
const directory=resolve('artifacts/kitchen/packaged-'+Date.now());mkdirSync(directory,{recursive:true});const path=join(directory,'fictional.db');copyFileSync(fixture,path);
const db=new DatabaseSync(path),s=JSON.parse(db.prepare('SELECT body FROM outlet_state WHERE id=1').get().body),token=randomBytes(32).toString('hex');db.prepare('INSERT INTO kitchen_devices VALUES(?,?,?,?,?,1)').run(hash(token),randomUUID(),s.tenantId,s.outletId,'Packaged fixture display');db.close();
const probe=createServer();await new Promise(r=>probe.listen(0,'127.0.0.1',r));const port=probe.address().port;await new Promise(r=>probe.close(r));
let child;const start=()=>{child=spawn(node,[hub],{windowsHide:true,stdio:'ignore',env:{...process.env,DINEDESK_INSTALLED:'0',HUB_DATA_DIR:directory,HUB_DB_PATH:path,HUB_PORT:String(port),HUB_HOST:'127.0.0.1',HUB_TOKEN:'packaged-fixture-only',POS_SETUP_URL:'',HUB_PUBLIC_URL:'',HUB_TLS_CERT:'',HUB_TLS_KEY:''}});};
const stop=async()=>{if(child&&child.exitCode===null){const ended=new Promise(r=>child.once('exit',r));child.kill();await ended;}};
const origin='http://127.0.0.1:'+port,call=async(p,body)=>{const r=await fetch(origin+p,{headers:{authorization:'Bearer '+token,'content-type':'application/json'},method:body?'POST':'GET',...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(2000)});if(!r.ok)throw Error(await r.text());return r;};
const ready=async()=>{const end=Date.now()+20000;while(Date.now()<end){try{await call('/health');return;}catch{}await new Promise(r=>setTimeout(r,100));}throw Error('Disposable packaged hub did not start');};
try{
 start();await ready();assert((await(await call('/kitchen')).text()).includes('DineDesk Kitchen'));const state=await(await call('/v1/kitchen/state')).json();assert.equal(state.tickets.length,3);const t=state.tickets.find(t=>t.status==='Accepted'&&!t.cancellation);assert(t);const input={id:randomUUID(),ticketId:t.id,version:t.version,status:'Preparing'};
 assert.equal((await(await call('/v1/kitchen/status',input)).json()).status,'Preparing');await call('/v1/kitchen/status',input);await stop();start();await ready();const restored=await(await call('/v1/kitchen/state')).json();assert.equal(restored.tickets.find(x=>x.id===t.id).status,'Preparing');
 const saved=new DatabaseSync(path),after=JSON.parse(saved.prepare('SELECT body FROM outlet_state WHERE id=1').get().body);assert.equal(after.jobs.length,s.jobs.length);assert.deepEqual(after.invoices,s.invoices);saved.close();
 const installer=resolve('release',`DineDesk POS Setup ${version}.exe`),result={version,installer,sha256:hash(readFileSync(installer)),embeddedKitchenSourceHashesMatch:true,packagedNodeHubStarted:true,kitchenPageAndRestrictedAPI:true,statusPersistsAfterRestart:true,duplicateStatusNoNewJobs:true,printJobs:after.jobs.length,invoicesUnchanged:true,installed:false,physicalTablet:false,physicalPaper:false};writeFileSync('artifacts/kitchen/release.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));
}finally{await stop();}

import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {existsSync,readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {join,resolve} from 'node:path';
import assert from 'node:assert/strict';
import {createHub} from '../services/outlet-hub/src/server';
import type {Command} from '../packages/contracts/src/index';

const root=resolve('artifacts/kitchen/browser-'+Date.now());mkdirSync(root,{recursive:true});
const path=join(root,'fictional.db');let hub=createHub(path,'fixture-admin');
await hub.app.listen({host:'127.0.0.1',port:0});const address=hub.app.server.address();if(!address||typeof address==='string')throw Error('Local test address missing');const port=address.port,origin='http://127.0.0.1:'+port;
// Browser credential fixture only. Actual one-use enrollment + pinned LAN HTTPS are tested separately.
const token=randomBytes(32).toString('hex'),deviceId=randomUUID(),s=hub.store.read();hub.store.db.prepare('INSERT INTO kitchen_devices VALUES(?,?,?,?,?,1)').run(createHash('sha256').update(token).digest('hex'),deviceId,s.tenantId,s.outletId,'Fictional cook display');
const credential={token,deviceId,tenantId:s.tenantId,outletId:s.outletId};
const run=(type:Command['type'],payload:Command['payload'],id=randomUUID())=>hub.store.execute({id,revision:hub.store.read().revision,type,payload});
run('shiftOpen',{opening:0});const orderId=randomUUID();run('open',{table:'T01',guests:2},orderId);run('add',{orderId,menuId:'drinks-4',qty:2});run('kot',{orderId});const first=hub.store.read().tickets.at(-1)!;
const invoicesBefore=JSON.stringify(hub.store.read().invoices);
const chrome=['C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync);if(!chrome)throw Error('No local Chromium browser');
const profile=join(root,'profile'),child=spawn(chrome,['--headless=new','--disable-gpu','--no-first-run','--no-default-browser-check','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{windowsHide:true,stdio:'ignore'});
const sleep=(ms:number)=>new Promise(r=>setTimeout(r,ms));let socket:WebSocket|undefined,seq=0;const pending=new Map<number,{resolve:(v:any)=>void;reject:(e:unknown)=>void}>();
async function wait(fn:()=>unknown|Promise<unknown>,label:string){const end=Date.now()+25000;while(Date.now()<end){try{if(await fn())return;}catch{}await sleep(150);}throw Error('Browser timeout: '+label);}
const send=(method:string,params:unknown={})=>new Promise<any>((resolve,reject)=>{const id=++seq,timer=setTimeout(()=>{pending.delete(id);reject(Error('CDP timeout: '+method));},10000);pending.set(id,{resolve:v=>{clearTimeout(timer);resolve(v);},reject});socket!.send(JSON.stringify({id,method,params}));});
const evaluate=async(expression:string)=>{const r=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(JSON.stringify(r.exceptionDetails));return r.result.value;};
try{
 await wait(()=>existsSync(join(profile,'DevToolsActivePort')),'browser startup');const p=readFileSync(join(profile,'DevToolsActivePort'),'utf8').split('\n')[0],target=await(await fetch(`http://127.0.0.1:${p}/json/new?about:blank`,{method:'PUT'})).json() as {webSocketDebuggerUrl:string};socket=new WebSocket(target.webSocketDebuggerUrl);await new Promise<void>((r,j)=>{socket!.onopen=()=>r();socket!.onerror=j;});socket.onmessage=e=>{const m=JSON.parse(String(e.data)),p=pending.get(m.id);if(p){pending.delete(m.id);m.error?p.reject(Error(m.error.message)):p.resolve(m.result);}};
 await send('Page.enable');await send('Runtime.enable');await send('Network.enable');await send('Emulation.setDeviceMetricsOverride',{width:820,height:1180,deviceScaleFactor:1,mobile:true});
 const init=await send('Page.addScriptToEvaluateOnNewDocument',{source:`localStorage.setItem('dinedesk-kitchen-v1',${JSON.stringify(JSON.stringify(credential))});`});
 await send('Page.navigate',{url:origin+'/kitchen'});await wait(()=>evaluate("document.querySelectorAll('article').length===1"),'first committed KOT');await send('Page.removeScriptToEvaluateOnNewDocument',{identifier:init.identifier});
 const ticket=(id:string)=>`document.querySelector('article[data-ticket="${id}"]')`;
 await evaluate(`${ticket(first.id)}.querySelector('button').click();${ticket(first.id)}.querySelector('button').click()`);await wait(()=>hub.store.read().preparation?.find(p=>p.ticketId===first.id)?.status==='Preparing','double tap preparation');assert.equal(hub.store.read().preparation?.[0].version,1);
 // Simulate only the display's LAN link dropping; the hub continues accepting orders.
 await send('Network.setBlockedURLs',{urls:[origin+'/v1/kitchen/*']});await wait(()=>evaluate("document.getElementById('connection').textContent.includes('Disconnected from branch hub')"),'stale warning');assert(await evaluate("[...document.querySelectorAll('article button')].every(b=>b.disabled)"));
 run('add',{orderId,menuId:'mains-0',qty:1});run('kot',{orderId});const second=hub.store.read().tickets.at(-1)!;assert.equal(await evaluate("document.querySelectorAll('article').length"),1);
 await send('Network.setBlockedURLs',{urls:[]});await wait(()=>evaluate("document.querySelectorAll('article').length===2"),'missed KOT recovery');assert.equal(hub.store.read().jobs.length,4);assert.deepEqual(hub.store.read().tickets.map(t=>t.changes.map(l=>l.qty)),[[2],[1]]);
 await evaluate(`${ticket(first.id)}.querySelector('button').click()`);await wait(()=>hub.store.read().preparation?.find(p=>p.ticketId===first.id)?.status==='Ready','ready state');
 // A real approved execution is covered by the policy integration test. Here commit the owner action.
 const line=hub.store.read().orders.find(o=>o.id===orderId)!.lines[0];run('cancelSent',{orderId,lineId:line.id,quantity:1,reason:'Fictional guest correction',disposition:'wasted'});const cancellation=hub.store.read().tickets.at(-1)!;
 await wait(()=>evaluate(`!!${ticket(cancellation.id)}`),'cancellation arrives after Ready');assert(await evaluate(`${ticket(cancellation.id)}.textContent.includes(${JSON.stringify(first.number)})`));
 await evaluate(`${ticket(cancellation.id)}.querySelector('button').click()`);await wait(()=>hub.store.read().preparation?.find(p=>p.ticketId===cancellation.id)?.cancellationAcknowledged,'cancellation acknowledged');
 const count=hub.store.read().jobs.length;await hub.app.close();hub=createHub(path,'fixture-admin');await hub.app.listen({host:'127.0.0.1',port});await send('Page.reload');await wait(()=>evaluate("document.querySelectorAll('article').length===3"),'hub restart and browser reload');assert.equal(hub.store.read().preparation?.find(p=>p.ticketId===first.id)?.status,'Ready');assert.equal(hub.store.read().jobs.length,count);assert.equal(JSON.stringify(hub.store.read().invoices),invoicesBefore);assert.equal(count,6);
 await send('Emulation.setDeviceMetricsOverride',{width:390,height:1000,deviceScaleFactor:1,mobile:true});assert(await evaluate('document.documentElement.scrollWidth<=innerWidth'));const image=await send('Page.captureScreenshot',{format:'png'});writeFileSync(join(root,'kitchen-mobile.png'),Buffer.from(image.data,'base64'));
 const result={result:'passed',hub:'actual disposable SQLite hub',screen:'actual bundled kitchen page in headless Chromium',credential:'fixture; separate HTTP enrollment and LAN HTTPS tests',cloud:'no cloud configured; browser LAN loss simulated by CDP request blocking',checks:['two distinct increments (2 then 1)','double tap produces one transition','stale disabled actions','new KOT while display disconnected','reconnect catches missed KOT','Ready then cancellation acknowledgment','hub restart and page reload retain status','unchanged print-job count across status/refresh/restart','invoices unchanged','390px layout'],jobs:count,sourceHashes:Object.fromEntries(['services/outlet-hub/src/kitchen-page.ts','services/outlet-hub/src/kitchen.ts','packages/db-sqlite/src/index.ts'].map(p=>[p,createHash('sha256').update(readFileSync(p)).digest('hex')])),physicalTablet:false,physicalPaper:false};writeFileSync('artifacts/kitchen/browser-result.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));
}finally{socket?.close();child.kill();await hub.app.close();}

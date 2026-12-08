// Exercises packaged binaries with isolated application data; does not install a service.
import {spawn,execFileSync} from 'node:child_process';
import {mkdirSync,mkdtempSync,readFileSync,appendFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {createServer} from 'node:net';
const parent=resolve('artifacts/windows-desktop-check');mkdirSync(parent,{recursive:true});
const root=mkdtempSync(join(parent,'lifecycle-'));
const env={...process.env};for(const key of Object.keys(env))if(key.toLowerCase()==='programdata'||key.startsWith('HUB_')||['ELECTRON_RUN_AS_NODE','DINEDESK_DEV_URL'].includes(key))delete env[key];
env.ProgramData=root;env.DINEDESK_INSTALLED='1';
const runtime=resolve('release/win-unpacked/resources/hub/node.exe'),hubFile=resolve('release/win-unpacked/resources/hub/hub.cjs'),pos=resolve('release/win-unpacked/DineDesk POS.exe');
const pause=()=>new Promise(r=>setTimeout(r,200));
async function until(fn,label){const deadline=Date.now()+20000;while(Date.now()<deadline){try{const value=await fn();if(value)return value;}catch{}await pause();}throw Error('Timed out: '+label);}
async function freePort(port=0){const server=createServer();await new Promise((r,j)=>server.once('error',j).listen(port,'127.0.0.1',r));const chosen=server.address().port;await new Promise(r=>server.close(r));return chosen;}
await freePort(4310); // Refuse to interfere with an existing restaurant/development hub.
const debugPort=await freePort();
const args=['--user-data-dir='+join(root,'electron'),'--remote-debugging-address=127.0.0.1','--remote-debugging-port='+debugPort];
const children=[];
function start(exe,args){const child=spawn(exe,args,{env,windowsHide:true,stdio:['ignore','pipe','pipe']});children.push(child);for(const stream of [child.stdout,child.stderr])stream.on('data',b=>appendFileSync(join(root,'process.log'),b));return child;}
async function stop(child){if(child.exitCode!==null||child.signalCode!==null)return;const exited=new Promise(r=>child.once('exit',r));child.kill();await exited;}
let socket;
async function connect(){const targets=await until(async()=>{const rows=await fetch(`http://127.0.0.1:${debugPort}/json/list`).then(r=>r.json());return rows.find(t=>t.type==='page'&&t.url.startsWith('file:'));},'production renderer');socket=new WebSocket(targets.webSocketDebuggerUrl);await new Promise((r,j)=>{socket.addEventListener('open',r,{once:true});socket.addEventListener('error',j,{once:true});});}
let sequence=0;
async function evaluate(expression){const id=++sequence;return new Promise((resolve,reject)=>{const timeout=setTimeout(()=>{socket.removeEventListener('message',receive);reject(Error('CDP timeout'));},5000);function receive(event){const m=JSON.parse(event.data);if(m.id===id){clearTimeout(timeout);socket.removeEventListener('message',receive);if(m.error)reject(Error(m.error.message));else resolve(m.result.result.value);}}socket.addEventListener('message',receive);socket.send(JSON.stringify({id,method:'Runtime.evaluate',params:{expression,returnByValue:true,awaitPromise:true}}));});}
async function api(path,body){const token=readFileSync(join(root,'DineDesk/hub/admin-token'),'utf8').trim();const r=await fetch('http://127.0.0.1:4310'+path,{method:body?'POST':'GET',headers:{authorization:'Bearer '+token,'content-type':'application/json','x-staff-session':session},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(2000)});const data=await r.json();if(!r.ok)throw Error(JSON.stringify(data));return data;}
let session='';
try{
 // Seed an unassigned database before the upgrade to exercise the existing local login path.
 execFileSync(runtime,[resolve('release/win-unpacked/resources/hub/hub-data.cjs'),'migrate'],{env,windowsHide:true,stdio:'pipe'});
 let hub=start(runtime,[hubFile]);await until(()=>api('/health'),'hub ready');
 session=(await api('/v1/staff/login',{staff:'Manager',pin:'2468'})).session;
 let state=await api('/v1/state');if(!state.shifts.some(s=>!s.closed))state=await api('/v1/commands',{id:crypto.randomUUID(),revision:state.revision,type:'shiftOpen',payload:{opening:12345}});
 const shifts=JSON.stringify(state.shifts);
 let app=start(pos,args);await connect();await until(()=>evaluate("!!document.querySelector('.login-panel')"),'POS login');
 const duplicate=start(pos,args);await until(()=>duplicate.exitCode===0,'duplicate POS exits');if(app.exitCode!==null)throw Error('Original POS exited on duplicate launch');
 await evaluate("(async()=>{await window.dinedesk.signIn('Manager','2468');location.hash='/settings';location.reload();})()");
 await until(()=>evaluate("document.body.innerText.includes('Printer Settings')"),'printer settings screen');
 await until(()=>evaluate("!document.body.innerText.includes('Windows identity: Checking')"),'printer identity result');
 const printerUI=await evaluate("({settings:document.body.innerText.includes('Billing Counter printer'),mode:document.body.innerText.includes('Simulation'),testButtons:[...document.querySelectorAll('button')].filter(b=>b.textContent.includes('test slip')).length})");
 if(!printerUI.settings||!printerUI.mode||printerUI.testButtons!==2)throw Error('Printer Settings UI failed: '+JSON.stringify(printerUI));
 console.log('PRINTER_SETTINGS_UI_PASS',JSON.stringify(printerUI));
 const orderFlow=await evaluate(`(async()=>{try{
  const bridge=window.dinedesk;
  const send=async(type,payload={},id=crypto.randomUUID())=>{for(let attempt=0;attempt<4;attempt++){const s=await bridge.read();try{return await bridge.execute({id,revision:s.revision,type,payload});}catch(e){if(!String(e).includes('Revision conflict')||attempt===3)throw e;}}};
  const tea=crypto.randomUUID(),dosa=crypto.randomUUID(),orderId=crypto.randomUUID();
  const item=(id,name,price,station)=>({id,name,price,station,category:'Local acceptance',veg:true,eligible:true,icon:'',active:true,variants:[{name:'Regular',extra:0}],modifiers:[]});
  await send('menu',{create:item(tea,'Local Test Tea',1500,'Beverage')});await send('menu',{create:item(dosa,'Local Test Dosa',6000,'Kitchen')});
  await send('open',{table:'T01',guests:2},orderId);await send('add',{orderId,menuId:tea,qty:2});
  let s=await send('kot',{orderId});const kot1=s.tickets.filter(t=>t.orderId===orderId&&!t.kind);if(kot1.length!==1||kot1[0].changes[0].qty!==2)throw Error('KOT1 mismatch');
  s=await send('kot',{orderId});if(s.tickets.filter(t=>t.orderId===orderId&&!t.kind).length!==1)throw Error('Duplicate KOT');
  await send('add',{orderId,menuId:dosa,qty:1});s=await send('kot',{orderId});const kots=s.tickets.filter(t=>t.orderId===orderId&&!t.kind);if(kots.length!==2||kots[1].changes.length!==1||kots[1].changes[0].name!=='Local Test Dosa'||kots[1].changes[0].qty!==1)throw Error('KOT2 repeated sent items');
  const before=s.jobs.length,kitchenBefore=s.jobs.filter(j=>j.copy==='KITCHEN').length;
  s=await send('invoice',{orderId,mode:'whole'});const bill=s.invoices.find(i=>i.orderId===orderId);s=await send('billPrint',{invoiceId:bill.id});s=await send('billPrint',{invoiceId:bill.id});
  if(s.jobs.length!==before+1||s.jobs.filter(j=>j.copy==='KITCHEN').length!==kitchenBefore)throw Error('Bill created duplicate or kitchen work');
  if(s.jobs.filter(j=>kots.some(t=>t.id===j.ticketId)).length!==4)throw Error('Missing destination copy');
  await send('pay',{invoiceId:bill.id,method:'Cash',amount:bill.total,received:bill.total});
  return {kot1:'2 teas / two destination jobs',kot2:'1 dosa only / two destination jobs',repeatSendDeduplicated:true,bill:'one counter job, no kitchen job',repeatBillDeduplicated:true,mode:'simulation - no paper submitted',totalPaise:bill.total};
 }catch(e){return {error:String(e)};}})()`);
 if(!orderFlow||orderFlow.error)throw Error('Packaged IPC order flow failed: '+JSON.stringify(orderFlow));
 console.log('PACKAGED_IPC_ORDER_PASS',JSON.stringify(orderFlow));
 const closed=new Promise(r=>app.once('exit',r));await evaluate('window.close()').catch(()=>{});socket.close();await Promise.race([closed,new Promise((_,j)=>setTimeout(()=>j(Error('POS did not close')),10000))]);
 if(!(await api('/health')).ok)throw Error('Hub stopped when POS closed');
 app=start(pos,args);await connect();await until(()=>evaluate("!!document.querySelector('.login-panel')"),'reopened POS');
 await stop(hub);await until(()=>evaluate("document.body.innerText.includes('Hub unavailable')"),'disconnected indicator');
 hub=start(runtime,[hubFile]);await until(()=>api('/health'),'restarted hub ready');
 if(JSON.stringify((await api('/v1/state')).shifts)!==shifts)throw Error('Records changed after hub termination');
 await until(()=>evaluate("document.body.innerText.includes('Hub connected')"),'reconnected indicator');
 console.log('PACKAGED_LIFECYCLE_PASS: production assets, duplicate POS, close/reopen without hub stop, hub failure/restart, indicator recovery, committed shift preservation');
}finally{socket?.close();for(const child of children.reverse())await stop(child);}

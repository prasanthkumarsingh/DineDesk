import {strict as assert} from 'node:assert';
import {spawn} from 'node:child_process';
import {existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {basename,join,resolve} from 'node:path';
import {pbkdf2Sync,randomUUID} from 'node:crypto';
import {floorCapabilities} from '../packages/contracts/src/floor';
import {SQLiteStore} from '../packages/db-sqlite/src/index';
import {createServer} from 'vite';

import {createHub} from '../services/outlet-hub/src/server';
import {setStaffPin} from '../services/outlet-hub/src/auth';
import {roleTemplate} from '../packages/contracts/src/branch-config';

const dir=resolve('artifacts','workspace-browser-'+Date.now());
mkdirSync(dir,{recursive:true});
const legacy=process.argv.includes('--legacy-floor');
const settingsOnly=process.argv.includes('--settings-only');
const noPolicy=process.argv.includes('--no-policy');
const ownerId=randomUUID(),dbPath=join(dir,'branch.db');
const initial=new SQLiteStore(dbPath,{empty:!legacy,branchActivation:true});
const {tenantId,outletId}=initial.read();
const binding=JSON.stringify({
 restaurantId:tenantId,branchId:outletId,restaurantName:'Disposable Cafe',branchName:'Beach Road',deviceSecret:'a'.repeat(64),
});
if(legacy){
 initial.db.prepare('INSERT INTO pos_activation(id,binding) VALUES(1,?)').run(binding);
}else initial.bindActivatedBranch({restaurantId:tenantId,branchId:outletId},binding);
initial.close();
const hub=createHub(dbPath,'fixture',{empty:true,activation:{url:'',key:'',protect:value=>value}});
const state=hub.store.read();
const salt='ab'.repeat(16);
const owner={id:'pos-owner:'+ownerId,name:'Anita',role:'Cashier',active:true,permissions:roleTemplate('Cashier'),credential:{
 salt,hash:pbkdf2Sync('9273',Buffer.from(salt,'hex'),210000,32,'sha256').toString('hex'),
}};
hub.staffControl.owner.sync({restaurantId:tenantId,branchId:outletId,code:'POS-42',owners:[ownerId],policyActive:true},{restaurantId:tenantId,branchId:outletId});
const manager={id:'kumar-01',name:'Kumar',role:'Manager',active:true,permissions:{...roleTemplate('Manager'),price:{mode:'allowed'}}};
setStaffPin(hub.store,manager.id,'7461');
const duplicate={...manager,id:'kumar-02',role:'Cashier',permissions:{...roleTemplate('Cashier'),discount:{mode:'approval'}}},disabled={...manager,id:'disabled',name:'Disabled cashier',active:false};
setStaffPin(hub.store,duplicate.id,'7462');
setStaffPin(hub.store,disabled.id,'7463');
hub.store.policy.apply({restaurantId:state.tenantId,branchId:state.outletId,version:1,staff:[manager,duplicate,disabled,owner]});
await hub.app.listen({host:'127.0.0.1',port:0});
const address=hub.app.server.address();
assert(address&&typeof address!=='string');
Object.assign(process.env,{HUB_ADMIN_URL:'http://127.0.0.1:'+address.port,HUB_TOKEN:'fixture',HUB_DB_PATH:join(dir,'unused.db')});
const pos=await createServer({configFile:resolve('apps/pos-desktop/vite.config.ts'),cacheDir:join(dir,'vite-pos'),server:{host:'127.0.0.1',port:0},logLevel:'silent'});
await pos.listen();

writeFileSync(join(dir,'floor.html'),'<div id="root"></div><script type="module" src="./floor.tsx"></script>');
writeFileSync(join(dir,'floor.tsx'),`
import {createRoot} from 'react-dom/client';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {FloorTables} from '/apps/company-admin/src/FloorTables';
import {StaffPermissions} from '/apps/company-admin/src/StaffPermissions';
import '/apps/company-admin/src/style.css';
import '/apps/company-admin/src/cloud.css';
function from(table){
 const query={select:()=>query,eq:()=>query,abortSignal:()=>query,maybeSingle:async()=>await (await fetch('/fixture-counter-config?table='+table)).json()};
 return query;
}
const db={from,rpc:async(name,params)=>await (await fetch('/fixture-floor',{method:'POST',body:JSON.stringify({name,params})})).json()};
const restaurant={id:'${state.tenantId}',name:'Disposable Cafe',branches:[{id:'${state.outletId}',name:'Beach Road'}]};
createRoot(document.getElementById('root')).render(<QueryClientProvider client={new QueryClient()}><main className="owner-main">
 {${settingsOnly}?<StaffPermissions db={db} restaurant={restaurant} section="settings"/>:<FloorTables db={db} restaurant={restaurant}/>}
 </main></QueryClientProvider>);
`);
const requireAdmin=createRequire(resolve('apps/company-admin/package.json'));
let desired:{version:number;tables:typeof state.tables;sections:string[]}|undefined=legacy?{version:0,tables:state.tables.map(table=>table.id==='T04'?{...table,seats:0}:table),sections:['Indoor','Outdoor','Family']}:undefined;
let online=true,error:string|null=null,canDisable=!legacy;
let floorReads=0;
const occupied=()=>hub.store.read().orders.filter(order=>order.status==='open').map(order=>order.table);
const portal=await createServer({
 configFile:false,cacheDir:join(dir,'vite-floor'),optimizeDeps:{entries:[join(dir,'floor.html')]},esbuild:{jsx:'automatic'},logLevel:'silent',
 resolve:{dedupe:['react','react-dom'],alias:{'@tanstack/react-query':requireAdmin.resolve('@tanstack/react-query').replace('.cjs','.js')}},
 server:{host:'127.0.0.1',port:0,watch:{ignored:['**/artifacts/**']}},
 plugins:[{name:'disposable-floor-rpc',configureServer(server){
  server.middlewares.use('/fixture-counter-config',(req,res)=>{
   const state=hub.store.read();
   const applied_configuration={settings:state.settings,menu:state.menu,tables:state.tables,availability:state.availability?.map(row=>({menuId:row.menu_item_id,channel:row.channel,enabled:row.is_enabled}))};
   res.setHeader('content-type','application/json');
   if(req.url?.includes('table=branch_business_records')){
    res.end(JSON.stringify({data:{body:{settings:state.settings,menu:state.menu,tables:state.tables,availability:state.availability},received_at:new Date().toISOString()}}));return;
   }
   if(noPolicy){res.end(JSON.stringify({data:null}));return;}
   res.end(JSON.stringify({data:{version:1,applied_version:1,active:true,last_contact:new Date().toISOString(),applied_configuration,policy:{staff:[]}}}));
  });
  server.middlewares.use('/fixture-floor',async(req,res)=>{
   let raw='';for await(const chunk of req)raw+=chunk;
   const {name,params}=JSON.parse(raw);
   let result;
   if(params.target_branch!==state.outletId||params.target_restaurant!==state.tenantId){result={error:{message:'Wrong fixture branch'}};}
   else if(name==='save_branch_floor'){
    if(params.new_tables.some((table:any)=>table.archived&&occupied().includes(table.id))){
     result={error:{message:'Close or move the open order before archiving this table'}};
    }else {
     desired={version:params.expected_version+1,tables:params.new_tables,sections:params.new_sections??desired?.sections??[]};
     error=null;
     if(online)try{hub.store.applyFloor(desired.version,desired.tables);}catch(e){error=(e as Error).message;}
     result={data:desired.version};
    }
   }else{floorReads++;result={data:{version:desired?.version??0,applied_version:hub.store.floorVersion(),tables:desired?.tables??[],sections:desired?.sections??[],occupied:[...occupied(),...(canDisable?[floorCapabilities]:[])],last_error:error}};}
   res.setHeader('content-type','application/json');res.end(JSON.stringify(result));
  });
 }}],
});
await portal.listen();
const localUrl=(server:typeof portal)=>{
 const address=server.httpServer!.address();
 assert(address&&typeof address!=='string');
 return 'http://127.0.0.1:'+address.port;
};
const chrome='C:/Program Files/Google/Chrome/Application/chrome.exe';
const profile=join(dir,'chrome');
const child=spawn(chrome,['--headless=new','--disable-gpu','--no-first-run','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{windowsHide:true,stdio:'ignore'});
let socket:WebSocket|undefined;
const pages:WebSocket[]=[];
const sleep=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));
async function wait(label:string,check:()=>unknown|Promise<unknown>){
 const deadline=Date.now()+75000;
 while(Date.now()<deadline){
  try{if(await check())return;}catch(error){
   if(!(error instanceof Error)||!/Inspected target navigated|Execution context was destroyed/.test(error.message))throw error;
  }
  await sleep(150);
 }
 throw Error('Browser timed out waiting for '+label);
}
let seq=0;
const pending=new Map<number,(message:any)=>void>();
const send=(method:string,params:unknown={})=>new Promise<any>((resolve,reject)=>{
 const id=++seq;
 const timer=setTimeout(()=>{pending.delete(id);reject(Error('Browser command timed out: '+method));},45000);
 pending.set(id,message=>{clearTimeout(timer);message.error?reject(Error(message.error.message)):resolve(message.result);});
 socket!.send(JSON.stringify({id,method,params}));
});
async function evaluate(expression:string){
 const result=await send('Runtime.evaluate',{expression,returnByValue:true});
 if(result.exceptionDetails)throw Error(result.exceptionDetails.text);
 return result.result.value;
}
const text=(value:string)=>evaluate('document.body?.innerText.includes('+JSON.stringify(value)+')');
const field=(selector:string,value:string)=>evaluate(`(()=>{
 const el=document.querySelector(${JSON.stringify(selector)});
 const prototype=el instanceof HTMLSelectElement?HTMLSelectElement.prototype:HTMLInputElement.prototype;
 Object.getOwnPropertyDescriptor(prototype,'value').set.call(el,${JSON.stringify(value)});
 el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));
})()`);
const click=(label:string)=>evaluate(`[...document.querySelectorAll('button')].find(el=>el.textContent.trim()===${JSON.stringify(label)}).click()`);
const shot=async(filename:string)=>writeFileSync(join(dir,filename),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
async function openPage(port:string){
 const target=await (await fetch('http://127.0.0.1:'+port+'/json/new?about:blank',{method:'PUT'})).json();
 const page=new WebSocket(target.webSocketDebuggerUrl);
 pages.push(page);
 await new Promise<void>((resolve,reject)=>{page.onopen=()=>resolve();page.onerror=reject;});
 page.onmessage=event=>{const message=JSON.parse(String(event.data));if(message.method==='Runtime.exceptionThrown')console.error(message.params.exceptionDetails.exception?.description||message.params.exceptionDetails.text);pending.get(message.id)?.(message);pending.delete(message.id);};
 return page;
}
try{
 await wait('Chrome DevTools',()=>existsSync(join(profile,'DevToolsActivePort')));
 const port=readFileSync(join(profile,'DevToolsActivePort'),'utf8').split('\n')[0].trim();
 const portalPage=await openPage(port);
 const posPage=await openPage(port);
 const onPOS=async(work:()=>Promise<void>)=>{
  socket=posPage;
  try{await send('Page.bringToFront');await work();}
  catch(error){console.error(await evaluate('location.href + " " + document.body?.innerText.slice(0,900)').catch(()=>''));throw error;}
  finally{socket=portalPage;await send('Page.bringToFront');}
 };
 socket=portalPage;
 await send('Page.bringToFront');
 await send('Page.enable');await send('Runtime.enable');
 const floorUrl=localUrl(portal)+'/artifacts/'+basename(dir)+'/floor.html';
 assert.equal((await fetch(floorUrl)).status,200);
 const navigation=await send('Page.navigate',{url:floorUrl});assert(!navigation.errorText,navigation.errorText);
 console.log('Checking Floor & Tables screen');
 await wait('branch selector',()=>evaluate('!!document.querySelector("select")'));
 await field('select',state.outletId);
 if(settingsOnly){
  await wait('settings and menu ready',()=>text('Last received counter settings and menu'));
  await evaluate(`[...document.querySelectorAll('summary')].find(el=>el.textContent==='Last received counter settings and menu').click()`);
  await wait('current snapshot expanded',()=>text('Counter status'));
 }else await wait('initial floor',()=>text(legacy?'T01':'No tables yet.'));
 await onPOS(async()=>{
  console.log('Checking POS login and floor screen');
 await send('Page.enable');await send('Runtime.enable');
 await send('Emulation.setDeviceMetricsOverride',{width:1200,height:850,deviceScaleFactor:1,mobile:false});
 await send('Page.navigate',{url:localUrl(pos)});
 await wait('POS directory',()=>evaluate('[...document.querySelectorAll("option")].some(el=>el.value==="kumar-01")'));
 assert.equal(await evaluate('document.querySelectorAll("form input").length'),1);
 assert.equal(await evaluate('document.querySelectorAll("form select").length'),1);
 assert.equal(await evaluate('[...document.querySelectorAll("select option")].filter(el=>el.textContent.startsWith("Kumar")).length'),2);
 assert.equal(await evaluate('[...document.querySelectorAll("select option")].some(el=>el.value==="disabled")'),false);
 await shot('staff-sign-in.png');
 await wait('read-only branch code',async()=>{
  if(await evaluate('document.querySelector("input[readonly]")?.value==="POS-42"'))return true;
  await evaluate(`[...document.querySelectorAll('button')].find(el=>el.textContent.trim()==='Owner sign-in')?.click()`);
  return false;
 });
 await shot('owner-sign-in.png');
 await field('input[name="ownerPin"]','9273');await click('Sign in');
 await wait('owner sees empty floor',()=>text(legacy?'T01':'This branch has no floor tables yet.'));
 await send('Runtime.evaluate',{expression:'sessionStorage.clear()'});
 await send('Page.reload');
 await wait('staff sign-in after clearing session',()=>evaluate('[...document.querySelectorAll("option")].some(el=>el.value==="kumar-01")'));
 await field('select','kumar-01');
 await field('input[type="password"]','0000');await click('Sign in');
 await wait('wrong PIN rejection',()=>text('Incorrect staff PIN'));
 await field('input[type="password"]','7461');await click('Sign in');
 await wait('correct PIN and empty floor',()=>text(legacy?'T01':'This branch has no floor tables yet.'));
 await evaluate('document.querySelector("[aria-controls=workspace-menu]").click()');
 await wait('signed in operator displayed',async()=>await text('Kumar')&&await text('Manager')&&await text('Lock / Switch user'));
 await shot('signed-in-operator.png');
 await evaluate('document.querySelector("#workspace-menu").close()');
 });
 if(settingsOnly){
  await onPOS(async()=>{
   await evaluate(`[...document.querySelectorAll('nav a')].find(link=>link.textContent.trim()==='Menu').click()`);
   await wait('POS menu',()=>text('Paneer tikka'));
   await evaluate(`[...document.querySelectorAll('tbody tr')].find(row=>row.innerText.includes('Paneer tikka')).querySelector('button').click()`);
   await field('[role=dialog] input[name=name]','Fixture POS menu rename');
   await click('Save menu item');
   await wait('local POS menu change',()=>text('Fixture POS menu rename'));
  });
  await wait('portal reflects POS rename without navigation',()=>evaluate(`[...document.querySelectorAll('details[open]')].some(row=>row.innerText.includes('Fixture POS menu rename'))`));
  assert.equal(hub.store.read().menu[0].name,'Fixture POS menu rename');
  await shot('counter-menu-refreshed.png');
  assert.equal(await evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Save business settings and prepared menu changes')?.disabled`),true);
  await click('Reload received settings and discard unsaved changes');
  await wait('fresh owner draft can be saved',()=>evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Save business settings and prepared menu changes')?.disabled===false`));
 }
 if(!settingsOnly&&!process.argv.includes('--operator-only')){
 const posHas=(name:string)=>evaluate('[...document.querySelectorAll("button.table-open")].some(el=>el.getAttribute("aria-label")==='+JSON.stringify('Open table '+name)+')');
 if(!legacy){
 await click('Add table range');
 await field('input[placeholder="AC Hall"]','AC Hall');
 await field('input[placeholder="T"]','T');
 await field('.floor-range-grid label:nth-of-type(4) input','3');
 await field('.floor-range-grid label:nth-of-type(5) input','4');
 await wait('range preview',()=>text('3 tables'));
 await field('.floor-range-grid label:nth-of-type(4) input','0');
 await wait('reversed range rejected',()=>text('From must be less than or equal to To.'));
 await field('.floor-range-grid label:nth-of-type(4) input','3');
 const grid=()=>evaluate('getComputedStyle(document.querySelector(".floor-range-grid")).gridTemplateColumns.split(" ").length');
 await send('Emulation.setDeviceMetricsOverride',{width:1200,height:860,deviceScaleFactor:1,mobile:false});
 assert.equal(await grid(),5);
 await field('input[maxlength="500"]','Open AC Hall');
 await shot('owner-floor-range.png');
 await send('Emulation.setDeviceMetricsOverride',{width:390,height:790,deviceScaleFactor:1,mobile:false});
 assert.equal(await grid(),2);
 assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth'),true);
 await shot('owner-floor-mobile.png');
 await send('Emulation.clearDeviceMetricsOverride');
 await field('input[maxlength="500"]','Open AC Hall');
 await click('Create tables');
 await wait('saved range',()=>text('Applied at counter'));
 const [t1,t2,t3]=hub.store.read().tables;
 assert.deepEqual([t1.name,t2.name,t3.name],['T01','T02','T03']);
 await onPOS(()=>wait('T01 to T03 appear at POS',async()=>await posHas('T01')&&await posHas('T02')&&await posHas('T03')));
 }
 const [t1,,t3]=hub.store.read().tables;
 const rowAction=(name:string,action:string)=>evaluate(`[...[...document.querySelectorAll('tbody tr')].find(el=>el.cells[0].textContent===${JSON.stringify(name)}).querySelectorAll('button')].find(el=>el.textContent===${JSON.stringify(action)}).click()`);
 const reason=()=>field('[role=dialog] input[maxlength="500"]','Update the floor');
 await rowAction('T01','Edit');
 await wait('named edit dialog',()=>evaluate(`document.querySelector('[role=dialog] h2')?.innerText.includes('T01')`));
 if(legacy){
  assert.equal(hub.store.read().tables.length,20);
  assert.equal(JSON.parse(String(hub.store.db.prepare("SELECT body FROM dining_tables WHERE id='T01'").get()?.body)).seats,2);
  assert.equal(desired?.tables.find(row=>row.id==='T01')?.seats,2);
  assert.equal(await evaluate(`document.querySelector('input[name=seats]').value`),'2');
  assert.equal(await text('Enter a reason for this change.'),true);
  assert.equal(await evaluate(`document.querySelector('[role=dialog] button.primary').disabled`),true);
  await shot('legacy-edit-table.png');
  await click('Cancel');
  const before=floorReads;
  assert.equal(await text('Update the outlet hub and wait for it to sync.'),true);
  assert.equal(await evaluate(`[...document.querySelectorAll('tbody tr')][0].querySelectorAll('button')[1].disabled`),true);
  await rowAction('T04','Edit');
  assert.equal(desired?.tables.find(row=>row.id==='T04')?.seats,0);
  assert.equal(await evaluate(`document.querySelector('input[name=seats]').value`),'');
  await click('Cancel');
  canDisable=true;
  await wait('hub has advertised capability',async()=>floorReads>before&&!await text('Update the outlet hub and wait for it to sync.'));
  await rowAction('T01','Edit');
  await field('input[name="seats"]','5');
 }
 await field('input[name="name"]','Window');
 await reason();
 assert.equal(await evaluate(`document.querySelector('[role=dialog] button.primary').disabled`),false);
 await click('Save changes');
 await wait('renamed table',()=>text('Window'));
 assert.equal(hub.store.read().tables[0].name,'Window');
 assert.equal(hub.store.read().tables[0].id,t1.id);
 if(legacy){
  assert.equal(JSON.parse(String(hub.store.db.prepare("SELECT body FROM dining_tables WHERE id='T01'").get()?.body)).seats,5);
  assert.equal(hub.store.read().tables.find(row=>row.id==='T04')?.seats,undefined);
  await onPOS(()=>wait('updated seats on POS',()=>evaluate(`document.querySelector('button[aria-label="Open table Window"]')?.innerText.includes('5 seats')`)));
 }
 await onPOS(()=>wait('POS shows the new label with the old label gone',async()=>await posHas('Window')&&!await posHas('T01')));
 // The legacy demo fixture has an open order at T02. Test new-order
 // availability on a free table and leave those historical orders intact.
 const toggleName=legacy?'T03':'T02';
 const portalHasAction=(action:string)=>evaluate(`[...document.querySelectorAll('tbody tr')].find(row=>row.cells[0].textContent===${JSON.stringify(toggleName)})?.innerText.includes(${JSON.stringify(action)})`);
 const posDisabled=(disabled:boolean)=>evaluate(`[...document.querySelectorAll('button.table-open')].find(button=>button.getAttribute('aria-label')===${JSON.stringify('Open table '+toggleName)})?.disabled===${disabled}`);
 const storedTable=()=>hub.store.read().tables.find(table=>(table.name||table.id)===toggleName);
 assert.equal(occupied().includes(storedTable()!.id),false);
 await rowAction(toggleName,'Disable');await reason();await click('Confirm disable');
 await wait('disabled table',()=>portalHasAction('Enable'));
 assert.equal(storedTable()?.disabled,true);
 await onPOS(()=>wait('POS blocks a new order on the disabled table',()=>posDisabled(true)));
 await rowAction(toggleName,'Enable');await reason();await click('Confirm enable');
 await wait('enabled table',()=>portalHasAction('Disable'));
 assert.equal(storedTable()?.disabled,false);
 await onPOS(()=>wait('POS enables the table again',()=>posDisabled(false)));
 await rowAction('T03','Edit');
 await evaluate(`[...document.querySelectorAll('[role="dialog"] button')].find(button=>button.textContent==='Remove from floor\u2026').click()`);
 await wait('named removal confirmation',()=>text('Remove T03 from Beach Road?'));
 await shot('table-removal.png');
 await reason();await click('Remove from floor');
 await wait('archived table',()=>evaluate("![...document.querySelectorAll('tbody tr')].some(row=>row.cells[0].textContent==='T03')"));
 assert.equal(hub.store.read().tables[2].archived,true);
 assert.equal(JSON.parse(String(hub.store.db.prepare('SELECT body FROM dining_tables WHERE id=?').get(t3.id)?.body)).archived,true);
 await onPOS(()=>wait('POS removes the archived table',async()=>!await posHas('T03')));
 if(legacy){
  const login=(await hub.app.inject({method:'POST',url:'/v1/staff/login',headers:{authorization:'Bearer fixture'},payload:{staff:'kumar-01',pin:'7461'}})).json();
  const managerHeaders={authorization:'Bearer fixture','x-staff-session':login.session};
  const enrollment=(await hub.app.inject({method:'POST',url:'/v1/device-enrollments',headers:managerHeaders,payload:{}})).json();
  const paired=(await hub.app.inject({method:'POST',url:'/v1/enrollment/redeem',payload:{token:enrollment.token}})).json();
  const waiterHeaders={authorization:'Bearer '+paired.token};
  const waiter=(await hub.app.inject({method:'POST',url:'/v1/waiter/login',headers:waiterHeaders,payload:{staff:'kumar-01',pin:'7461'}})).json();
  const snapshot=await hub.app.inject({url:'/v1/waiter/state',headers:{...waiterHeaders,'x-staff-session':waiter.session}});
  assert.equal(snapshot.statusCode,200);
  assert(!snapshot.json().tables.some((table:any)=>table.id==='T03'));
  await onPOS(async()=>{
   await evaluate(`[...document.querySelectorAll('nav a')].find(link=>link.textContent.trim().startsWith('Orders')).click()`);
   await wait('historic bill visible',()=>text('INV-00001'));
   await evaluate(`[...document.querySelectorAll('tr')].find(row=>row.innerText.includes('INV-00001')).querySelector('button').click()`);
   await wait('historic bill opened',()=>evaluate(`!!document.querySelector('[role="dialog"]')`));
   await evaluate(`document.querySelector('[aria-label="Close dialog"]').click()`);
   await evaluate(`[...document.querySelectorAll('nav a')].find(link=>link.textContent.trim()==='Tables').click()`);
  });
 }
 await shot('owner-floor.png');
 online=false;
 await rowAction('Window','Edit');await field('input[name="name"]','Window seat');
 await reason();await click('Save changes');
 await wait('pending offline edit',()=>text('Waiting for counter'));
 assert.equal(hub.store.read().tables[0].name,'Window');
 assert(desired);
 online=true;
 hub.store.applyFloor(desired.version,desired.tables);
 const revision=hub.store.read().revision;
 hub.store.applyFloor(desired.version,desired.tables);
 assert.equal(hub.store.read().revision,revision);
 await wait('floor acknowledgment',()=>text('Applied at counter'));

 await onPOS(async()=>{
  await wait('POS shows the offline edit after reconnect',()=>text('Window seat'));
  await shot('pos-floor.png');
 });
 }
 if(legacy&&!settingsOnly)await onPOS(async()=>{
  const route=(label:string)=>evaluate(`[...document.querySelectorAll('nav a')].find(link=>link.textContent.trim()===${JSON.stringify(label)}).click()`);
  await route('Menu');
  await wait('previously sold item on menu',()=>text('Paneer tikka'));
  const bill=hub.store.read().invoices.find(row=>row.id==='INV-00001');
  await evaluate(`[...document.querySelectorAll('tbody tr')].find(row=>row.innerText.includes('Paneer tikka')).querySelectorAll('button')[1].click()`);
  await wait('branch menu removal dialog',()=>text('Remove Paneer tikka from Beach Road?'));
  await field('[role=dialog] input[name=reason]','Fixture removal');
  await click('Remove from menu');
  await wait('sold menu item archived',()=>hub.store.read().menu.find(item=>item.name==='Paneer tikka')?.archived===true);
  assert.deepEqual(hub.store.read().invoices.find(row=>row.id==='INV-00001'),bill);
  const switchUser=async(id:string,pin:string)=>{
   await evaluate("document.querySelector('button.staff').click()");
   await wait('staff chooser',()=>evaluate('!!document.querySelector(".login select")'));
   await field('.login select',id);await field('.login input[type=password]',pin);await click('Sign in');
   await wait('identity restored',()=>text('Lock / Switch user'));
  };
  await switchUser('kumar-02','7462');
  await route('Approvals');
  await wait('approval form',()=>text('Request or perform an exception'));
  await field('input[type=number]','10');await field('.content input[required]:not([type])','Fixture discount');
  await click('Submit under applied branch policy');
  await wait('approval request',()=>text('Approve with owner PIN'));
  await click('Approve with owner PIN');
  await field('input[type=password]','9273');await click('Approve this request');
  await wait('approved request',()=>text('Execute as original requester'));
  assert.equal(await evaluate("document.querySelector('button.staff').innerText.includes('Cashier')"),true);
  await click('Execute as original requester');
  await wait('executed discount',()=>hub.store.policy.list('staff_exceptions').some(event=>event.action==='discount'&&event.approvedBy?.name==='Anita'));
  await switchUser('kumar-01','7461');await route('Approvals');
  await wait('audit activity',async()=>await text('Exceptions received locally')&&hub.store.policy.list('staff_exceptions').some(event=>event.action==='discount'));
  await wait('discount audit rendered',()=>evaluate(`[...document.querySelectorAll('details')].some(row=>row.textContent.includes('Approved by Anita'))`));
  await evaluate(`(()=>{const row=[...document.querySelectorAll('details')].find(row=>row.textContent.includes('Approved by Anita')&&row.textContent.includes('Performed by Kumar'));row.open=true;row.scrollIntoView({block:'center'})})()`);
  await shot('approval-audit.png');
 });
 console.log('Passed browser floor editor and POS login with a disposable hub and fixture cloud transport. '+dir);
}catch(error){
 if(socket)console.error(await evaluate('location.href + " " + document.body?.innerText.slice(0,600)').catch(()=>''));
 throw error;
}finally{
 for(const page of pages)page.close();
 child.kill();await Promise.all([portal.close(),pos.close()]);await hub.app.close();
}

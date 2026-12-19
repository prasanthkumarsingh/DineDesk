import {hubConfig} from '../../../services/outlet-hub/src/config';
import {app,BrowserWindow,ipcMain} from 'electron';
import {join} from 'node:path';
import {mkdirSync,writeFileSync} from 'node:fs';
import {createHub} from '../../../services/outlet-hub/src/server';
import {windowsActivationProtector} from '../../../services/outlet-hub/src/activation';
import {setStaffPin} from '../../../services/outlet-hub/src/auth';
import {commandSchema} from '../../../packages/contracts/src/index';
import {roleTemplate} from '../../../packages/contracts/src/branch-config';
let hub:ReturnType<typeof createHub>;let win:BrowserWindow;
const smoke=process.argv.includes('--smoke-test');
const activationSmokePort=smoke ? Number(process.env.DINEDESK_ACTIVATION_SMOKE_PORT) : 0;
if(smoke){const dataPath=join(process.cwd(),'artifacts','smoke-data');mkdirSync(dataPath,{recursive:true});app.setPath('userData',dataPath);}
const primary=smoke||app.requestSingleInstanceLock();
if(!primary)app.quit();
app.on('second-instance',()=>{if(win){if(win.isMinimized())win.restore();win.show();win.focus();}});
app.whenReady().then(async()=>{
 if(!primary)return;
 if(app.isPackaged)process.env.DINEDESK_INSTALLED='1';
 let base:string,adminToken:string;
 if(smoke){hub=createHub(join(app.getPath('userData'),'dinedesk.db'),undefined,activationSmokePort?{
  empty:true,activation:{url:`http://127.0.0.1:${activationSmokePort}`,key:'sb_publishable_isolated_fixture',protect:windowsActivationProtector},
  printer:{async list(){return {identity:'Activation test fixture',printers:[]};},async submit(){throw Error('Physical printing is disabled in the activation fixture.');}},
 }:{});await hub.app.listen({host:'127.0.0.1',port:0});const address=hub.app.server.address();if(!address||typeof address==='string')throw new Error('Hub failed');base=`http://127.0.0.1:${address.port}`;adminToken=hub.token;}
 else {const config=app.isPackaged?{port:4310,token:''}:hubConfig();base=(!app.isPackaged&&process.env.HUB_ADMIN_URL)||`http://127.0.0.1:${config.port}`;adminToken=config.token;}
 let staffSession='';let smokeCommandDelay=0,smokeRejectNext=false;
 const request=async(path:string,body?:unknown,timeout=8000)=>{if(app.isPackaged&&!smoke)adminToken=require('node:fs').readFileSync(join(process.env.ProgramData||'C:\\ProgramData','DineDesk','hub','admin-token'),'utf8').trim();const response=await fetch(base+path,{method:body?'POST':'GET',headers:{authorization:`Bearer ${adminToken}`,'x-staff-session':staffSession,'content-type':'application/json'},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(timeout)});const data=await response.json();if(!response.ok)throw new Error(data.error);return data;};
 const validateSender=(event:Electron.IpcMainInvokeEvent)=>{if(event.sender!==win.webContents||event.senderFrame!==win.webContents.mainFrame)throw new Error('Unauthorized IPC sender');};
 ipcMain.handle('hub:status',async(event)=>{validateSender(event);try{const response=await fetch(base+'/health',{signal:AbortSignal.timeout(2000)});const health=await response.json();if(!response.ok||health.service!=='outlet-hub'||!health.ok)throw Error('Unexpected hub health response');await request('/v1/staff/session');return {ok:true,address:base,version:health.version,printing:health.printing};}catch(error){return {ok:false,address:base,error:String(error)+(error instanceof Error&&error.cause?' ('+String(error.cause)+')':''),printing:'simulated'};}});
 ipcMain.handle('printers:list',async(event)=>{validateSender(event);return request('/v1/printers',undefined,50000);});
 ipcMain.handle('pos:activation',async(event,input:unknown)=>{
  validateSender(event);
  return request('/v1/activation',input,45000);
 });
 ipcMain.handle('waiter:pairing',async(event,create:boolean)=>{validateSender(event);return request('/v1/pairing',create?{}:undefined);});
 ipcMain.handle('waiter:setup',async(event)=>{validateSender(event);return request('/v1/pairing/setup',{});});
 ipcMain.handle('business:import',async(event,envelope,dryRun)=>{validateSender(event);return request('/v1/import',{envelope,dryRun});});
 ipcMain.handle('reports:read',async(event,query)=>{validateSender(event);return request('/v1/reports',query);});
 ipcMain.handle('staff:control',async(event,path:string,body:unknown)=>{validateSender(event);if(!['/v1/owner/authorize','/v1/owner/branch','/v1/owner/login','/v1/staff/control','/v1/sync/status','/v1/kitchen-devices','/v1/staff/reset','/v1/approvals'].includes(path)&&!/^\/v1\/approvals\/[0-9a-f-]{36}(?:\/execute)?$/.test(path)&&!/^\/v1\/kitchen-devices\/[0-9a-f-]{36}\/disable$/.test(path))throw Error('Unsupported staff action');const result=await request(path,body,20000);if(path==='/v1/owner/authorize'||path==='/v1/owner/login')staffSession=result.session;return result;});
 ipcMain.handle('staff:directory',async(event)=>{validateSender(event);return request('/v1/staff/directory');});
 ipcMain.handle('staff:session',async(event)=>{validateSender(event);return (await request('/v1/staff/session'))??undefined;});
 ipcMain.handle('staff:logout',async(event)=>{validateSender(event);const pending=request('/v1/staff/logout',{});staffSession='';await pending;});
 ipcMain.handle('staff:login',async(event,staff:string,pin:string)=>{validateSender(event);const result=await request('/v1/staff/login',{staff,pin});staffSession=result.session;return {actor:result.actor,name:result.name,role:result.role,policyVersion:result.policyVersion,permissions:result.permissions};});
 ipcMain.handle('state:read',(event)=>{validateSender(event);return request('/v1/state');});ipcMain.handle('command:execute',async(event,c)=>{validateSender(event);if(smoke&&smokeCommandDelay){const delay=smokeCommandDelay;smokeCommandDelay=0;await new Promise(resolve=>setTimeout(resolve,delay));}if(smoke&&smokeRejectNext){smokeRejectNext=false;throw new Error('Hub temporarily unavailable');}return request('/v1/commands',commandSchema.parse(c));});
 win=new BrowserWindow({icon:join(__dirname,'../dist/dinedesk.png'),width:1366,height:768,minWidth:1024,minHeight:700,show:!smoke,title:'DineDesk POS',backgroundColor:'#f7f8fa',webPreferences:{preload:join(__dirname,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true,backgroundThrottling:!smoke,offscreen:smoke}});
 win.webContents.setWindowOpenHandler(()=>({action:'deny'}));win.webContents.on('will-navigate',(event,url)=>{if(url!==win.webContents.getURL())event.preventDefault();});
 if(!app.isPackaged&&process.env.DINEDESK_DEV_URL)await win.loadURL('http://127.0.0.1:5173');else await win.loadFile(join(__dirname,'../dist/index.html'));
 if(smoke){try{
  const waitFor=async(selector:string)=>win.webContents.executeJavaScript(`new Promise((resolve,reject)=>{const until=Date.now()+10000;const tick=()=>{if(document.querySelector(${JSON.stringify(selector)}))resolve(true);else if(Date.now()>until)reject(new Error('UI did not render: '+${JSON.stringify(selector)}));else setTimeout(tick,50);};tick();})`);
  await waitFor('.login-panel');const check=await win.webContents.executeJavaScript("(async()=>({node:typeof require,bridge:typeof window.dinedesk,revision:(await window.dinedesk.read()).revision}))()");if(check.node!=='undefined'||check.bridge!=='object')throw new Error('Renderer isolation / bridge failed');
  if(activationSmokePort){
   const ui=(script:string)=>win.webContents.executeJavaScript(script);
   const click=async(label:string)=>ui(`new Promise((resolve,reject)=>{const until=Date.now()+10000;const tick=()=>{
    const button=[...document.querySelectorAll('button')].find(item=>item.textContent.trim()===${JSON.stringify(label)});
    if(button&&!button.disabled){button.click();resolve(true);}
    else if(Date.now()>until)reject(Error('Missing enabled activation button: '+${JSON.stringify(label)}));else setTimeout(tick,50);
   };tick();})`);
   const preview=async()=>{
    await waitFor('input[spellcheck="false"]');
    if(!await ui("document.querySelector('input[spellcheck=false]').parentElement.innerText.includes('Enter setup code')"))throw Error('Fresh POS did not open on Enter setup code');
    await ui(`(()=>{const input=document.querySelector('input[spellcheck="false"]');
     Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'a'.repeat(64));
     input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    await click('Preview branch');
   };
   await preview();await click('Cancel');await preview();await click('Activate this PC');
   await waitFor('input[name="pin"]');
   if(!await ui("document.querySelector('.login-panel').innerText.includes('Restaurant B · Beach Road')"))throw Error('Assigned branch missing from login');
   const {tenantId:restaurantId,outletId:branchId}=hub.store.read();
   setStaffPin(hub.store,'Meera','1234');
   hub.store.policy.apply({version:1,restaurantId,branchId,staff:[{id:'Meera',name:'Meera',role:'Cashier',active:true,permissions:roleTemplate('Cashier')}]});
   await ui("(async()=>{await window.dinedesk.signIn('Meera','1234');location.hash='/settings';location.reload();})()");
   await waitFor('section[aria-label="Branch activation"]');
   if(!await ui("document.body.innerText.includes('Restaurant B / Beach Road')"))throw Error('Assigned branch missing from Settings');
   console.log('PACKAGED_ACTIVATION_UI_PASS: preview, cancel, activate, local cashier login, Settings');
   win.destroy();
   hub.app.server.closeAllConnections();
   await hub.app.close();
   app.exit(0);return;
  }
  await win.webContents.executeJavaScript("(async()=>{await window.dinedesk.signIn('Meera','1234');const s=await window.dinedesk.read();if(!s.shifts.some(x=>!x.closed))await window.dinedesk.execute({id:crypto.randomUUID(),revision:s.revision,type:'shiftOpen',payload:{opening:200000}});})()");
  await win.webContents.executeJavaScript("sessionStorage.setItem('dinedesk-staff','Meera')");win.webContents.reload();await waitFor('.table-grid');
  const dir=join(process.cwd(),'artifacts');await new Promise(resolve=>setTimeout(resolve,400));writeFileSync(join(dir,'tables-desktop.png'),(await win.webContents.capturePage()).toPNG());
  await win.webContents.executeJavaScript("document.querySelector('.table-card.occupied .table-open').click()");await waitFor('.order-layout');await new Promise(resolve=>setTimeout(resolve,400));writeFileSync(join(dir,'order-desktop.png'),(await win.webContents.capturePage()).toPNG());
  const checkLayout=async()=>{const metrics=await win.webContents.executeJavaScript("({bottom:document.querySelector('.order-buttons').getBoundingClientRect().bottom,height:innerHeight,width:innerWidth,scroll:document.documentElement.scrollWidth})");if(metrics.bottom>metrics.height||metrics.scroll>metrics.width)throw new Error(`Order controls out of viewport: ${JSON.stringify(metrics)}`);console.log('LAYOUT_PASS',JSON.stringify(metrics));};await checkLayout();
  win.setSize(1024,768);await new Promise(resolve=>setTimeout(resolve,400));await checkLayout();writeFileSync(join(dir,'order-tablet.png'),(await win.webContents.capturePage()).toPNG());
  const waitForValue=async(expression:string)=>win.webContents.executeJavaScript(`new Promise((resolve,reject)=>{const until=Date.now()+12000;const tick=()=>{if(${expression})resolve(true);else if(Date.now()>until)reject(new Error('Availability UI did not settle'));else setTimeout(tick,50);};tick();})`);
  const ui=(script:string)=>win.webContents.executeJavaScript(script);
  const click=async(label:string,scope='body',repeat=false)=>ui(`(()=>{const button=[...document.querySelectorAll(${JSON.stringify(scope)}+' button')].find(b=>b.textContent.trim().startsWith(${JSON.stringify(label)}));if(!button||button.disabled)throw Error('Missing enabled button: '+${JSON.stringify(label)});button.click();if(${repeat})button.click();})()`);
  const capture=async(name:string)=>writeFileSync(join(dir,name+'.png'),(await win.webContents.capturePage()).toPNG());
  win.setSize(1366,768);
  await ui(`(async()=>{
   await window.dinedesk.signIn('Manager','2468');
   for(const [id,name,price,station] of [['cashier-tea','Tea',2500,'Drinks'],['cashier-dosa','Dosa',8000,'Kitchen']]){
    const s=await window.dinedesk.read();
    await window.dinedesk.execute({id:crypto.randomUUID(),revision:s.revision,type:'menu',payload:{create:{id,name,price,station,category:'Counter test',veg:true,eligible:true,icon:'',active:true,variants:[{name:'Regular',extra:0}],modifiers:[]}}});
   }
   await window.dinedesk.signIn('Meera','1234');
  })()`);
  await waitForValue("[...document.querySelectorAll('.food-card h4')].some(item=>item.textContent==='Tea')");
  await ui("location.hash='/'");
  await waitFor('.table-grid');
  await ui("document.querySelector('[aria-label=\"Open table T01\"]').click()");
  await waitForValue("document.querySelector('.page-heading h1')?.textContent.includes('T01')");
  await capture('cashier-01-open-table');
  async function addItem(name:string,quantity:number){
   const card=`[...document.querySelectorAll('.food-card')].find(b=>b.querySelector('h4')?.textContent===${JSON.stringify(name)})`;
   for(let i=0;i<quantity;i++){
    await waitForValue(`!${card}.disabled`);
    await ui(`${card}.click()`);
    await waitForValue(`!${card}.disabled && [...document.querySelectorAll('.line-state')].some(line=>line.textContent.includes('Unsent changes'))`);
   }
  }
  await addItem('Tea',2);
  await click('Send KOT','.order-buttons',true);
  await waitForValue("document.querySelector('.line-state')?.textContent.includes('Sent to kitchen')");
  await new Promise(resolve=>setTimeout(resolve,2800));
  await addItem('Dosa',1);
  await click('Send KOT','.order-buttons',true);
  await waitForValue("[...document.querySelectorAll('.line-state')].every(line=>line.textContent.includes('Sent to kitchen'))");
  await new Promise(resolve=>setTimeout(resolve,2800));
  await capture('cashier-02-kot');
  await click('Bill & pay','.order-buttons');
  await waitFor('[role=dialog] .tabs');
  await capture('cashier-03-bill');
  await click('Issue locked invoice','[role=dialog]',true);
  await waitFor('[role=dialog] .payment-overview');
  await click('Print customer bill','[role=dialog]',true);
  await waitForValue("document.body.textContent.includes('Customer bill job saved')");
  await new Promise(resolve=>setTimeout(resolve,2800));
  const beforePayment=await ui("(async()=>{const s=await window.dinedesk.read();const order=s.orders.find(o=>o.table==='T01');const tickets=s.tickets.filter(t=>t.orderId===order.id);return {tickets:tickets.map(t=>({kind:t.kind,items:t.changes.map(c=>[c.name,c.qty]),copies:s.jobs.filter(j=>j.ticketId===t.id).map(j=>j.copy)})),invoice:s.invoices.find(i=>i.orderId===order.id)};})()");
  const expected=[{items:[['Tea',2]],copies:['KITCHEN','COUNTER']},{items:[['Dosa',1]],copies:['KITCHEN','COUNTER']},{kind:'bill',items:[],copies:['COUNTER']}];
  if(JSON.stringify(beforePayment.tickets)!==JSON.stringify(expected.map(({kind,items,copies})=>({kind,items,copies})))||beforePayment.invoice.payments.length||JSON.stringify(beforePayment.invoice.lines.map((l:{name:string;qty:number})=>[l.name,l.qty]))!==JSON.stringify([['Tea',2],['Dosa',1]]))throw Error('Cashier KOT or bill regression');
  await capture('cashier-04-payment');
  const paymentFits="(()=>{const d=document.querySelector('[role=dialog]');const r=d?.getBoundingClientRect();return !!r&&r.top>=0&&r.bottom<=innerHeight+1&&r.left>=0&&r.right<=innerWidth+1;})()";
  win.setSize(1920,1080);
  await waitForValue(paymentFits);
  await capture('cashier-04-payment-1920');
  win.setSize(1366,768);
  win.webContents.setZoomFactor(1.25);
  await waitForValue(paymentFits);
  await capture('cashier-04-payment-125-percent');
  win.webContents.setZoomFactor(1);
  await click('Exact amount','[role=dialog]');
  await waitForValue("[...document.querySelectorAll('.payment-entry button')].some(b=>b.textContent.trim().startsWith('Record Cash payment')&&!b.disabled)");
  await click('Record Cash payment','[role=dialog]',true);
  await waitForValue("document.querySelector('[role=dialog] .payment-overview > div:last-child strong')?.textContent.includes('0.00')");
  const payment=await ui("(async()=>{const s=await window.dinedesk.read();const order=s.orders.find(o=>o.table==='T01');return {status:order.status,payments:s.invoices.find(i=>i.orderId===order.id).payments.length};})()");
  if(payment.status!=='completed'||payment.payments!==1)throw Error('Cashier payment did not settle exactly once');
  await capture('cashier-05-settled');
  console.log('CASHIER_UI_PASS',JSON.stringify({tickets:beforePayment.tickets,payment}));
  await ui("document.querySelector('.dialog-close')?.click()");
  await waitForValue("!document.querySelector('[role=dialog]')");
  await ui("(async()=>{await window.dinedesk.signIn('Manager','2468');sessionStorage.setItem('dinedesk-staff','Manager');location.hash='/availability';})()");
  win.webContents.reload();
  await waitFor('.availability-table tbody tr[data-item-id]');
  const firstRow=`document.querySelector('.availability-table tbody tr[data-item-id]')`;
  const allOn=`${firstRow}.querySelector('[role=switch]').getAttribute('aria-checked')==='true'`;
  const allOff=`${firstRow}.querySelector('[role=switch]').getAttribute('aria-checked')==='false'`;
  await waitForValue(`!${firstRow}.querySelector('[role=switch]').disabled`);
  await win.webContents.executeJavaScript(`if(${allOff})${firstRow}.querySelector('[role=switch]').click()`);await waitForValue(allOn);
  await win.webContents.executeJavaScript(`${firstRow}.querySelector('[role=switch]').click()`);await waitForValue(allOff);
  await win.webContents.executeJavaScript("[...document.querySelectorAll('[role=tab]')].find(b=>b.textContent==='Dine-in').click()");
  await win.webContents.executeJavaScript(`${firstRow}.querySelector('[role=switch]').focus()`);win.webContents.sendInputEvent({type:'keyDown',keyCode:'Space'});win.webContents.sendInputEvent({type:'keyUp',keyCode:'Space'});await waitForValue(allOn);
  await win.webContents.executeJavaScript("document.querySelector('[role=tab]').click()");await waitForValue(`${firstRow}.textContent.includes('Mixed')`);
  await win.webContents.executeJavaScript(`${firstRow}.querySelector('[role=switch]').click()`);await waitForValue(allOn);
  await win.webContents.executeJavaScript("[...document.querySelectorAll('[role=tab]')].find(b=>b.textContent==='Swiggy').click()");
  await win.webContents.executeJavaScript(`${firstRow}.querySelector('[role=switch]').click()`);await waitForValue(allOff);
  await win.webContents.executeJavaScript("document.querySelector('[role=tab]').click()");await waitForValue(`${firstRow}.textContent.includes('Mixed')`);
  const availabilityCheck=await win.webContents.executeJavaScript("(async()=>{const s=await window.dinedesk.read();const rows=s.availability.filter(a=>a.menu_item_id===s.menu[0].id);return {on:rows.filter(r=>r.is_enabled).length,off:rows.filter(r=>!r.is_enabled).map(r=>r.channel)};})()");if(availabilityCheck.on!==4||availabilityCheck.off.join()!=='Swiggy')throw new Error('Channel UI isolation failed');
  await win.webContents.executeJavaScript(`${firstRow}.querySelector('[role=switch]').click()`);await waitForValue(allOn);
  await win.webContents.executeJavaScript(`${firstRow}.querySelector('[role=switch]').click()`);await waitForValue(allOff);
  const selectTime=async(value:string)=>win.webContents.executeJavaScript(`(()=>{const select=${firstRow}.querySelector('select');select.value=${JSON.stringify(value)};select.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await selectTime('2h');await waitForValue(`${firstRow}.querySelector('select').value==='scheduled'&&!${firstRow}.querySelector('[role=switch]').disabled`);
  const scheduled=await win.webContents.executeJavaScript("(async()=>{const s=await window.dinedesk.read();return s.availability.filter(a=>a.menu_item_id===s.menu[0].id);})()");if(!scheduled.every((a:{available_at:string;is_enabled:boolean})=>!a.is_enabled&&Date.parse(a.available_at)>Date.now()+7100000&&Date.parse(a.available_at)<Date.now()+7300000))throw new Error('Two-hour schedule was not saved for every channel');
  await selectTime('4h');await waitForValue(`!document.querySelector('.row-saving')`);
  const fourHours=await win.webContents.executeJavaScript("(async()=>{const s=await window.dinedesk.read();return s.availability.find(a=>a.menu_item_id===s.menu[0].id).available_at;})()");if(Date.parse(fourHours)<Date.now()+14300000)throw new Error('Four-hour schedule failed');
  await selectTime('tomorrow');await waitForValue(`!document.querySelector('.row-saving')`);
  await selectTime('custom');await waitFor('.availability-custom-time');
  await win.webContents.executeJavaScript(`(()=>{const input=document.querySelector('input[type="datetime-local"]');const value=new Date(Date.now()+86400000+330*60000).toISOString().slice(0,16);Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('.availability-custom-time').requestSubmit();})()`);await waitForValue(`!document.querySelector('.availability-custom-time')&&!document.querySelector('.row-saving')`);
  win.webContents.reload();await waitFor('.availability-table');await waitForValue(`!${firstRow}.querySelector('[role=switch]').disabled`);
  const refreshed=await win.webContents.executeJavaScript(`${firstRow}.querySelector('select').value`);if(refreshed!=='scheduled')throw new Error('Schedule/session did not survive renderer refresh');
  await new Promise(resolve=>setTimeout(resolve,400));writeFileSync(join(dir,'availability-tablet.png'),(await win.webContents.capturePage()).toPNG());
  await win.webContents.executeJavaScript(`${firstRow}.querySelector('[role=switch]').click()`);await waitForValue(allOn);
  smokeRejectNext=true;await win.webContents.executeJavaScript(`${firstRow}.querySelector('[role=switch]').click()`);await waitFor('.row-retry');if(!await win.webContents.executeJavaScript(allOn))throw new Error('Failed save changed confirmed state');
  await win.webContents.executeJavaScript(`${firstRow}.querySelector('.row-retry').click()`);await waitForValue(allOff);
  await win.webContents.executeJavaScript(`${firstRow}.querySelector('[role=switch]').click()`);await waitForValue(allOn);
  smokeCommandDelay=650;await win.webContents.executeJavaScript(`${firstRow}.querySelector('[role=switch]').click()`);await waitFor('.row-saving');
  const locking=await win.webContents.executeJavaScript(`(()=>{const rows=document.querySelectorAll('.availability-table tbody tr[data-item-id]');return {first:rows[0].querySelector('[role=switch]').disabled,second:rows[1].querySelector('[role=switch]').disabled};})()`);if(!locking.first||locking.second)throw new Error('Pending lock must apply only to its item');
  await win.webContents.executeJavaScript("document.querySelectorAll('.availability-table tbody tr[data-item-id]')[1].querySelector('[role=switch]').click()");await waitForValue("!document.querySelector('.row-saving')");
  await win.webContents.executeJavaScript(`${firstRow}.querySelector('[role=switch]').click()`);await waitForValue(allOn);
  await win.webContents.executeJavaScript("const row=document.querySelectorAll('.availability-table tbody tr[data-item-id]')[1];if(row.querySelector('[role=switch]').getAttribute('aria-checked')==='false')row.querySelector('[role=switch]').click()");await waitForValue("!document.querySelector('.row-saving')");
  const layout=await win.webContents.executeJavaScript(`({toggles:${firstRow}.querySelectorAll('[role=switch]').length,columns:document.querySelectorAll('.availability-table thead th').length})`);if(layout.toggles!==1||layout.columns!==4)throw new Error('All tab must have one toggle and a return time per item');
  await click('Show all channels','.availability-view');
  await waitForValue(`${firstRow}.querySelectorAll('[role=switch]').length===6`);
  await ui(`${firstRow}.querySelector('[aria-label$="Takeaway availability"]').click()`);
  await waitForValue(`${firstRow}.querySelector('[aria-label$="Takeaway availability"]').getAttribute('aria-checked')==='false'`);
  const matrix=await ui("(async()=>{const s=await window.dinedesk.read();return s.availability.filter(a=>a.menu_item_id===s.menu[0].id&&!a.is_enabled).map(a=>a.channel);})()");
  if(matrix.join()!=='Takeaway')throw Error('Availability matrix affected another channel');
  await capture('availability-matrix');
  console.log('AVAILABILITY_UI_PASS',JSON.stringify({...availabilityCheck,keyboard:true,retry:true,itemLocking:true,schedule:true,sessionRestored:true,layout}));
  console.log('ELECTRON_SMOKE_PASS',JSON.stringify(check));win.destroy();await hub.app.close();app.exit(0);
 }catch(e){console.error('ELECTRON_SMOKE_FAIL',e);win.destroy();await hub.app.close();app.exit(1);}}
});
app.on('window-all-closed',()=>{if(!smoke)app.quit();});app.on('before-quit',()=>{void hub?.app.close();});


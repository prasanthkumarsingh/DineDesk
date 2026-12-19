import {strict as assert} from 'node:assert';
import {execFileSync,spawn} from 'node:child_process';
import {createHash,pbkdf2Sync,randomUUID,randomBytes} from 'node:crypto';
import {cpSync,existsSync,mkdirSync,readFileSync,readdirSync,renameSync,writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import {basename,extname,join,normalize,resolve} from 'node:path';
import {DatabaseSync} from 'node:sqlite';

const require=createRequire(import.meta.url);
const {version}=require('../package.json');
const oldVersion='0.2.14';
const installer=resolve('release','dinedesk-dev',version,`DineDesk POS Setup ${version}.exe`);
const oldInstaller=resolve('release','dinedesk-dev',oldVersion,`DineDesk POS Setup ${oldVersion}.exe`);
const root=resolve('artifacts','workspace-installer-'+Date.now());
mkdirSync(root,{recursive:true});
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const previousInstallerSha256=sha(readFileSync(oldInstaller));
assert.equal(previousInstallerSha256,'3f034fc6e135e9641a207437ee9016e9ae754bbae01c4aa30e6a28a48d57ec95');
const files=dir=>readdirSync(dir,{withFileTypes:true}).flatMap(entry=>{
 const path=join(dir,entry.name);
 return entry.isDirectory()?files(path):[path];
});
const zip=require('7zip-bin').path7za;
const asar=require('@electron/asar');
function extract(path,label,expectedVersion){
 const directory=join(root,label);
 mkdirSync(directory,{recursive:true});
 execFileSync(zip,['x',path,'-o'+directory,'-y'],{windowsHide:true,stdio:'pipe'});
 const appArchives=files(directory).filter(file=>file.endsWith('.7z'));
 assert(appArchives.length<=1);
 const application=appArchives.length?join(directory,'application'):directory;
 if(appArchives.length){
  mkdirSync(application);
  execFileSync(zip,['x',appArchives[0],'-o'+application,'-y'],{windowsHide:true,stdio:'pipe'});
 }
 const archive=join(application,'resources','app.asar');
 assert.equal(JSON.parse(asar.extractFile(archive,'package.json')).version,expectedVersion);
 return {application,archive,hub:join(application,'resources','hub','hub.cjs')};
}
const old=extract(oldInstaller,'old',oldVersion),next=extract(installer,'new',version);
const pe=readFileSync(join(next.application,'DineDesk POS.exe'));
assert.equal(pe.readUInt16LE(pe.readUInt32LE(60)+4),0x8664,'Windows x64 executable');
const hubChecksum=sha(readFileSync(next.hub));
assert.equal(hubChecksum,sha(readFileSync('dist-hub/hub.cjs')));
assert.notEqual(hubChecksum,sha(readFileSync(old.hub)));
assert.match(readFileSync(next.hub,'utf8'),/hub_floor_exchange/);
assert.match(readFileSync(next.hub,'utf8'),/floor_upload_status/);
assert.match(readFileSync(next.hub,'utf8'),/\/v1\/staff\/directory/);
for(const path of ['dist-electron/main.cjs','dist-electron/preload.cjs',...files('dist')]){
 assert.equal(sha(asar.extractFile(next.archive,normalize(path))),sha(readFileSync(path)));
}
assert.match(asar.extractFile(next.archive,'dist-electron/preload.cjs').toString(),/staff:directory/);
assert(asar.listPackage(next.archive).filter(path=>path.startsWith('\\dist\\assets\\')&&path.endsWith('.js')).some(path=>
 asar.extractFile(next.archive,path.slice(1)).toString().includes('Find your name')));
assert(existsSync(join(next.application,'resources','hub','dinedesk-dev-setup.json')));
assert.equal(sha(readFileSync(join(next.application,'resources','hub','check-branch-floor.ps1'))),sha(readFileSync('scripts/check-branch-floor.ps1')));
const checksum=sha(readFileSync(installer));
writeFileSync(installer+'.sha256',checksum+'  '+basename(installer)+'\n');
console.log('Installer payload verified:',installer,checksum);

const database=process.env.DINEDESK_TEST_DATABASE;
assert.match(database||'',/^dinedesk_workspace_upgrade_[0-9]+_test$/);
const port=process.env.DINEDESK_TEST_PG_PORT;
assert.match(port||'',/^\d+$/);
const pg=['-h','127.0.0.1','-p',port,'-U','postgres','-d',database,'-X','-q','-At','-v','ON_ERROR_STOP=1','-f','-'];
const psql=resolve('artifacts/postgres-runtime/pgsql/bin/psql.exe');
const sql=input=>execFileSync(psql,pg,{input,encoding:'utf8',windowsHide:true,env:{...process.env,PGCLIENTENCODING:'UTF8'}}).trim();
const quote=value=>"'"+String(value).replaceAll("'","''")+"'";
const literal=value=>value===null?'null':typeof value==='object'?quote(JSON.stringify(value))+'::jsonb':typeof value==='number'?String(value):quote(value);
const owner=randomUUID(),admin=randomUUID(),restaurant=randomUUID(),branch=randomUUID();
const otherRestaurant=randomUUID(),otherBeach=randomUUID(),freshBranch=randomUUID();
sql(`insert into auth.users(id,email,email_confirmed_at) values ('${owner}','upgrade-owner@example.test',now()),('${admin}','upgrade-admin@example.test',now());
insert into public.company_staff values ('${admin}','admin');
insert into public.restaurants(id,name) values ('${restaurant}','Disposable Upgrade Cafe');
insert into public.branches(id,restaurant_id,name) values ('${branch}','${restaurant}','Beach Road');
insert into public.restaurants(id,name) values ('${otherRestaurant}','Disposable Other Cafe');
insert into public.branches(id,restaurant_id,name) values ('${otherBeach}','${otherRestaurant}','Beach Road'),('${freshBranch}','${restaurant}','Fresh Branch');
insert into public.restaurant_memberships values ('${restaurant}','${owner}','owner'),('${otherRestaurant}','${owner}','owner');`);
sql(`insert into public.company_subscription_terms(restaurant_id,plan,starts_on,ends_on,trial)
values ('${restaurant}','Installer test',current_date-1,current_date+30,false);`);
const allowed=new Set(['pos_subscription_status','pos_setup_exchange','hub_staff_exchange','hub_branch_configuration_status','hub_floor_exchange','hub_business_exchange','hub_business_read']);
const rpc=(name,args,actor)=>{
 const params=Object.entries(args).map(([key,value])=>{
  assert.match(key,/^[a-z_]+$/);
  return key+'=>'+literal(value);
 }).join(',');
 const value=sql(`begin; set local role ${actor?'authenticated':'anon'};${actor?`set local "request.jwt.claim.sub"=${quote(actor)};`:''}
 select ${name==='hub_branch_configuration_status'?'': 'to_jsonb('}public.${name}(${params})${name==='hub_branch_configuration_status'?'':')'}; commit;`);
 return value?JSON.parse(value):null;
};
const salt=randomBytes(16),pin='7461',staff='fixture-kumar';
const table={id:'T01',section:'Existing Hall',seats:4};
const tables=Array.from({length:20},(_,index)=>({...table,id:'T'+String(index+1).padStart(2,'0')}));
const permissions=Object.fromEntries(['orders','billing','shift','draft-edit','kot-send'].map(action=>[action,{mode:'allowed'}]));
const policy=rpc('owner_save_branch_policy',{target_branch:branch,expected_version:0,new_policy:{
 staff:[{id:staff,name:'Kumar',role:'Cashier',active:true,permissions,credential:{salt:salt.toString('hex'),hash:pbkdf2Sync(pin,salt,210000,32,'sha256').toString('hex')}}],
 business:{tables},
}},owner);
sql(`begin; set local role authenticated; set local "request.jwt.claim.sub"='${owner}'; select public.owner_activate_staff_policy('${branch}',${policy}); commit;`);
const {code}=rpc('company_pos_code',{target_restaurant:restaurant,target_branch:branch,operation:'issue'},admin);
const freshCode=rpc('company_pos_code',{target_restaurant:restaurant,target_branch:freshBranch,operation:'issue'},admin).code;
let activated=false,setupCalls=0,allowFloor=false;
const gateway=createServer(async(req,res)=>{
 try{
  const name=req.url.split('/').at(-1);
  assert(allowed.has(name));
  let raw='';
  for await(const chunk of req)raw+=chunk;
  const args=JSON.parse(raw);
  if(name==='hub_floor_exchange'&&!allowFloor){
   res.writeHead(404,{'content-type':'application/json'}).end(JSON.stringify({code:'PGRST202',message:'Disposable rejected floor upload'}));
   return;
  }
  if(name==='pos_setup_exchange'&&args.setup_code!==freshCode){
   setupCalls++;
   assert(!activated,'Unexpected setup call after upgrade');
  }
  const result=rpc(name,args);
  res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify(result));
 }catch(error){console.error('Fixture RPC failed',req.url,error.message);res.writeHead(400).end('{}');}
});
const listen=(server,port=0)=>new Promise((resolve,reject)=>{
 server.once('error',reject);
 server.listen(port,'127.0.0.1',()=>{server.removeListener('error',reject);resolve(server.address().port);});
});
const close=server=>new Promise(resolve=>server.close(resolve));
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function wait(label,callback,timeout=60000){
 const deadline=Date.now()+timeout;
 while(Date.now()<deadline){try{const result=await callback();if(result)return result;}catch{}await sleep(200);}
 throw Error('Timed out: '+label);
}
const slot=join(root,'installed-copy'),data=join(root,'ProgramData'),hubData=join(data,'DineDesk','hub');
mkdirSync(hubData,{recursive:true});
const token=randomBytes(32).toString('hex'),desktopProfile=join(root,'electron-profile');
writeFileSync(join(hubData,'admin-token'),token);
const env={...process.env,ProgramData:data,DINEDESK_INSTALLED:'0',HUB_DATA_DIR:hubData,HUB_DB_PATH:join(hubData,'restaurant.db'),HUB_TOKEN:token,HUB_HOST:'127.0.0.1'};
delete env.ELECTRON_RUN_AS_NODE;
delete env.HUB_TLS_CERT;
delete env.HUB_TLS_KEY;
let base,hub,desktop,socket,renderer;
async function stop(child){
 if(child?.exitCode!==null||child.signalCode!==null)return;
 const exited=new Promise(resolve=>child.once('exit',resolve));
 child.kill();
 await exited;
}
async function start(expected,override={}){
 // The test hub never uses the installed service's port or data directory.
 const guard=createServer();
 const port=await listen(guard);
 await close(guard);
 base='http://127.0.0.1:'+port;
 const directory=join(slot,'resources','hub');
 hub=spawn(join(directory,'node.exe'),[join(directory,'hub.cjs')],{env:{...env,...override,HUB_PORT:String(port)},windowsHide:true,stdio:'ignore'});
 await wait('isolated packaged hub '+expected,async()=>{
  const health=await (await fetch(base+'/health')).json();
  return health.pid===hub.pid&&health.version===expected;
 });
}
async function request(route,body,session=''){
 const response=await fetch(base+route,{method:body?'POST':'GET',headers:{
  authorization:'Bearer '+token,'content-type':'application/json','x-staff-session':session,
 },body:body?JSON.stringify(body):undefined});
 assert.equal(response.status,200,route);
 return response.json();
}
const floor=()=>rpc('read_branch_floor',{target_restaurant:restaurant,target_branch:branch},owner);
try{
 const gatewayPort=await listen(gateway);
 env.POS_SETUP_URL='http://127.0.0.1:'+gatewayPort;
 env.POS_SETUP_PUBLISHABLE_KEY='sb_publishable_disposable';
 cpSync(old.application,slot,{recursive:true});
 await start(oldVersion);
 const preview=await request('/v1/activation',{action:'preview',code});
 assert.equal(preview.branchId,branch);
 const activation=await request('/v1/activation',{action:'confirm',code,restaurantId:restaurant,branchId:branch});
 assert.equal(activation.state,'activated');
 await wait(oldVersion+' reviewed policy and floor',async()=>(await request('/v1/state')).tables.some(row=>row.id===table.id&&row.section===table.section));
 const login=await request('/v1/staff/login',{staff,pin});
 const command=async(type,payload)=>request('/v1/commands',{id:randomUUID(),type,payload,revision:(await request('/v1/state',undefined,login.session)).revision},login.session);
 await command('shiftOpen',{opening:12300});
 const before=await command('open',{table:table.id,guests:2});
 assert.equal(before.orders.length,1);
 assert.equal(floor(),null);
 activated=true;
 const callsBefore=setupCalls;
 await stop(hub);
 {
  // Model an adopted database with historical IDs alongside its verified binding.
  const database=new DatabaseSync(env.HUB_DB_PATH);
  try{
   const state=JSON.parse(database.prepare('SELECT body FROM outlet_state WHERE id=1').get().body);
   before.tenantId=state.tenantId=randomUUID();
   before.outletId=state.outletId=randomUUID();
   database.prepare('UPDATE outlet_state SET body=? WHERE id=1').run(JSON.stringify(state));
   database.prepare('UPDATE staff_credentials SET tenant_id=?,outlet_id=?').run(state.tenantId,state.outletId);
  }finally{database.close();}
 }
 renameSync(slot,join(root,'previous-install'));
 cpSync(next.application,slot,{recursive:true});
 await start(version);
 assert.deepEqual(await request('/v1/activation'),activation);
 await wait('sanitized diagnostic from new installer hub',()=>{
  const database=new DatabaseSync(env.HUB_DB_PATH,{readOnly:true});
  try{
   const status=database.prepare('SELECT attempted_at,error FROM floor_upload_status WHERE id=1').get();
   return status?.attempted_at&&status.error==='Floor upload rejected by cloud, HTTP 404 (PGRST202)';
  }finally{database.close();}
 });
 assert.equal(floor(),null);
 allowFloor=true;
 const existingFloor=await wait('existing table in Owner Portal RPC',()=>floor()?.tables.some(row=>row.id===table.id)&&floor());
 assert.deepEqual(existingFloor.tables,tables);
 assert.equal(new Set(existingFloor.tables.map(row=>row.id)).size,20);
 assert.equal(rpc('read_branch_floor',{target_restaurant:otherRestaurant,target_branch:otherBeach},owner),null);
 const updated=await request('/v1/staff/login',{staff,pin});
 const after=await request('/v1/state',undefined,updated.session);
 for(const key of ['tenantId','outletId','orders','shifts','tables'])assert.deepEqual(after[key],before[key]);
 assert.equal(setupCalls,callsBefore);
 console.log('Disposable upgrade preserved activation and records, and published the existing floor.');

 // Serve the renderer directly from the extracted ASAR. The installed Electron shell
 // targets the production port, so browser requests are proxied to the isolated hub.
 renderer=createServer(async(req,res)=>{
  try{
   const path=new URL(req.url,'http://127.0.0.1').pathname;
   if(path.startsWith('/__hub/')){
    let raw='';
    for await(const chunk of req)raw+=chunk;
    const response=await fetch(base+path.slice('/__hub'.length),{method:req.method,headers:{
     authorization:'Bearer '+token,'content-type':'application/json','x-staff-session':String(req.headers['x-staff-session']||''),
    },body:req.method==='GET'?undefined:raw});
    res.writeHead(response.status,{'content-type':'application/json'}).end(Buffer.from(await response.arrayBuffer()));
    return;
   }
   assert(path==='/'||/^\/assets\/[a-zA-Z0-9_.-]+$/.test(path));
   const file='dist'+(path==='/'?'/index.html':path);
   const bytes=asar.extractFile(next.archive,normalize(file));
   res.writeHead(200,{'content-type':{'.html':'text/html','.js':'text/javascript','.css':'text/css'}[extname(file)]||'application/octet-stream'}).end(bytes);
  }catch{res.writeHead(404).end();}
 });
 const rendererPort=await listen(renderer);
 const chrome='C:/Program Files/Google/Chrome/Application/chrome.exe';
 desktop=spawn(chrome,['--headless=new','--disable-gpu','--no-first-run','--remote-debugging-port=0','--user-data-dir='+desktopProfile,'about:blank'],{cwd:root,windowsHide:true,stdio:'ignore'});
 const debugFile=join(desktopProfile,'DevToolsActivePort');
 const target=await wait('browser debugging connection',async()=>{
  const debugPort=readFileSync(debugFile,'utf8').split('\n')[0].trim();
  const targets=await (await fetch('http://127.0.0.1:'+debugPort+'/json/list')).json();
  return targets.find(target=>target.type==='page'&&target.webSocketDebuggerUrl);
 });
 socket=new WebSocket(target.webSocketDebuggerUrl);
 await new Promise((resolve,reject)=>{socket.onopen=resolve;socket.onerror=reject;});
 let sequence=0;
 const pending=new Map();
 socket.onmessage=event=>{
  const message=JSON.parse(String(event.data));
  pending.get(message.id)?.(message);
  pending.delete(message.id);
 };
 const send=(method,params={})=>new Promise((resolve,reject)=>{
  const id=++sequence;
  const timer=setTimeout(()=>reject(Error('Browser command timed out: '+method)),45000);
  pending.set(id,message=>{clearTimeout(timer);message.error?reject(Error(message.error.message)):resolve(message.result);});
  socket.send(JSON.stringify({id,method,params}));
 });
 async function evaluate(expression){
  const response=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
  if(response.exceptionDetails)throw Error(response.exceptionDetails.text);
  return response.result.value;
 }
 const visible=value=>evaluate('document.body?.innerText.includes('+JSON.stringify(value)+')');
 const fill=(selector,value)=>evaluate(`(()=>{
  const element=document.querySelector(${JSON.stringify(selector)});
  const prototype=element instanceof HTMLSelectElement?HTMLSelectElement.prototype:HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype,'value').set.call(element,${JSON.stringify(value)});
  element.dispatchEvent(new Event('input',{bubbles:true}));
  element.dispatchEvent(new Event('change',{bubbles:true}));
 })()`);
 await send('Page.enable');
 await send('Page.navigate',{url:'http://127.0.0.1:'+rendererPort});
 await wait('packaged name selector',()=>evaluate(`[...document.querySelectorAll('select option')].some(option=>option.value==='${staff}'&&option.textContent.includes('Kumar'))`));
 await fill('input[type=search]','Kumar');
 await fill('select',staff);
 const loginViaScreen=async value=>{
  await fill('input[type=password]',value);
  await evaluate('document.querySelector("form button[type=submit]").click()');
 };
 await loginViaScreen('0000');
 await wait('wrong PIN rejection',()=>visible('Incorrect staff PIN'));
 await loginViaScreen(pin);
 await wait('signed-in floor screen',()=>visible(table.id));
 const nextTable={...table,name:'Renamed T01'};
 const nextVersion=rpc('save_branch_floor',{target_restaurant:restaurant,target_branch:branch,expected_version:existingFloor.version,new_tables:[nextTable,...tables.slice(1)],reason:'Disposable upgrade verification'},owner);
 await wait('new table delivery and acknowledgement',()=>floor()?.applied_version===nextVersion);
 await wait('new table on running POS screen',()=>visible(nextTable.name));
 const shot=await send('Page.captureScreenshot',{format:'png'});
 const screenshot=join(root,'upgraded-pos.png');
 writeFileSync(screenshot,Buffer.from(shot.data,'base64'));
 assert.equal((await request('/v1/state')).tables.length,20);
 await stop(hub);
 await start(version,{HUB_DB_PATH:join(hubData,'fresh.db')});
 await request('/v1/activation',{action:'confirm',code:freshCode,restaurantId:restaurant,branchId:freshBranch});
 assert.deepEqual((await request('/v1/state')).tables,[]);
 const fresh=await wait('fresh branch floor reaches Owner Portal',()=>rpc('read_branch_floor',{target_restaurant:restaurant,target_branch:freshBranch},owner));
 assert.deepEqual(fresh.tables,[]);
 const result={installer,version,sha256:checksum,screenshot,previousVersion:oldVersion,previousInstallerSha256,
  payload:'Both NSIS payloads extracted. In-place application file replacement over one disposable ProgramData path. NSIS registration was not invoked.',
  hubSha256:hubChecksum,
  checked:['x64 PE','renderer, preload and packaged hub match build','SQLite tables, order and shift preserved','DPAPI activation survives without a new setup call','sanitized floor failure recorded by the extracted hub','20 unique tables delivered before any edits to correct Beach Road IDs','packaged renderer name-and-PIN sign-in with wrong PIN rejection','T01 renamed through Owner Portal RPC and displayed on POS','fresh branch floor remains empty'],
  cloud:'Disposable PostgreSQL with loopback RPC bridge',physicalPrinting:false};
 writeFileSync(join(root,'result.json'),JSON.stringify(result,null,2));
 console.log(JSON.stringify(result,null,2));
}finally{
 socket?.close();
 await stop(desktop);
 await stop(hub);
 renderer?.closeAllConnections();
 if(renderer?.listening)await close(renderer);
 gateway.closeAllConnections();
 if(gateway.listening)await close(gateway);
}

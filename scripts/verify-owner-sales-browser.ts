import {createHash} from 'node:crypto';
// Actual React report component + real PostgreSQL RPC; fixture auth transport.
import {createServer as createHTTP} from 'node:http';
import {build, stop} from 'esbuild';
import {execFileSync,spawn} from 'node:child_process';
import {readFileSync,writeFileSync,mkdirSync,existsSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {strict as assert} from 'node:assert';
import {salesIds as ids,reportClock} from '../tests/fixtures/owner-sales';
import {csvRecords} from '../tests/helpers/csv';
const result=JSON.parse(readFileSync('artifacts/owner-sales/verification.json','utf8')),database=result.database;
if(!/^dinedesk_[a-z0-9_]+_test$/.test(database))throw Error('Disposable DB required');
const psql=resolve('artifacts/postgres-runtime/pgsql/bin/psql.exe'),args=['-h','127.0.0.1','-p',process.env.DINEDESK_TEST_PG_PORT||'55539','-U','postgres','-d',database,'-X','-q','-At','-v','ON_ERROR_STOP=1'];
const sql=(s:string)=>execFileSync(psql,[...args,'-f','-'],{input:s,stdio:['pipe','pipe','pipe'],encoding:'utf8',windowsHide:true,maxBuffer:16*1024*1024,env:{...process.env,PGCLIENTENCODING:'UTF8'}}).trim(),q=(s:string)=>"'"+s.replaceAll("'","''")+"'";
const company=process.argv.includes('--company'),exact=process.argv.includes('--exact');
const redesign=process.argv.includes('--redesign'),before=process.argv.includes('--before');
const historicalBranch='d0010000-0000-4000-8000-000000000091',unsyncedBranch='d0010000-0000-4000-8000-000000000092';
const historicalImport='d0010000-0000-4000-8000-000000000093';
if(redesign){
 const seed=readFileSync('tests/fixtures/sales-redesign.sql','utf8').replaceAll(":'restaurant'",q(ids.restaurantA)).replaceAll(":'company'",q(ids.company));
 sql('begin;'+seed+'commit;');
}
const fixture=exact?result.wholeTableEvidence:undefined;
const requestedRestaurant=fixture?.restaurantId||ids.restaurantA;
const referenceTime=fixture?fixture.businessDate+'T12:00:00Z':reportClock;
const reportFunction=company?'company_sales_report':'owner_sales_report';
const rpc=createHTTP(async(req,res)=>{
 const assets:Record<string,string>={'/index.html':'text/html; charset=utf-8','/harness.js':'text/javascript','/harness.css':'text/css'};
 if(req.method==='GET'&&req.url&&Object.hasOwn(assets,req.url)){
  res.writeHead(200,{'content-type':assets[req.url]}).end(readFileSync(join(root,req.url.slice(1))));
  return;
 }
 res.setHeader('access-control-allow-origin','*');
 res.setHeader('access-control-allow-headers','authorization,apikey,content-type,x-client-info,content-profile,accept-profile,x-supabase-api-version');
 if(req.method==='OPTIONS'){res.writeHead(204).end();return;}
 try{
  const name=req.url?.split('/').at(-1);
  if(name!==reportFunction&&name!=='read_imported_bill')throw Error('Unknown path');
  let text='';for await(const chunk of req)text+=chunk;
  const fields=JSON.parse(text);
  if(name===reportFunction)fields.reference_time??=referenceTime;
  const params=Object.entries(fields).map(([k,v])=>{if(!/^[a-z_]+$/.test(k))throw Error('Invalid field');return k+'=>'+(v===null?'null':typeof v==='number'?String(v):q(String(v)));}).join(',');
  const data=sql(`begin;set local role authenticated;set local "request.jwt.claim.sub"=${q(company?ids.company:ids.ownerA)};select public.${name}(${params});commit;`);
  res.writeHead(200,{'content-type':'application/json'}).end(data);
 }catch{res.writeHead(403,{'content-type':'application/json'}).end('{"message":"Fixture RPC denied"}');}
});
await new Promise<void>(r=>rpc.listen(0,'127.0.0.1',r));const rpcAddress=rpc.address();if(!rpcAddress||typeof rpcAddress==='string')throw Error('No RPC address');
const root=resolve('artifacts/owner-sales','browser-'+Date.now());mkdirSync(root,{recursive:true});
const restaurant=JSON.parse(sql(`begin;set local role authenticated;set local "request.jwt.claim.sub"=${q(ids.ownerA)};select jsonb_build_object('id',r.id,'name',r.name,'supportCode',r.restaurant_code,'branches',(select jsonb_agg(jsonb_build_object('id',b.id,'name',b.name) order by b.name) from public.branches b where b.restaurant_id=r.id)) from public.restaurants r where r.id=${q(requestedRestaurant)};commit;`));
writeFileSync(join(root,'index.html'),'<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="harness.css"><div id="root"></div><script type="module" src="harness.js"></script></html>');
const baseline='../../../artifacts/sales-redesign';
const harness=`
 import {createRoot} from 'react-dom/client';
 import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
 import {MemoryRouter} from 'react-router-dom';
 import {createClient} from '@supabase/supabase-js';
 import {ChartNoAxesColumnIncreasing,ClipboardList,Monitor,SlidersHorizontal,UsersRound,UtensilsCrossed} from 'lucide-react';
 import {OperationsShell} from './Operations.tsx';
 import {OwnerSales} from '${before?baseline+'/Before.tsx':'./OwnerSales.tsx'}';
 import './style.css';
 import '${before?baseline+'/before.css':'./cloud.css'}';
 const db=createClient('http://127.0.0.1:${rpcAddress.port}','sb_publishable_fixture',{auth:{persistSession:false,autoRefreshToken:false}});
 const restaurant=${JSON.stringify(restaurant)};
 const report=<OwnerSales company={${company}} db={db} userId="${company?ids.company:ids.ownerA}" restaurant={restaurant} supportCode={${company}?restaurant.supportCode:undefined}/>;
 createRoot(document.getElementById('root')).render(<QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={['/reports/sales']}>
 {${company}?<OperationsShell email="company@example.test" signOut={()=>{}} title={restaurant.name} back={{href:'/reports/sales',label:'Restaurant sales'}}>
 <a className="ops-back sales-back" href="/reports/sales">← Select another restaurant</a>
 {${before}&&<div className="ops-heading"><div><h1>{restaurant.name}</h1><p>Support code <strong>{restaurant.supportCode}</strong></p></div></div>}
 {report}</OperationsShell>:<>
 <header className="cloud-header"><div className="brand"><span className="brand-icon"><UtensilsCrossed size={23}/></span>
 DineDesk | {restaurant.name}</div><details className="cloud-account"><summary>Account</summary><div>owner@example.test</div></details></header>
 <main className="cloud-main owner-main"><div className="owner-layout"><aside className="owner-sidebar">
 <div className="owner-sidebar-brand"><span>Owner workspace</span><strong>{restaurant.name}</strong><small>{restaurant.supportCode}</small></div>
 <nav aria-label="Owner navigation">{[['Staff & Permissions',UsersRound],['Floor & Tables',UtensilsCrossed],['Branch settings',SlidersHorizontal],['Activity & audit',ClipboardList],['POS access',Monitor],['Sales reports',ChartNoAxesColumnIncreasing]].map(([label,Icon])=><a key={label} href="#" aria-current={label==='Sales reports'?'page':undefined}><Icon size={18}/>{label}</a>)}</nav>
 </aside><div className="owner-content">{${before}?<><header className="owner-page-title"><p>{restaurant.name}</p><h1>Sales reports</h1></header><div className="owner-card">{report}</div></>:report}</div></div></main></>}
 </MemoryRouter></QueryClientProvider>);
`;
await build({
 stdin:{contents:harness,resolveDir:resolve('apps/company-admin/src'),loader:'tsx'},
 bundle:true,jsx:'automatic',platform:'browser',format:'iife',conditions:['style'],outfile:join(root,'harness.js'),
 plugins:[{name:'baseline-imports',setup(build){
  build.onResolve({filter:/^\/apps\/company-admin\/src\//},args=>({path:resolve('.'+args.path+(args.path.endsWith('/sales-api')?'.ts':'.tsx'))}));
 }}],
});
const chrome=['C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync);if(!chrome)throw Error('No headless browser available');
const profile=join(root,'profile'),child=spawn(chrome,['--headless=new','--disable-gpu','--no-first-run','--no-default-browser-check','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{windowsHide:true,stdio:'ignore'});
const sleep=(ms:number)=>new Promise(r=>setTimeout(r,ms));let socket:WebSocket|undefined,seq=0;const pending=new Map<number,{resolve:(v:any)=>void;reject:(e:unknown)=>void}>();
async function wait(fn:()=>unknown|Promise<unknown>,label:string){const end=Date.now()+25000;while(Date.now()<end){try{if(await fn())return;}catch{}await sleep(150);}throw Error('Browser timeout: '+label);}
const send=(method:string,params:unknown={})=>new Promise<any>((resolve,reject)=>{const id=++seq,timer=setTimeout(()=>{pending.delete(id);reject(Error('CDP timeout: '+method));},10000);pending.set(id,{resolve:v=>{clearTimeout(timer);resolve(v);},reject});socket!.send(JSON.stringify({id,method,params}));});
const evaluate=async(expression:string)=>{const r=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);return r.result.value;};
const select=async(name:string,value:string)=>evaluate(`(()=>{const e=document.querySelector('select[name="sales-${name}"],select[aria-label="Sales ${name}"]') || document.querySelectorAll('.sales-filters select')[2];Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
const shot=async(name:string)=>{const s=await send('Page.captureScreenshot',{format:'png'});writeFileSync(join(root,name),Buffer.from(s.data,'base64'));};
const customDates=async(from:string,to:string)=>{
 await select('dates','Custom dates');
 await wait(()=>evaluate("document.querySelectorAll('input[type=date]').length===2"),'date inputs');
 await evaluate(`(()=>{document.querySelectorAll('input[type=date]').forEach((e,i)=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,[${JSON.stringify(from)},${JSON.stringify(to)}][i]);e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));});})()`);
};
const metric=(label:string,value:string)=>evaluate(`[...document.querySelectorAll('.sales-headlines > div,.sales-calculation > div,.sales-metric')].some(el=>el.textContent.startsWith(${JSON.stringify(label)})&&el.textContent.includes(${JSON.stringify(value)}))`);
const click=(label:string)=>evaluate(`[...document.querySelectorAll('button,summary')].find(el=>el.textContent.trim()===${JSON.stringify(label)}).click()`);
const captureCSV=async()=>{
 await evaluate("(()=>{const original=URL.createObjectURL;URL.createObjectURL=function(blob){blob.text().then(t=>window.__salesCSV=t);return original.call(URL,blob)};})()");
 await click('Export CSV');
 await wait(()=>evaluate("typeof window.__salesCSV==='string'"),'CSV export');
 return String(await evaluate('window.__salesCSV'));
};
try{
 console.log('Testing report component against real query data');await wait(()=>existsSync(join(profile,'DevToolsActivePort')),'browser startup');const port=readFileSync(join(profile,'DevToolsActivePort'),'utf8').split('\n')[0],target=await(await fetch(`http://127.0.0.1:${port}/json/new?about:blank`,{method:'PUT',signal:AbortSignal.timeout(4000)})).json() as {webSocketDebuggerUrl:string};socket=new WebSocket(target.webSocketDebuggerUrl);await new Promise<void>((r,j)=>{const timer=setTimeout(()=>j(Error('CDP connect timeout')),5000);socket!.onopen=()=>{clearTimeout(timer);r();};socket!.onerror=j;});socket.onmessage=event=>{const m=JSON.parse(String(event.data)),p=pending.get(m.id);if(m.method==='Runtime.exceptionThrown')writeFileSync(join(root,'runtime-error.json'),JSON.stringify(m.params,null,2));if(p){pending.delete(m.id);m.error?p.reject(Error(m.error.message)):p.resolve(m.result);}};
 await send('Page.enable');await send('Runtime.enable');await send('Browser.setDownloadBehavior',{behavior:'deny'});await send('Emulation.setDeviceMetricsOverride',{width:1440,height:1100,deviceScaleFactor:1,mobile:false});await send('Page.navigate',{url:'http://127.0.0.1:'+rpcAddress.port+'/index.html'});
 await wait(()=>metric('Final billed',''),'sales loaded');
 assert.equal(await evaluate("document.querySelector('[name=sales-dates],[aria-label=\"Sales dates\"]').value"),'Today');
 assert.equal(await evaluate("document.querySelector('[name=sales-branch],[aria-label=\"Sales branch\"]').value"),'');
 assert.equal(await evaluate("document.querySelectorAll('.sales-filters select')[2].value"),'day');
 if(redesign){
  await select('branch',historicalBranch);
  await customDates('2026-09-01','2026-09-30');
  await select('group','month');
  await wait(()=>metric('Final billed','71,557.50'),'September example');
  const portal=company?'company':'owner', state=before?'before':'after';
  const screens=resolve('artifacts/sales-redesign');
  const screenshot=async(width:number,height:number,layout:string)=>{
   await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:layout==='mobile'});
   await evaluate('window.scrollTo(0,0)');
   const name=`${portal}-${state}-${layout}.png`;
   const image=await send('Page.captureScreenshot',{format:'png'});
   writeFileSync(join(screens,name),Buffer.from(image.data,'base64'));
  };
  await screenshot(1440,1400,'desktop');
  await screenshot(390,1920,'mobile');
  if(!before){
   assert(await evaluate('document.documentElement.scrollWidth<=window.innerWidth'),'Page overflows phone width');
   assert(await evaluate("document.querySelector('.sales-heading').textContent.includes('1–30 Sep 2026')"));
   for(const [label,value] of [['Gross sales','68,400.00'],['Less discounts','250.00'],['Net sales after credits','68,150.00'],['Tax after credits','3,407.50'],['Recorded collections','71,557.50'],['Bills issued','180']]){
    assert(await metric(label,value),label);
   }
   assert(await evaluate("document.querySelector('[aria-label=\"Sales by business period\"] tbody').textContent.includes('Sep 2026')"));
   assert(await evaluate("!document.querySelector('table[aria-label=\"Sales by branch\"]')"));
   assert(await evaluate("document.querySelector('.sales-coverage').innerText.includes('Historical bills were imported')"));
   await click('View sync details');
   await wait(()=>evaluate("document.querySelector('.sales-coverage details[open]')?.innerText.includes('No contact recorded')"),'opens sync details');
   for(const [method,value] of [['Card','22,517.25'],['Cash','17,380.00'],['UPI','31,660.25']]){
    assert(await evaluate(`[...document.querySelectorAll('table[aria-label="Payment methods"] tbody tr')].some(row=>row.textContent.startsWith('${method}')&&row.cells[1].textContent.includes('${value}'))`),method);
   }
   assert(await evaluate("document.querySelector('.sales-views button[aria-pressed=true]').textContent==='Bills'"));
   await evaluate("document.querySelector('.sales-details summary').click()");
   await evaluate("document.querySelector('.sales-entry details summary').click()");
   await wait(()=>evaluate("document.body.innerText.includes('Lunch platter')"),'imported bill drill-down');
   await click('Next');
   await wait(()=>evaluate("document.body.innerText.includes('Page 2 of 4')"),'bill pagination');
   await click('Adjustments & audit');
   await wait(()=>evaluate("document.body.innerText.includes('No adjustments for this period')"),'empty adjustments');
   const csv=csvRecords(await captureCSV());
   for(const [key,value] of Object.entries({gross:6840000,discounts:25000,net:6815000,tax:340750,billed:7155750,recorded_collections:7155750})){
    assert.equal(Number(csv.find(row=>row.section==='Summary'&&row.metric===key)?.paise),value,key);
   }
   for(const [method,paise] of Object.entries({Card:2251725,Cash:1738000,UPI:3166025})){
    assert.equal(Number(csv.find(row=>row.section==='Payment method'&&row.method===method)?.recorded_paise),paise,method);
   }
   assert.equal(csv.filter(row=>row.section==='Detail'&&row.kind==='bill').length,180);
   assert.equal(csv.filter(row=>row.section==='Detail'&&row.kind==='collection').length,182);
   await select('branch','');
   await wait(()=>evaluate("document.querySelector('table[aria-label=\"Sales by branch\"]')?.innerText.includes('Station Road')"),'branch comparison');
   assert(await evaluate("[...document.querySelectorAll('table[aria-label=\"Sales by branch\"] tbody tr')].find(row=>row.textContent.includes('Station Road')).textContent.includes('Unknown')"));
   assert(await evaluate("document.querySelector('.sales-coverage [role=status] strong').textContent==='Partial'"));
   await select('branch',unsyncedBranch);
   await wait(()=>metric('Final billed','Unknown'),'unsynced branch');
   await select('branch',ids.beach);
   await select('dates','This month');
   await wait(()=>metric('Final billed','1,680.00'),'November billed');
   assert(await metric('Recorded collections','1,260.00'));
   assert(await metric('Net adjustments','5.00'));
   assert(await metric('Refunds recorded','100.00'));
   assert(await metric('Unpaid on selected bills','525.00'));
   await select('group','year');
   await wait(()=>evaluate("document.querySelector('table[aria-label=\"Sales by business period\"] tbody th')?.textContent==='2026'"),'yearly grouping');
   await select('group','day');
   await customDates('2026-10-03','2026-10-03');
   await wait(()=>metric('Final billed','0.00'),'zero sales totals');
   await click('Bills');
   await wait(()=>evaluate("document.body.innerText.includes('No bills for this period')"),'no sales detail');
   assert(await metric('Bills issued','0'));
   assert(await metric('Final billed','0.00'));
  }
  console.log(`Passed ${portal} ${state} browser checks. Screenshot directory: ${screens}`);
 }else if(exact){
  assert(await metric('Net sales after credits','100.00'));
  assert(await metric('Recorded collections','100.00'));
  assert(await metric('Bills issued','1'));
  const tenders=await evaluate(`[...document.querySelectorAll('table tr')].map(row=>row.innerText).filter(row=>row.startsWith('Cash')||row.startsWith('UPI'))`);
  assert(tenders.some((row:string)=>row.startsWith('Cash')&&row.includes('40.00')));
  assert(tenders.some((row:string)=>row.startsWith('UPI')&&row.includes('60.00')));
  await shot('exact-sale.png');
  console.log(JSON.stringify({screen:join(root,'exact-sale.png'),company,invoiceId:fixture.invoiceId,orderId:fixture.orderId}));
 }else{
 await customDates('2026-11-14','2026-11-14');
 await wait(()=>metric('Final billed','1,680.00'),'Saturday total');await shot(company?'company-branch-sales.png':'sales-desktop.png');
 await select('branch',ids.beach);await wait(()=>metric('Final billed','1,470.00'),'branch filter');await select('branch','');await select('dates','This month');await wait(()=>metric('Final billed','1,890.00'),'month total');
 const csv=await captureCSV();assert.equal(Number(csvRecords(csv).find(r=>r.section==='Summary'&&r.metric==='billed')!.paise),189000);writeFileSync(join(root,'browser-export.csv'),csv);
 sql(`update public.branch_business_status set last_contact='2026-11-15T00:00:00Z' where branch_id=${q(ids.mvp)}`);await click('Refresh');await wait(()=>evaluate("document.querySelector('.sales-coverage [role=status] strong')?.textContent==='Partial'"),'partial coverage');await send('Emulation.setDeviceMetricsOverride',{width:390,height:1000,deviceScaleFactor:1,mobile:true});await shot('sales-mobile-partial.png');assert(await evaluate('document.documentElement.scrollWidth<=window.innerWidth'),'Page overflows phone width');
 const ui={result:'passed',sourceHashes:Object.fromEntries(['apps/company-admin/src/OwnerSales.tsx','apps/company-admin/src/sales-api.ts','apps/company-admin/src/cloud.css','packages/domain/src/reports.ts'].map(p=>[p,createHash('sha256').update(readFileSync(p)).digest('hex')])),actualComponent:true,realPostgresRPC:true,authTransport:company?'fixture company account; hosted login not exercised':'fixture owner; hosted login not exercised',checks:['Today default','custom Saturday total','authorized branch filter','month total','CSV clicked and parsed','stale branch marked Partial','390px layout without page overflow'],screenshots:[join(root,company?'company-branch-sales.png':'sales-desktop.png'),join(root,'sales-mobile-partial.png')],physicalPhone:false,hostedAuth:false};writeFileSync('artifacts/owner-sales/browser-result.json',JSON.stringify(ui,null,2));console.log(JSON.stringify(ui,null,2));
 }
}catch(error){
 if(socket){writeFileSync(join(root,'failure.txt'),String(await evaluate('document.body.innerText').catch(()=>'')));await shot('failure.png').catch(()=>{});}
 throw error;
}finally{
 socket?.close();child.kill();rpc.closeAllConnections();await new Promise<void>(r=>rpc.close(()=>r()));
 await stop();
 if(redesign)sql(`begin;
   delete from public.historical_sales_rows where import_id=${q(historicalImport)};
   delete from public.historical_sales_imports where id=${q(historicalImport)};
   delete from public.branches where restaurant_id=${q(ids.restaurantA)} and id in (${q(historicalBranch)},${q(unsyncedBranch)});
   commit;`);
 else sql(`update public.branch_business_status set last_contact=${q(reportClock)} where branch_id=${q(ids.mvp)}`);
}









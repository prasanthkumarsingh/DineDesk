import {csvRecords} from '../tests/helpers/csv';
import {execFileSync} from 'node:child_process';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {createServer} from 'node:http';
import {strict as assert} from 'node:assert';
import {createClient} from '@supabase/supabase-js';
import {SQLiteStore} from '../packages/db-sqlite/src/index';
import {createHub} from '../services/outlet-hub/src/server';
import {setStaffPin} from '../services/outlet-hub/src/auth';
import {roleTemplate} from '../packages/contracts/src/branch-config';
import {readSales,exportSales,type SalesFilters} from '../apps/company-admin/src/sales-api';
import {salesIds as ids,salesExpected,reportClock,salesFixture} from '../tests/fixtures/owner-sales';
import {renderExactPos} from './render-exact-pos-sale';

const root=resolve('artifacts/owner-sales','run-'+Date.now());mkdirSync(root,{recursive:true});
console.log('Applying migrations and SQL regressions to a new disposable database');
execFileSync(process.execPath,['scripts/verify-postgres.mjs'],{encoding:'utf8',windowsHide:true,maxBuffer:16*1024*1024});
const pgResult=JSON.parse(readFileSync('artifacts/dynamic-config/postgres-results.json','utf8')),database=pgResult.database;
if(!/^dinedesk_[a-z0-9_]+_test$/.test(database))throw Error('Disposable DB required');
const psql=resolve('artifacts/postgres-runtime/pgsql/bin/psql.exe'),pg=['-h','127.0.0.1','-p',process.env.DINEDESK_TEST_PG_PORT||'55539','-U','postgres','-d',database,'-X','-q','-At','-v','ON_ERROR_STOP=1'];
const sql=(s:string)=>execFileSync(psql,[...pg,'-f','-'],{input:s,stdio:['pipe','pipe','pipe'],encoding:'utf8',windowsHide:true,maxBuffer:32*1024*1024,env:{...process.env,PGCLIENTENCODING:'UTF8'}}).trim();
const quote=(s:unknown)=>"'"+String(s).replaceAll("'","''")+"'",literal=(v:unknown)=>v==null?'null':typeof v==='object'?quote(JSON.stringify(v))+'::jsonb':typeof v==='number'||typeof v==='boolean'?String(v):quote(v);
sql(`insert into auth.users values(${quote(ids.ownerA)},'sales-owner-a@example.test',now()),(${quote(ids.ownerB)},'sales-owner-b@example.test',now()),(${quote(ids.staff)},'sales-staff@example.test',now()),(${quote(ids.company)},'sales-company@example.test',now()),(${quote(ids.unverified)},'sales-unverified@example.test',null);
 insert into public.restaurants values(${quote(ids.restaurantA)},'Fictional Sales Café'),(${quote(ids.restaurantB)},'Fictional Other Restaurant');
 insert into public.branches values(${quote(ids.beach)},${quote(ids.restaurantA)},'Beach Road'),(${quote(ids.mvp)},${quote(ids.restaurantA)},'MVP'),(${quote(ids.foreignBeach)},${quote(ids.restaurantB)},'Beach Road');
 insert into public.restaurant_memberships values(${quote(ids.restaurantA)},${quote(ids.ownerA)},'owner'),(${quote(ids.restaurantB)},${quote(ids.ownerB)},'owner'),(${quote(ids.restaurantA)},${quote(ids.staff)},'staff'),(${quote(ids.restaurantA)},${quote(ids.unverified)},'owner');
 insert into public.branch_permissions values(${quote(ids.restaurantA)},${quote(ids.beach)},${quote(ids.staff)});insert into public.company_staff values(${quote(ids.company)},'admin');`);
const functions=new Set(['hub_business_exchange','hub_business_read','owner_sales_report','company_sales_report','read_branch_floor','save_branch_floor','hub_floor_exchange']);
function rpc(name:string,args:Record<string,unknown>,actor?:string){if(!functions.has(name))throw Error('Unsupported fixture RPC');const fields=Object.entries(args).map(([key,v])=>{if(!/^[a-z_]+$/.test(key))throw Error('Invalid parameter');return key+'=>'+literal(v);}).join(',');return JSON.parse(sql(`begin;set local role ${actor?'authenticated':'anon'};${actor?`set local "request.jwt.claim.sub"=${quote(actor)};`:''}select coalesce(to_jsonb(public.${name}(${fields})),'null'::jsonb)::text;commit;`)||'null');}
let offlineDevice:string|undefined,dropBusinessAckFor:string|undefined,droppedBusinessAck=false;
const gateway=createServer(async(req,res)=>{try{const name=req.url!.split('/').at(-1)!;if(!functions.has(name)){res.writeHead(404).end('{"message":"Not part of fixture"}');return;}let raw='';for await(const chunk of req)raw+=chunk;const body=JSON.parse(raw);if(offlineDevice&&body.device_secret===offlineDevice){res.writeHead(503).end('{"message":"Fixture WAN offline"}');return;}const bearer=String(req.headers.authorization||'').replace('Bearer ','');const actor=Object.values(ids).includes(bearer)&&bearer.startsWith('d001')?bearer:undefined;if(name.endsWith('_sales_report')&&!body.reference_time)body.reference_time=reportClock;const result=rpc(name,body,actor);if(name==='hub_business_exchange'&&dropBusinessAckFor&&body.records.some((record:{id:string})=>record.id===dropBusinessAckFor)){dropBusinessAckFor=undefined;droppedBusinessAck=true;res.destroy();return;}res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify(result));}catch{res.writeHead(403,{'content-type':'application/json'}).end('{"message":"Disposable reporting RPC rejected request"}');}});
await new Promise<void>(r=>gateway.listen(0,'127.0.0.1',r));const address=gateway.address();if(!address||typeof address==='string')throw Error('Missing fixture address');const cloud='http://127.0.0.1:'+address.port;
const db=(owner:string)=>createClient(cloud,'sb_publishable_disposable',{auth:{persistSession:false,autoRefreshToken:false},global:{headers:{authorization:'Bearer '+owner}}});
const owner=db(ids.ownerA),filters:SalesFilters={restaurant:ids.restaurantA,branch:'',preset:'Custom dates',from:'2026-11-14',to:'2026-11-14',group:'day'};
type Hub=ReturnType<typeof createHub>;const hubs:Hub[]=[];
async function hub(branch:'beach'|'mvp'|'foreignBeach',late=true){
 const state=salesFixture(branch,late),path=join(root,branch+'.db'),secret=createHash('sha256').update('fictional-'+branch).digest('hex');
 sql(`insert into public.pos_setup_codes(code_hash,branch_id,expires_at) values(sha256(convert_to(${quote('code-'+branch)},'UTF8')),${quote(state.outletId)},now()+interval '1 hour');insert into public.pos_primary_hubs(branch_id,device_hash,code_hash) values(${quote(state.outletId)},sha256(convert_to(${quote(secret)},'UTF8')),sha256(convert_to(${quote('code-'+branch)},'UTF8')));`);
 const initial=new SQLiteStore(path,{empty:true,tenantId:state.tenantId,outletId:state.outletId,branchActivation:true});initial.db.prepare('UPDATE outlet_state SET body=? WHERE id=1').run(JSON.stringify(state));initial.policy.apply({version:1,restaurantId:state.tenantId,branchId:state.outletId,staff:[{id:'reporter',name:'Fictional Nila',role:'Manager',active:true,permissions:roleTemplate('Manager')}]});setStaffPin(initial,'reporter','7391');initial.db.prepare('UPDATE pos_activation SET binding=? WHERE id=1').run(JSON.stringify({restaurantId:state.tenantId,branchId:state.outletId,restaurantName:state.settings.restaurant,branchName:branch==='mvp'?'MVP':'Beach Road',deviceSecret:secret}));initial.close();
 const h=createHub(path,randomUUID(),{activation:{url:cloud,key:'sb_publishable_disposable',protect:v=>v}});h.businessSync.stopped=true;hubs.push(h);await h.app.ready();return h;
}
async function flush(h:Hub){h.businessSync.stopped=false;for(let n=0;n<100;n++){await h.businessSync.tick();const status=h.store.delivery.status();assert.equal(status.invalid,0,JSON.stringify(status.issues));if(status.pending===0&&status.dirty===0){await h.businessSync.tick();h.businessSync.stopped=true;sql(`update public.branch_business_status set last_contact=${quote(reportClock)},last_received=${quote(reportClock)} where branch_id=${quote(h.store.read().outletId)}`);return;}}throw Error('Fixture outbox did not drain');}
const verified:string[]=[];
try{
 const a=await hub('beach',false);assert.equal(a.store.read().settings.taxBps,1800);assert.equal(a.store.read().menu[0].price,999999);await flush(a);
 const partial=await readSales(owner,filters);assert(partial.partial);assert.equal(partial.summary.billed,52500);assert.equal(partial.branches.find(b=>b.id===ids.mvp)!.billed,null);verified.push('Unsynced MVP is Unknown; all-branch received total is Partial');
 const company=db(ids.company);
 await assert.rejects(()=>readSales(company,{...filters,company:true}));
 sql(`insert into public.company_restaurant_sales_grants values(${quote(ids.company)},${quote(ids.restaurantA)});`);
 const companyPartial=await readSales(company,{...filters,company:true});
 assert.deepEqual(companyPartial.summary,partial.summary);
 assert.deepEqual(companyPartial.branches,partial.branches);
 await assert.rejects(()=>readSales(company,{...filters,company:true,restaurant:ids.restaurantB}));
 verified.push('Explicit company permission, foreign-restaurant denial, and owner/company parity with synced Beach Road and unsynced MVP');
 const late=salesFixture('beach');a.store.db.exec('BEGIN IMMEDIATE');try{a.store.db.prepare('UPDATE outlet_state SET body=? WHERE id=1').run(JSON.stringify(late));a.store.db.exec('COMMIT');}catch(e){a.store.db.exec('ROLLBACK');throw e;}await flush(a);
 const b=await hub('mvp');await flush(b);const foreign=await hub('foreignBeach');await flush(foreign);
 sql(`update public.branch_business_records set received_at=${quote(reportClock)} where branch_id=${quote(ids.beach)} and entity_id='order-A-late'`);
 const saturday=await readSales(owner,filters);assert.deepEqual(saturday.summary,salesExpected.saturday);assert.equal(saturday.partial,false);verified.push('Late Saturday upload remains Saturday; discounted, unpaid and mixed-tender bills reconcile');
 const sunday=await readSales(owner,{...filters,preset:'Yesterday'});assert.deepEqual(sunday.summary,salesExpected.sunday);
 const monday=await readSales(owner,{...filters,preset:'Today'});assert.deepEqual(monday.summary,salesExpected.monday);verified.push('Today/Yesterday use branch business dates; money refund is separate from sales credit');
 const month=await readSales(owner,{...filters,preset:'This month',group:'day'});assert.deepEqual(month.summary,salesExpected.november);assert.equal(month.series.length,30);assert.equal(month.series.reduce((n,r)=>n+(r.billed||0),0),189000);assert.equal(month.series.find(r=>r.period==='2026-11-14')?.billed,168000);assert.equal(month.branches.find(b=>b.id===ids.beach)!.billed,168000);assert.deepEqual(month.payments.map(p=>[p.method,p.recorded,p.refunds]),[['Card',21000,0],['Cash',55750,0],['Pluxee',0,0],['UPI',70250,10000]]);
 const year=await readSales(owner,{...filters,preset:'This year',group:'month'});assert.deepEqual(year.summary,salesExpected.year2026);assert.equal(year.series.length,12);const years=await readSales(owner,{...filters,from:'2025-12-31',to:'2026-12-31',group:'year'});assert.deepEqual(years.series.map(s=>s.period),['2025','2026']);assert.equal(years.series[0].billed,10500);assert.equal(years.series[1].billed,210000);assert.deepEqual((await readSales(owner,{...filters,from:'2025-01-01',to:'2025-12-31'})).summary,salesExpected.year2025);verified.push('Daily/monthly/yearly boundaries, zero buckets and guest split count checked against literal oracle');
 const drill=await readSales(owner,{...filters,preset:'This month'},0,2,undefined,'bills');assert.equal(drill.detailCount,5);assert(drill.details.every(d=>d.kind==='bill'));const boundary=await readSales(owner,{...filters,preset:'Today'},0,50,'2026-01-01T01:00:00Z');assert.equal(boundary.branches.find(b=>b.id===ids.beach)!.date_from,'2026-01-01');assert.equal(boundary.branches.find(b=>b.id===ids.mvp)!.date_from,'2025-12-31');assert.equal(boundary.summary.billed,21000);assert.equal((await readSales(db(ids.ownerB),{...filters,restaurant:ids.restaurantB,branch:''})).summary.billed,945000);verified.push('Server bill drill-down, different simultaneous branch business dates and other owner own-scope access verified');const branch=await readSales(owner,{...filters,preset:'This month',branch:ids.beach});assert.deepEqual(branch.summary,salesExpected.beachNovember);
 // Read-only API path used by the existing reconciliation CLI, against actual SQLite/cloud.
 const login=await a.app.inject({method:'POST',url:'/v1/staff/login',headers:{authorization:'Bearer '+a.token},payload:{staff:'reporter',pin:'7391'}});assert.equal(login.statusCode,200);const reconciliation=await a.app.inject({url:'/v1/sync/reconcile?date=2026-11-14',headers:{authorization:'Bearer '+a.token,'x-staff-session':login.json().session}});assert.equal(reconciliation.statusCode,200);const rec=reconciliation.json();assert.deepEqual(rec.missingInCloud,[]);assert.deepEqual(rec.mismatched,[]);assert.equal(rec.localTotals.total,147000);assert.equal(rec.localTotals.discount,10000);const beachSaturday=await readSales(owner,{...filters,branch:ids.beach});assert.equal(beachSaturday.summary.billed,rec.localTotals.total);assert.equal(beachSaturday.summary.recorded_collections,rec.localTotals.tenders);assert.equal(beachSaturday.summary.tax,rec.localTotals.tax);verified.push('Report matched the existing /v1/sync/reconcile branch tool path on original business date');
 const receipt=sql(`select jsonb_agg(jsonb_build_object('eventId',event_id,'kind',kind,'id',entity_id,'version',version,'hash',body_hash,'body',body,'schemaVersion',1)) from public.branch_business_receipts where branch_id=${quote(ids.beach)}`);const retries=JSON.parse(receipt);for(let offset=0;offset<retries.length;offset+=20){const binding=JSON.parse(String(a.store.db.prepare('SELECT binding FROM pos_activation WHERE id=1').get()!.binding));const response=rpc('hub_business_exchange',{device_secret:binding.deviceSecret,restaurant_id:ids.restaurantA,branch_id:ids.beach,records:retries.slice(offset,offset+20),delivery_status:{pending:0,invalid:0,backfillComplete:true}});assert(response.every((r:{status:string})=>r.status==='duplicate'));}sql(`update public.branch_business_status set last_contact=${quote(reportClock)} where branch_id=${quote(ids.beach)}`);assert.deepEqual((await readSales(owner,filters)).summary,salesExpected.saturday);verified.push('Retry did not duplicate sales, guest bills, collection or refund; KOT cancellation/reprints excluded from revenue');
 for(const who of [ids.ownerB,ids.staff,ids.company,ids.unverified])await assert.rejects(()=>readSales(db(who),filters));await assert.rejects(()=>readSales(owner,{...filters,branch:ids.foreignBeach}));await assert.rejects(()=>readSales(owner,{...filters,restaurant:ids.restaurantB}));assert.equal(sql(`begin;set local role authenticated;set local "request.jwt.claim.sub"=${quote(ids.ownerB)};select count(*) from public.owner_sales_invoice_facts where branch_id=${quote(ids.beach)};commit;`),'0');verified.push('API denies foreign owner, cross-restaurant branch, assigned staff, company admin and unverified owner; view RLS also denies foreign rows');
 const exported=await exportSales(owner,{...filters,preset:'This month'},2);assert.deepEqual(exported.report.summary,salesExpected.november);assert(exported.csv.includes('A-split-guest-1'));assert(exported.csv.includes('A-split-guest-2'));assert(exported.csv.includes('partial-refund'));const csvRows=csvRecords(exported.csv);for(const [metric,value] of Object.entries(salesExpected.november)){const row=csvRows.find(r=>r.section==='Summary'&&r.metric===metric)!;assert.equal(Number(row[metric==='bill_count'?'count':'paise']),value,'CSV '+metric);}const billRows=csvRows.filter(r=>r.section==='Detail'&&r.kind==='bill');assert.equal(billRows.length,5);assert.equal(new Set(billRows.map(r=>r.branch_id+':'+r.bill_id)).size,5);assert.equal(csvRows.filter(r=>r.section==='Detail'&&r.kind==='collection').reduce((n,r)=>n+Number(r.amount_paise),0),147000);writeFileSync(join(root,'sales.csv'),exported.csv);verified.push('CSV uses identical RPC filters/calculations and includes every paginated evidence entry');
 assert.equal(sql(`select public.sales_business_date(null,'2026-01-01T01:00:00Z','{"timezone":"Asia/Kolkata","businessDayCutoff":240}')`),'2026-01-01');assert.equal(sql(`select public.sales_business_date(null,'2026-01-01T07:00:00Z','{"timezone":"America/New_York","businessDayCutoff":240}')`),'2025-12-31');assert.equal(sql(`select public.sales_business_date(null,'2026-03-08T07:30:00Z','{"timezone":"America/New_York","businessDayCutoff":240}')`),'2026-03-07');verified.push('Configured timezone, cutoff, year rollover and DST date fallback verified');
 sql(`update public.branch_business_status set last_contact='2026-11-15T00:00:00Z' where branch_id=${quote(ids.mvp)}`);assert((await readSales(owner,filters)).partial);sql(`update public.branch_business_status set last_contact=${quote(reportClock)} where branch_id=${quote(ids.mvp)}`);
 for(const preset of ['Today','This month','This year']){
  for(const branch of ['',ids.beach]){
   const selection={...filters,preset,branch};
   const [ownerReport,companyReport]=await Promise.all([readSales(owner,selection),readSales(company,{...selection,company:true})]);
   assert.deepEqual(companyReport.summary,ownerReport.summary);
   assert.deepEqual(companyReport.branches,ownerReport.branches);
  }
 }
 verified.push('Company and owner Today, month and year reports match for Beach Road and all branches');

 const exactRestaurant='d0020000-0000-4000-8000-000000000003',exactBranch='d0030000-0000-4000-8000-000000000004',exactPath=join(root,'exact-sale.db'),secret=createHash('sha256').update('fictional-exact-sale').digest('hex');
 sql(`insert into public.restaurants(id,name) values(${quote(exactRestaurant)},'Exact sale restaurant');
 insert into public.restaurant_memberships values(${quote(exactRestaurant)},${quote(ids.ownerA)},'owner');
 insert into public.company_restaurant_sales_grants values(${quote(ids.company)},${quote(exactRestaurant)});
 insert into public.branches(id,restaurant_id,name) values(${quote(exactBranch)},${quote(exactRestaurant)},'Exact sale fixture');
 insert into public.pos_setup_codes(code_hash,branch_id,expires_at) values(sha256('exact-sale'::bytea),${quote(exactBranch)},now()+interval '1 hour');
 insert into public.pos_primary_hubs(branch_id,device_hash,code_hash) values(${quote(exactBranch)},sha256(convert_to(${quote(secret)},'UTF8')),sha256('exact-sale'::bytea));`);
 const initial=new SQLiteStore(exactPath,{empty:true,branchActivation:true});
 initial.bindActivatedBranch({restaurantId:exactRestaurant,branchId:exactBranch},JSON.stringify({restaurantId:exactRestaurant,branchId:exactBranch,restaurantName:'Exact sale fixture',branchName:'Exact sale fixture',deviceSecret:secret}));
 const existingTable={id:randomUUID(),name:'Sale table',section:'Room',seats:2};
 const initialState=initial.read();initialState.tables=[existingTable];
 initial.db.prepare('UPDATE outlet_state SET body=? WHERE id=1').run(JSON.stringify(initialState));
 initial.policy.apply({version:1,restaurantId:exactRestaurant,branchId:exactBranch,staff:[{id:'fixture-cashier',name:'Fixture cashier',role:'Manager',active:true,permissions:{...roleTemplate('Manager'),price:{mode:'allowed'}}}]});
 setStaffPin(initial,'fixture-cashier','7539');initial.close();
 const options={activation:{url:cloud,key:'sb_publishable_disposable',protect:(value:string)=>value}};
 let counter=createHub(exactPath,randomUUID(),options);counter.businessSync.stopped=true;hubs.push(counter);
 const adminHeaders=()=>({authorization:'Bearer '+counter.token});
 let operatorSession='';
 async function loginCounter(){
  const login=await counter.app.inject({method:'POST',url:'/v1/staff/login',headers:adminHeaders(),payload:{staff:'fixture-cashier',pin:'7539'}});
  assert.equal(login.statusCode,200,login.body);operatorSession=login.json().session;
 }
 async function submit(type:string,payload:Record<string,unknown>,id=randomUUID()){
  const command={type,payload,id,revision:counter.store.read().revision};
  const response=await counter.app.inject({method:'POST',url:'/v1/commands',headers:{...adminHeaders(),'x-staff-session':operatorSession},payload:command});
  assert.equal(response.statusCode,200,response.body);
  return command;
 }
 await loginCounter();
 const rendered=process.argv.includes('--rendered-exact');
 const floorScope={target_restaurant:exactRestaurant,target_branch:exactBranch};
 const floor=()=>rpc('read_branch_floor',floorScope,ids.ownerA);
 const floorFixture={restaurantId:exactRestaurant,branchId:exactBranch,rpc:(name:string,parameters:Record<string,unknown>)=>rpc(name,parameters,ids.ownerA)};
 async function waitFloor(check:()=>boolean){
  const deadline=Date.now()+12000;
  while(Date.now()<deadline){await counter.staffControl.tick();if(check())return;await new Promise(resolve=>setTimeout(resolve,100));}
  throw Error('Floor exchange did not converge');
 }
 await waitFloor(()=>floor()?.version===0);
 offlineDevice=secret;
 if(!rendered)rpc('save_branch_floor',{...floorScope,expected_version:0,new_tables:[existingTable,{id:randomUUID(),name:'Fixture T01',section:'Room',seats:2}],reason:'Fixture offline floor edit'},ids.ownerA);
 assert.equal(counter.store.read().settings.taxBps,0);
 const product=(id:string,name:string,price:number)=>({id,name,price,active:true,station:'Kitchen',category:'Food',icon:'',veg:true,eligible:true,variants:[{name:'Regular',extra:0}],modifiers:[]});
 await submit('menu',{create:product('exact-tea','Tea',2000)});
 await submit('menu',{create:product('exact-dosa','Dosa',6000)});
 if(rendered)await renderExactPos(counter,root,'bill',floorFixture);
 else {
  await submit('shiftOpen',{opening:0});
  const order=(await submit('open',{table:existingTable.id,channel:'Dine-in',guests:2})).id;
  await submit('add',{orderId:order,menuId:'exact-tea',qty:2});
  await submit('kot',{orderId:order});
  await submit('add',{orderId:order,menuId:'exact-dosa'});
  await submit('kot',{orderId:order});
  await submit('invoice',{orderId:order,mode:'whole'});
  const invoice=counter.store.read().invoices.find(row=>row.orderId===order)!;
  const bill={invoiceId:invoice.id};
  await submit('billPrint',bill);await submit('billPrint',bill);
 }
 const requestedFloor=floor(),version=requestedFloor.version;
 const tableId=requestedFloor.tables.find((table:{id:string})=>table.id!==existingTable.id)?.id as string;
 assert(tableId);
 assert.equal(version,1);
 assert.equal(requestedFloor.applied_version,0);
 assert(!counter.store.read().tables.some(table=>table.id===tableId));
 await assert.rejects(async()=>rpc('save_branch_floor',{...floorScope,expected_version:0,new_tables:[],reason:'Stale support edit'},ids.company));
 const order=counter.store.read().orders[0].id;
 const tickets=counter.store.read().tickets.filter(t=>t.orderId===order&&!t.kind);
 assert.deepEqual(tickets.map(t=>t.changes.map(row=>[row.name,row.qty])),[[['Tea',2]],[['Dosa',1]]]);
 for(const ticket of tickets)assert.deepEqual(counter.store.read().jobs.filter(job=>job.ticketId===ticket.id).map(job=>job.copy).sort(),['COUNTER','KITCHEN']);
 const invoice=counter.store.read().invoices.find(row=>row.orderId===order)!;
 assert.equal(invoice.total,10000);
 assert.deepEqual(counter.store.read().jobs.filter(job=>job.ticketId==='bill-'+invoice.id).map(job=>job.copy),['COUNTER']);
 // The bill survives a counter restart before its first reporting upload.
 await counter.app.close();hubs.pop();
 counter=createHub(exactPath,randomUUID(),options);counter.businessSync.stopped=true;hubs.push(counter);await loginCounter();
 assert.equal(counter.store.read().invoices.find(row=>row.id===invoice.id)?.total,10000);
 const exactFilters={...filters,restaurant:exactRestaurant,branch:exactBranch,from:invoice.businessDate!,to:invoice.businessDate!};
 assert.equal((await readSales(owner,exactFilters)).summary.net,null);
 offlineDevice=undefined;
 await waitFloor(()=>counter.store.floorVersion()===1&&floor().applied_version===1);
 assert.equal(counter.store.read().tables.find(table=>table.id===tableId)?.name,'Fixture T01');
 assert.equal(counter.store.read().tables.filter(table=>table.id===tableId).length,1);
 const floorEvidence={branchId:exactBranch,tableId,rendered,requestedVersion:version,sqliteVersion:counter.store.floorVersion(),confirmedVersion:floor().applied_version,
  audit:floor().change,lastCounterResponse:floor().counter_response_at};
 writeFileSync(join(root,'floor-trace.json'),JSON.stringify(floorEvidence,null,2));
 await flush(counter);
 const beforeCollection=await readSales(owner,exactFilters);
 assert.deepEqual([beforeCollection.summary.bill_count,beforeCollection.summary.net,beforeCollection.summary.unpaid,beforeCollection.summary.recorded_collections],[1,10000,10000,0]);
 assert.equal(beforeCollection.summary.tax,0);
 assert.equal(beforeCollection.summary.charges,0);
 if(rendered)await renderExactPos(counter,root,'pay',floorFixture);
 else {
  await submit('pay',{invoiceId:invoice.id,method:'Cash',amount:4000,received:5000});
  await submit('pay',{invoiceId:invoice.id,method:'UPI',amount:6000,reference:'fictional reference'});
 }
 const [cash,upi]=counter.store.read().invoices.find(row=>row.id===invoice.id)!.payments;
 const upiCommand=counter.store.db.prepare('SELECT request FROM command_receipts WHERE id=?').get(upi.id);
 const replay=await counter.app.inject({method:'POST',url:'/v1/commands',headers:{...adminHeaders(),'x-staff-session':operatorSession},payload:JSON.parse(String(upiCommand?.request))});
 assert.equal(replay.statusCode,200,replay.body);
 dropBusinessAckFor=order;
 counter.businessSync.stopped=false;
 const uploadDeadline=Date.now()+15000;
 while(Date.now()<uploadDeadline){
  await counter.businessSync.tick();
  if(droppedBusinessAck&&counter.store.delivery.status().pending===0&&counter.store.delivery.status().dirty===0)break;
  await new Promise(resolve=>setTimeout(resolve,150));
 }
 assert(droppedBusinessAck,'Expected a committed reporting upload with its response dropped');
 await flush(counter);
 const afterCollection=await readSales(owner,exactFilters);
 const companyExact=await readSales(company,{...exactFilters,company:true});
 assert.deepEqual(companyExact.summary,afterCollection.summary);
 assert.deepEqual([afterCollection.summary.bill_count,afterCollection.summary.net,afterCollection.summary.unpaid,afterCollection.summary.recorded_collections],[1,10000,0,10000]);
 assert.deepEqual(afterCollection.payments.filter(row=>row.recorded>0).map(row=>[row.method,row.recorded]),[['Cash',4000],['UPI',6000]]);
 const stored=JSON.parse(sql(`select body from public.branch_business_records where branch_id=${quote(exactBranch)} and kind='order' and entity_id=${quote(order)}`));
 assert.equal(stored.invoices[0].id,invoice.id);
 assert.deepEqual(stored.invoices[0].payments.map((payment:any)=>payment.id),[cash.id,upi.id]);
 assert.equal(stored.invoices[0].payments[0].change,1000);
 assert(stored.invoices[0].payments.every((payment:any)=>payment.settlement==='unsettled'&&!('reference' in payment)));
 const receiptRows=sql(`select jsonb_agg(jsonb_build_object('eventId',event_id,'kind',kind,'id',entity_id,'version',version,'hash',body_hash,'body',body,'schemaVersion',1)) from public.branch_business_receipts where branch_id=${quote(exactBranch)} and entity_id=${quote(order)}`);
 const duplicates=rpc('hub_business_exchange',{device_secret:secret,restaurant_id:exactRestaurant,branch_id:exactBranch,records:JSON.parse(receiptRows),delivery_status:{pending:0,invalid:0,backfillComplete:true}});
 assert(duplicates.every((row:{status:string})=>row.status==='duplicate'));
 assert.deepEqual((await readSales(owner,exactFilters)).summary,afterCollection.summary);
 const wholeTableEvidence={restaurantId:exactRestaurant,branchId:exactBranch,orderId:order,invoiceId:invoice.id,ticketIds:tickets.map(ticket=>ticket.id),paymentIds:[cash.id,upi.id],
  businessDate:invoice.businessDate,rendered,droppedBusinessAck,beforeCollection:beforeCollection.summary,afterCollection:afterCollection.summary,tenders:afterCollection.payments.filter(row=>row.recorded>0)};
 writeFileSync(join(root,'exact-sale.json'),JSON.stringify(wholeTableEvidence,null,2));
 verified.push('Exact Tea and Dosa sale survived a hub restart, uploaded unpaid then paid, and reconciled both reports without duplicate KOT jobs, bill or payment');
 const result={database,floorEvidence,wholeTableEvidence,verified,expected:salesExpected,actual:{saturday:saturday.summary,sunday:sunday.summary,monday:monday.summary,november:month.summary,year2026:year.summary},reconciliation:rec.localTotals,migrationHash:createHash('sha256').update(readFileSync('supabase/migrations/202611220001_owner_sales_reports.sql')).digest('hex'),transport:'Real SQLite exporter/hub sync and local HTTP RPC bridge to PostgreSQL functions/RLS; fixture auth and identity protection, not hosted Auth/PostgREST',uiRuntime:rendered,physicalDevices:false,hosted:false};mkdirSync('artifacts/owner-sales',{recursive:true});writeFileSync('artifacts/owner-sales/verification.json',JSON.stringify(result,null,2));writeFileSync(join(root,'verification.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));
}finally{for(const h of hubs)await h.app.close();gateway.closeAllConnections();await new Promise<void>(r=>gateway.close(()=>r()));}








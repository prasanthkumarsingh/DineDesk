import {businessSchema} from '../../contracts/src/branch-config';
import {BusinessDelivery} from './business-sync';
import type {z} from 'zod';
import {StaffPolicy} from './staff-policy';
import {DatabaseSync} from 'node:sqlite';
import {existsSync,mkdirSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {migrate,project,projectEvents} from './schema';
import {canonical} from '../../contracts/src/canonical';
import {importEnvelopeSchema,validateImport} from '../../contracts/src/migration';
import {ticketText} from '../../printer-adapters/src/index';
import type {State,Command,StaffSession,Availability} from '../../contracts/src/index';
import {applyCommand,initializeAvailability} from '../../domain/src/index';
import {archiveMenuItem} from "../../domain/src/availability";
import {seed} from '../../domain/src/seed';
import {applyWaiter} from '../../domain/src/waiter';
import type {WaiterCommand,WaiterResult} from '../../contracts/src/waiter';
export class SQLiteStore {
 db:DatabaseSync;
 policy!:StaffPolicy;
 delivery!:BusinessDelivery;
 constructor(path:string,options:{empty?:boolean;tenantId?:string;outletId?:string;branchActivation?:boolean}={}){
  this.db=new DatabaseSync(path);
  let existingSchema: boolean;
  try{existingSchema=!!this.db.prepare("SELECT name FROM sqlite_master WHERE type='table' LIMIT 1").get();
  if(path!==':memory:'&&existsSync(path)&&existingSchema){
   const directory=join(dirname(path),'backups');mkdirSync(directory,{recursive:true});
   this.db.prepare('VACUUM INTO ?').run(join(directory,`pre-migration-${Date.now()}-${randomUUID()}.db`));
  }
  migrate(this.db);
  }catch(error){this.db.close();throw error;}
  this.db.exec(`CREATE TABLE IF NOT EXISTS waiter_devices (token_hash TEXT PRIMARY KEY, id TEXT NOT NULL, tenant_id TEXT NOT NULL, outlet_id TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS waiter_results (id TEXT PRIMARY KEY, device_id TEXT NOT NULL, actor TEXT NOT NULL, request TEXT NOT NULL, result TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS waiter_cancellations (id TEXT PRIMARY KEY, device_id TEXT NOT NULL, actor TEXT NOT NULL);`);
  this.db.exec(`PRAGMA journal_mode=WAL;
   CREATE TABLE IF NOT EXISTS outlet_state (id INTEGER PRIMARY KEY CHECK(id=1), body TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS report_sync (outlet_id TEXT PRIMARY KEY, synced_at TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS sync_cursor (tenant_id TEXT PRIMARY KEY, cursor TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS item_channel_availability (
    tenant_id TEXT NOT NULL,outlet_id TEXT NOT NULL,menu_item_id TEXT NOT NULL,channel TEXT NOT NULL CHECK(channel IN ('Dine-in','Takeaway','Home Delivery','Swiggy','Zomato')),
    is_enabled INTEGER NOT NULL CHECK(is_enabled IN (0,1)),revision INTEGER NOT NULL,updated_at TEXT NOT NULL,updated_by TEXT NOT NULL,
    PRIMARY KEY(tenant_id,outlet_id,menu_item_id,channel));
   CREATE TABLE IF NOT EXISTS availability_audit (command_id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL,outlet_id TEXT NOT NULL,body TEXT NOT NULL);
  `);
  this.db.exec('CREATE INDEX IF NOT EXISTS availability_scope ON item_channel_availability(tenant_id,outlet_id)');
  const columns=this.db.prepare('PRAGMA table_info(item_channel_availability)').all() as {name:string}[];
  if(!columns.some(c=>c.name==='available_at'))this.db.exec('ALTER TABLE item_channel_availability ADD COLUMN available_at TEXT;');
  if(!columns.some(c=>c.name==='resume_command_id'))this.db.exec('ALTER TABLE item_channel_availability ADD COLUMN resume_command_id TEXT;');
  this.db.exec('CREATE TABLE IF NOT EXISTS pos_activation (id INTEGER PRIMARY KEY CHECK(id=1), pending TEXT, binding TEXT, CHECK(pending IS NULL OR binding IS NULL))');
  this.db.exec(`CREATE TABLE IF NOT EXISTS kitchen_devices(token_hash TEXT PRIMARY KEY,id TEXT UNIQUE NOT NULL,tenant_id TEXT NOT NULL,outlet_id TEXT NOT NULL,name TEXT NOT NULL,active INTEGER NOT NULL CHECK(active IN (0,1)));
   CREATE TABLE IF NOT EXISTS kitchen_receipts(id TEXT PRIMARY KEY,device_id TEXT NOT NULL,request TEXT NOT NULL,result TEXT NOT NULL);`);
  if(!this.db.prepare('SELECT id FROM outlet_state WHERE id=1').get()){
   const initial:State=options.empty?{
    revision:0,tenantId:options.tenantId||randomUUID(),outletId:options.outletId||randomUUID(),
    orders:[],tickets:[],jobs:[],invoices:[],shifts:[],menu:[],tables:[],events:[],outbox:[],commands:{},audit:[],
    settings:{restaurant:'Restaurant (awaiting activation)',taxBps:0,discountBps:0,kitchenPrinter:'',counterPrinter:'',printingMode:'simulation'},
   }:seed();
   this.transaction(()=>{
    this.db.prepare('INSERT INTO outlet_state VALUES (1,?)').run(JSON.stringify(initial));
    if(options.branchActivation && options.empty && !existingSchema) this.db.exec('INSERT INTO pos_activation (id) VALUES (1)');
   });
  }
  this.db.exec('CREATE TABLE IF NOT EXISTS floor_delivery(id INTEGER PRIMARY KEY CHECK(id=1),version INTEGER NOT NULL)');
  this.db.exec('CREATE TABLE IF NOT EXISTS floor_upload_status(id INTEGER PRIMARY KEY CHECK(id=1),attempted_at TEXT NOT NULL,error TEXT)');
  this.policy=new StaffPolicy(this.db,(business,version)=>this.configureBusiness(business,version),()=>project(this.db,this.read()));
  this.delivery=new BusinessDelivery(this.db,()=>this.read());
  this.transaction(()=>{const s=this.read();s.settings.enabledChannels??=['Dine-in','Takeaway','Home Delivery','Swiggy','Zomato'];s.settings.enabledTenders??=['Cash','UPI','Card','Pluxee'];this.persist(initializeAvailability(s));this.db.prepare('INSERT OR IGNORE INTO schema_migrations VALUES(?,?)').run(2,new Date().toISOString());});this.resumeDue();
 }
 restoreRestaurantName(binding:{restaurantId:string;branchId:string;restaurantName:string}){
  this.transaction(()=>{
   const s=this.read();
   if(s.tenantId!==binding.restaurantId||s.outletId!==binding.branchId||!binding.restaurantName.trim())return;
   if(!s.settings.restaurant.trim()||s.settings.restaurant==='Restaurant (awaiting activation)'){
    s.settings.restaurant=binding.restaurantName.trim();
    this.persist(s);
   }
  });
 }
 bindActivatedBranch(binding:{restaurantId:string;branchId:string;restaurantName?:string},sealed:string,heads:{kind:string;id:string;version:number;hash:string;body:unknown}[]=[]){return this.transaction(()=>{const s=this.read();if(s.orders.length||s.invoices.length||s.menu.length||s.events.length||s.shifts.length)throw Error('Existing restaurant data requires assisted activation review');s.tenantId=binding.restaurantId;s.outletId=binding.branchId;if(binding.restaurantName?.trim())s.settings.restaurant=binding.restaurantName.trim();this.persist(s);this.db.prepare('UPDATE staff_credentials SET tenant_id=?,outlet_id=?').run(s.tenantId,s.outletId);this.db.prepare('UPDATE pos_activation SET pending=NULL,binding=? WHERE id=1').run(sealed);this.policy.bindScope(binding);
  for(const head of heads){
   this.db.prepare('INSERT INTO business_heads(kind,id,version,hash,body) VALUES(?,?,?,?,?)')
    .run(head.kind,head.id,head.version,head.hash,JSON.stringify(head.body));
  }
 });}
 floorVersion(){return Number(this.db.prepare('SELECT version FROM floor_delivery WHERE id=1').get()?.version||0);}
 applyFloor(version:number,tables:NonNullable<z.infer<typeof businessSchema>['tables']>){
  return this.transaction(()=>{
   if(version<=this.floorVersion())return;
   const state=this.read();
   const previous=state.tables;
   const byId=new Map(tables.map(table=>[table.id,table]));
   if(byId.size!==tables.length)throw Error('Duplicate table IDs');
   if(state.orders.some(order=>order.mode==='Dine-in'&&order.status==='open'&&(!byId.has(order.table)||byId.get(order.table)?.archived))){
    throw Error('Close or move the open order before archiving this table');
   }
   state.tables=[...tables,...state.tables.filter(table=>!byId.has(table.id))];
   state.revision++;
   this.persist(state);
   this.policy.event('floor:'+version,state,'floor-applied','System',{performedBy:{id:'System',name:'System',role:'System'},source:'System',affectedRecord:'floor:'+version,before:previous,after:state.tables});
   this.db.prepare('INSERT INTO floor_delivery VALUES(1,?) ON CONFLICT(id) DO UPDATE SET version=excluded.version').run(version);
  });
 }
 private configureBusiness(business:z.infer<typeof businessSchema>,version:number){
  let s=this.read();const original=structuredClone(s);const actor={actor:'System',name:'System',role:'System',permissions:['owner-verified','menu-availability']};
  if(business.settings)s=applyCommand(s,{id:randomUUID(),revision:s.revision,type:'settings',payload:business.settings},actor);
  if(business.menu){if(new Set(business.menu.map(m=>m.id)).size!==business.menu.length)throw Error('Duplicate menu IDs');const incoming=business.menu.filter(item=>!s.menu.some(existing=>existing.id===item.id&&existing.archived));
   s.menu=[...s.menu.filter(item=>!incoming.some(next=>next.id===item.id)),...incoming];
   s=initializeAvailability(s);
   for(const item of incoming)if(item.archived)archiveMenuItem(s,item.id,new Date().toISOString(),'System');}
  if(business.tables&&!this.floorVersion()){if(new Set(business.tables.map(t=>t.id)).size!==business.tables.length)throw Error('Duplicate table IDs');if(s.orders.some(o=>o.status==='open'&&o.mode==='Dine-in'&&!business.tables!.some(t=>t.id===o.table)))throw Error('Cannot remove an occupied table');s.tables=business.tables;}
  for(const a of business.availability||[]){if(s.menu.some(item=>item.id===a.menuId&&item.archived))continue;const current=s.availability?.find(r=>r.menu_item_id===a.menuId&&r.channel===a.channel);if(!current)throw Error('Availability refers to a missing menu item');s=applyCommand(s,{id:randomUUID(),revision:s.revision,type:'availability',payload:{tenantId:s.tenantId,outletId:s.outletId,menuId:a.menuId,channel:a.channel,enabled:a.enabled,expected:{[a.channel]:current.revision}}},actor);}
  // Invalidate open screens and queued drafts, even when only the menu changed.
  s.revision++;s.events.push({id:randomUUID(),type:'branch-configuration',time:new Date().toISOString(),revision:s.revision});this.persist(s);this.policy.event(randomUUID(),original,'business-settings',actor.actor,{version,performedBy:this.policy.auditIdentity(actor),source:'System',affectedRecord:'policy:'+version,settings:business.settings,menuIds:business.menu?.map(m=>m.id)});
 }
 recordApproval<T>(change:()=>T){return this.transaction(change);}
 private transaction<T>(fn:()=>T):T{this.db.exec('BEGIN IMMEDIATE');try{const result=fn();this.db.exec('COMMIT');return result;}catch(e){this.db.exec('ROLLBACK');throw e;}}
 private persist(s:State){
  const previous=this.read();
  const business=(value:State)=>JSON.stringify([value.tenantId,value.outletId,value.menu,value.tables,value.orders,value.tickets,value.jobs,value.invoices,value.settings]);
  if(this.db.prepare('SELECT id FROM outlets WHERE id=?').get(s.outletId)&&business(previous)===business(s))projectEvents(this.db,s);else project(this.db,s);
  this.db.prepare('UPDATE outlet_state SET body=? WHERE id=1').run(JSON.stringify(s));
  const upsert=this.db.prepare('INSERT INTO item_channel_availability (tenant_id,outlet_id,menu_item_id,channel,is_enabled,revision,updated_at,updated_by,available_at,resume_command_id) VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(tenant_id,outlet_id,menu_item_id,channel) DO UPDATE SET is_enabled=excluded.is_enabled,revision=excluded.revision,updated_at=excluded.updated_at,updated_by=excluded.updated_by,available_at=excluded.available_at,resume_command_id=excluded.resume_command_id');
  for(const a of s.availability||[])upsert.run(a.tenant_id,a.outlet_id,a.menu_item_id,a.channel,Number(a.is_enabled),a.revision,a.updated_at,a.updated_by,a.available_at??null,a.resume_command_id??null);
  const audit=this.db.prepare('INSERT OR IGNORE INTO availability_audit VALUES (?,?,?,?)');
  for(const a of s.availabilityAudit||[])audit.run(a.command_id,a.tenant_id,a.outlet_id,JSON.stringify(a));
 }
 read():State {return JSON.parse((this.db.prepare('SELECT body FROM outlet_state WHERE id=1').get() as {body:string}).body);}
 kitchenSnapshot(){
  const s=this.read(),status=(id:string)=>s.preparation?.find(p=>p.ticketId===id);
  const tickets=s.tickets.filter(t=>!t.kind&&t.orderId).map(t=>{
   const p=status(t.id),cancellation=t.changes.some(c=>c.action==='CANCEL');
   return {id:t.id,number:t.number,orderId:t.orderId,table:t.tableName||t.table,channel:s.orders.find(o=>o.id===t.orderId)?.mode||'Unknown',time:t.time,station:t.station,cancellation,cancellationAcknowledged:!!p?.cancellationAcknowledged,status:p?.cancellationAcknowledged&&!t.changes.some(c=>c.action==='ADD')?'Acknowledged':p?.simulated?'Accepted':p?.status||'Accepted',version:p?.version||0,updatedAt:p?.updatedAt||t.time,
    changes:t.changes.map(c=>({...c,originalTickets:c.action==='CANCEL'?s.tickets.filter(o=>!o.kind&&o.id!==t.id&&o.orderId===t.orderId&&o.time<=t.time&&o.changes.some(l=>l.action==='ADD'&&l.name===c.name&&l.modifier===c.modifier)).map(o=>({id:o.id,number:o.number,status:status(o.id)?.status||'Accepted'})):[]}))};
  });
  // Never limit pending work; retain the latest 100 completed tickets for recall.
  const completed=tickets.filter(t=>['Ready','Served','Acknowledged'].includes(t.status)).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)).slice(0,100);
  return {tenantId:s.tenantId,outletId:s.outletId,restaurant:s.settings.restaurant,branch:s.outletId,tickets:[...tickets.filter(t=>!['Ready','Served','Acknowledged'].includes(t.status)).sort((a,b)=>a.time.localeCompare(b.time)||a.id.localeCompare(b.id)),...completed]};
 }
 updateKitchen(input:{id:string;ticketId:string;version:number;status:'Preparing'|'Ready'|'Acknowledged'},deviceId:string){return this.transaction(()=>{
  const s=this.read();const device=this.db.prepare('SELECT id,name FROM kitchen_devices WHERE id=? AND tenant_id=? AND outlet_id=? AND active=1').get(deviceId,s.tenantId,s.outletId);if(!device)throw Error('Kitchen device disabled or wrong branch');
  const request=canonical(input),prior=this.db.prepare('SELECT request,result,device_id FROM kitchen_receipts WHERE id=?').get(input.id) as {request:string;result:string;device_id:string}|undefined;
  if(prior){if(prior.request!==request||prior.device_id!==deviceId)throw Error('Kitchen request ID reused');return JSON.parse(prior.result);}
  const ticket=s.tickets.find(t=>t.id===input.ticketId&&!t.kind);if(!ticket)throw Error('Committed KOT not found');
  s.preparation??=[];let prep=s.preparation.find(p=>p.ticketId===ticket.id);const version=prep?.version||0;
  if(input.version!==version)throw Error('Ticket changed on another display. Refresh before acting.');
  const cancellation=ticket.changes.some(c=>c.action==='CANCEL'),current=prep?.simulated?'Accepted':prep?.status||'Accepted';
  if(input.status==='Acknowledged'?(!cancellation||!!prep?.cancellationAcknowledged):((cancellation&&!prep?.cancellationAcknowledged)||!ticket.changes.some(c=>c.action==='ADD')||!(current==='Accepted'&&input.status==='Preparing'||current==='Preparing'&&input.status==='Ready')))throw Error('Invalid kitchen transition');
  const now=new Date().toISOString();if(!prep){prep={ticketId:ticket.id,status:'Accepted',simulated:false};s.preparation.push(prep);}
  prep.simulated=false;prep.version=version+1;prep.updatedAt=now;prep.deviceId=deviceId;
  if(input.status==='Acknowledged')prep.cancellationAcknowledged=true;else prep.status=input.status;
  s.revision++;s.events.push({id:input.id,type:'kitchen-status',time:now,revision:s.revision});
  s.audit.push({time:now,action:'Kitchen '+input.status,reason:ticket.number,staff:'Kitchen device '+deviceId});this.persist(s);
  this.policy.event(input.id,s,'kitchen-'+input.status,deviceId,{performedBy:{id:deviceId,name:String(device.name||'Kitchen display'),role:'Kitchen device'},source:'KDS',deviceId,affectedRecord:ticket.id,before:{status:current,version},after:{status:input.status,version:prep.version}});
  const result={ticketId:ticket.id,version:prep.version,status:input.status};this.db.prepare('INSERT INTO kitchen_receipts VALUES (?,?,?,?)').run(input.id,deviceId,request,JSON.stringify(result));return result;
 });}
 execute(command:Command,actor?:StaffSession,origin?:{source:string;deviceId:string}):State{return this.transaction(()=>{
  const request=canonical(command),prior=this.db.prepare('SELECT request,result FROM command_receipts WHERE id=?').get(command.id) as {request:string;result:string}|undefined;
  if(prior){if(prior.request!==request)throw Error('Command ID reused with different payload');return JSON.parse(prior.result);}
  if(this.db.prepare('SELECT id FROM waiter_results WHERE id=?').get(command.id))throw Error('Command ID already belongs to a waiter operation');
  const current=this.read();
  if(command.type==='pay'&&command.payload.verification==='mock'&&(this.db.prepare('SELECT version FROM schema_migrations WHERE version=3').get()||this.policy.managed()||this.db.prepare('SELECT binding FROM pos_activation WHERE id=1 AND binding IS NOT NULL').get()))throw Error('Mock payments are disabled for restaurant operations');
  if(actor&&!actor.permissions.includes('availability-scheduler')&&!(command.type==='print'&&command.payload.internal))actor=this.policy.check(command,current,actor);
  if(current.commands[command.id])throw Error('Legacy command ID already accepted; original request is unavailable. Refresh authoritative state.');
  // Acknowledging a printer job never changes the order, invoice, or shift.
  // Only these commands can ignore a fully accounted-for sequence of print revisions.
  const revisionGap=current.revision-command.revision;
  const intervening=revisionGap>0?current.events.slice(-revisionGap):[];
  const canIgnorePrintUpdates=command.revision<current.revision &&
   ['open','add','edit','move','kot','invoice','pay','billPrint'].includes(command.type) &&
   intervening.length===revisionGap &&
   intervening.every((event,index)=>event.type==='print'&&event.revision===command.revision+index+1);
  const effectiveCommand=canIgnorePrintUpdates?{...command,revision:current.revision}:command;
  let next=applyCommand(current,effectiveCommand,actor);
  if(this.policy.snapshot()&&command.type==='edit'&&!(command.payload.deferKot===true&&typeof command.payload.qty==='number'&&command.payload.note===undefined&&command.payload.modifier===undefined)&&this.policy.action(command,current)==='cancel-sent'){const order=next.orders.find(o=>o.id===command.payload.orderId)!;const saved=order.lines;order.lines=saved.filter(l=>l.id===command.payload.lineId);next=applyCommand(next,{id:randomUUID(),revision:next.revision,type:'kot',payload:{orderId:command.payload.orderId}},actor);const adjusted=next.orders.find(o=>o.id===order.id)!;adjusted.lines=saved.map(l=>adjusted.lines.find(x=>x.id===l.id)||l);}
  this.persist(next);
  const action=this.policy.action(command,current);
  const approval=command.payload.approvalId?this.policy.list('staff_approvals').find(a=>a.id===command.payload.approvalId):undefined;
  const payload=command.payload;
  const affectedRecord=String(payload.invoiceId||payload.orderId||payload.jobId||payload.menuId||payload.shiftId||payload.lineId||command.id);
  const system=actor?.permissions.includes('availability-scheduler')||command.type==='print'&&payload.internal;
  if(actor||system)this.policy.event(command.id,current,action||command.type,system?'System':actor!.actor,{
   command,performedBy:system?{id:'System',name:'System',role:'System'}:this.policy.auditIdentity(actor!),source:system?'System':'POS',deviceId:'counter:'+current.outletId,...origin,
   approver:approval?.approver,approvedBy:approval?.approverIdentity,affectedRecord,
   before:auditValues(current,command),after:auditValues(next,command),
  });
  if(command.type==='print'){
   const job=next.jobs.find(j=>j.id===command.payload.jobId)!,ticket=next.tickets.find(t=>t.id===job.ticketId)!;
   this.db.prepare('INSERT INTO printer_deliveries VALUES (?,?,?,?,?,?,?,?)').run(command.id,job.id,job.printingMode==='physical'?'windows-queue':'simulated',job.printer||(job.copy==='KITCHEN'?next.settings.kitchenPrinter:next.settings.counterPrinter),job.status,0,JSON.stringify({text:ticketText(ticket,job),error:job.error,printer:job.printer}),new Date().toISOString());
  }
  this.db.prepare('INSERT INTO command_receipts VALUES (?,?,?)').run(command.id,request,JSON.stringify(next));return next;
 });}
 executeWaiter(command:WaiterCommand,actor:StaffSession,deviceId:string):WaiterResult{return this.transaction(()=>{
  actor=this.policy.identity(actor);
  const prior=this.commandResult(command.id,deviceId,actor.actor);
  if(prior){const row=this.db.prepare('SELECT request FROM waiter_results WHERE id=?').get(command.id) as {request:string};if(canonical(JSON.parse(row.request))!==canonical(command))throw Error('Command ID reused with different payload');return prior;}
  if(this.db.prepare('SELECT id FROM waiter_cancellations WHERE id=?').get(command.id))throw new Error('Command cancelled before acceptance');
  const previous=this.read();const {state,result}=applyWaiter(previous,command,actor,deviceId);this.persist(state);
  this.policy.event(command.id,previous,command.type,actor.actor,{performedBy:this.policy.auditIdentity(actor),source:'Waiter',deviceId,affectedRecord:result.orderId||command.payload.orderId||command.id,before:auditValues(previous,{type:'open',id:result.orderId||command.id,revision:previous.revision,payload:{orderId:result.orderId||command.payload.orderId}}),after:auditValues(state,{type:'open',id:result.orderId||command.id,revision:state.revision,payload:{orderId:result.orderId||command.payload.orderId}})});
  this.db.prepare('INSERT INTO waiter_results VALUES (?,?,?,?,?)').run(command.id,deviceId,actor.actor,JSON.stringify(command),JSON.stringify(result));return result;
 });}
 commandResult(id:string,deviceId:string,actor:string):WaiterResult|undefined {
  const row=this.db.prepare('SELECT * FROM waiter_results WHERE id=?').get(id) as {device_id:string;actor:string;result:string}|undefined;
  if(row&&(row.device_id!==deviceId||row.actor!==actor))throw new Error('Command belongs to another device or staff member');
  return row?JSON.parse(row.result):undefined;
 }
 cancelWaiter(id:string,deviceId:string,actor:string){return this.transaction(()=>{
  const result=this.commandResult(id,deviceId,actor);if(result)return {status:'accepted' as const,result};
  const prior=this.db.prepare('SELECT * FROM waiter_cancellations WHERE id=?').get(id) as {device_id:string;actor:string}|undefined;
  if(prior&&(prior.device_id!==deviceId||prior.actor!==actor))throw new Error('Command access denied');
  this.db.prepare('INSERT OR IGNORE INTO waiter_cancellations VALUES (?,?,?)').run(id,deviceId,actor);return {status:'cancelled' as const};
 });}
 resumeDue(now=new Date()){
  const initial=this.read(),due=(initial.availability||[]).filter(a=>a.tenant_id===initial.tenantId&&a.outlet_id===initial.outletId&&!a.is_enabled&&a.available_at&&a.resume_command_id&&Date.parse(a.available_at)<=now.getTime());
  for(const id of new Set(due.map(a=>a.resume_command_id!))){const s=this.read(),rows=due.filter(a=>a.resume_command_id===id);
   this.execute({id,revision:s.revision,type:'availability',payload:{tenantId:s.tenantId,outletId:s.outletId,menuId:rows[0].menu_item_id,channel:'All',channels:rows.map(a=>a.channel),enabled:true,expected:Object.fromEntries(rows.map(a=>[a.channel,a.revision]))}},{actor:'Availability scheduler',permissions:['menu-availability','availability-scheduler']});
  }
 }
 updateExternal(row:Availability,status:Availability['external_status'],error?:string,reference?:string){return this.transaction(()=>{
  const s=this.read(),a=s.availability?.find(a=>a.tenant_id===row.tenant_id&&a.outlet_id===row.outlet_id&&a.menu_item_id===row.menu_item_id&&a.channel===row.channel);
  if(!a||a.revision!==row.revision)return false;
  if(a.external_status===status&&status==='Not connected')return true;
  a.external_status=status;a.external_error=error;a.external_reference=reference;
  if(status==='Failed'||status==='Synced')a.external_attempts++;
  a.external_next_attempt=new Date(status==='Pending sync'?Date.now():Date.now()+Math.min(300000,1000*2**Math.min(a.external_attempts,8))).toISOString();
  s.revision++;const id=randomUUID();s.events.push({id,type:'availabilityExternal',time:new Date().toISOString(),revision:s.revision,payload:{availability:[a]}});s.outbox.push({id,eventId:id,attempts:0,status:'queued'});this.persist(s);return true;
 });}
 lastSync(){return this.delivery.get('last_upload')||(this.db.prepare('SELECT synced_at FROM report_sync WHERE outlet_id=?').get(this.read().outletId) as {synced_at:string}|undefined)?.synced_at;}
 syncAcknowledged(ids:string[],cursor:string){this.transaction(()=>{const s=this.read();this.db.prepare('INSERT INTO report_sync VALUES (?,?) ON CONFLICT(outlet_id) DO UPDATE SET synced_at=excluded.synced_at').run(s.outletId,new Date().toISOString());s.outbox=s.outbox.filter(o=>!ids.includes(o.id));this.persist(s);this.db.prepare('INSERT INTO sync_cursor VALUES (?,?) ON CONFLICT(tenant_id) DO UPDATE SET cursor=excluded.cursor').run(s.tenantId,cursor);});}
 syncFailed(ids:string[],error:string){this.transaction(()=>{const s=this.read();for(const o of s.outbox.filter(o=>ids.includes(o.id))){o.attempts++;o.error=error;o.nextAttempt=new Date(Date.now()+Math.min(300000,1000*2**Math.min(o.attempts,8))).toISOString();}this.persist(s);});}
 cursor(){return (this.db.prepare('SELECT cursor FROM sync_cursor WHERE tenant_id=?').get(this.read().tenantId) as {cursor:string}|undefined)?.cursor??null;}
 importBusiness(value:unknown,dryRun=false){
  const envelope=importEnvelopeSchema.parse(value),incoming=validateImport(envelope.state),digest=createHash('sha256').update(canonical(incoming)).digest('hex');
  return this.transaction(()=>{
   const prior=this.db.prepare('SELECT digest,report FROM imports WHERE identity=?').get(envelope.identity) as {digest:string;report:string}|undefined;
   if(prior){if(prior.digest!==digest)throw Error('Import identity reused with different data');return {...JSON.parse(prior.report),alreadyImported:true};}
   const current=this.read();
   if(current.orders.length||current.invoices.length||current.events.length||current.menu.length||this.db.prepare('SELECT identity FROM imports LIMIT 1').get())throw Error('Import refused: hub contains business data. Use a new database and retain both originals; merging financial history is not automatic.');
   const report={identity:envelope.identity,tenantId:incoming.tenantId,outletId:incoming.outletId,menu:incoming.menu.length,orders:incoming.orders.length,invoices:incoming.invoices.length,payments:incoming.invoices.reduce((n,i)=>n+i.payments.length,0),dryRun};
   if(!dryRun){
    if(this.db.prepare('SELECT id FROM waiter_devices LIMIT 1').get())throw Error('Import before pairing devices, to avoid changing their outlet scope');
    this.persist(initializeAvailability(incoming));
    if(this.db.prepare("SELECT name FROM sqlite_master WHERE name='staff_credentials'").get())this.db.prepare('UPDATE staff_credentials SET tenant_id=?,outlet_id=?').run(incoming.tenantId,incoming.outletId);
    this.db.prepare('INSERT INTO imports VALUES (?,?,?,?)').run(envelope.identity,digest,new Date().toISOString(),JSON.stringify(report));
   }
   return report;
  });
 }
 close(){this.db.close();}
}


function auditValues(s:State,command:Command){
 const {payload:p}=command;
 const invoice=s.invoices.find(i=>i.id===p.invoiceId);
 if(invoice)return {total:invoice.total,status:invoice.status,collections:invoice.payments.map(x=>({id:x.id,amount:x.amount})),refunds:invoice.refunds.map(x=>({id:x.id,amount:x.amount}))};
 const order=s.orders.find(o=>o.id===(p.orderId??(command.type==='open'?command.id:undefined)));
 if(order)return {table:order.table,guests:order.guests,status:order.status,discount:order.discountPaise,lines:order.lines.map(l=>({id:l.id,name:l.name,price:l.price,quantity:l.qty,sent:l.sent}))};
 const item=s.menu.find(m=>m.id===(p.menuId??(p.create as {id?:string}|undefined)?.id));
 if(item)return {name:item.name,price:item.price,active:item.active,archived:item.archived};
 const job=s.jobs.find(j=>j.id===p.jobId);
 if(job)return {status:job.status,reprints:job.reprints};
 if(['cash','shiftOpen','shiftClose','review'].includes(command.type)){
  const shift=s.shifts.find(sh=>sh.id===p.shiftId)||s.shifts.at(-1);
  if(shift)return {id:shift.id,opening:shift.opening,expected:shift.expected,counted:shift.counted,variance:shift.variance,closed:shift.closed,review:shift.review,reviewedBy:shift.reviewedBy,reviewedAt:shift.reviewedAt};
 }
}

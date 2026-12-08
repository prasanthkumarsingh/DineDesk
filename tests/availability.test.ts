import {describe,it,expect} from 'vitest';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {applyCommand,availabilityRows,availabilitySummary,itemAvailable,unavailableDraftItems} from '../packages/domain/src/index';
import {seed} from '../packages/domain/src/seed';
import {SQLiteStore} from '../packages/db-sqlite/src/index';
import {createHub} from '../services/outlet-hub/src/server';
import {HubSync} from '../services/outlet-hub/src/sync';
import type {PlatformAvailabilityAdapter} from '../packages/domain/src/platform-availability';
import type {Command,State,SalesChannel} from '../packages/contracts/src/index';

const manager={actor:'Manager',permissions:['menu-availability']};
function command(s:State,enabled:boolean,channel:'All'|SalesChannel='All',menuId='starters-0'):Command{return {id:randomUUID(),revision:s.revision,type:'availability',payload:{tenantId:s.tenantId,outletId:s.outletId,menuId,channel,enabled,expected:Object.fromEntries(availabilityRows(s,menuId).filter(r=>channel==='All'||r.channel===channel).map(r=>[r.channel,r.revision]))}};}
const change=(s:State,enabled:boolean,channel:'All'|SalesChannel='All')=>applyCommand(s,command(s,enabled,channel),manager);
function exec(s:State,type:Command['type'],payload:Command['payload']){return applyCommand(s,{id:randomUUID(),revision:s.revision,type,payload});}

describe('channel availability',()=>{
 it('All OFF, Dine-in ON, All ON, Swiggy OFF produces independent values and summaries',()=>{
  let s=change(seed(),false);expect(availabilityRows(s,'starters-0').every(r=>!r.is_enabled)).toBe(true);expect(availabilitySummary(availabilityRows(s,'starters-0'))).toBe('Unavailable everywhere');
  s=change(s,true,'Dine-in');expect(availabilityRows(s,'starters-0').filter(r=>r.is_enabled).map(r=>r.channel)).toEqual(['Dine-in']);expect(availabilitySummary(availabilityRows(s,'starters-0'))).toBe('Mixed availability');
  s=change(s,true);expect(availabilitySummary(availabilityRows(s,'starters-0'))).toBe('Available everywhere');
  s=change(s,false,'Swiggy');expect(availabilityRows(s,'starters-0').filter(r=>!r.is_enabled).map(r=>r.channel)).toEqual(['Swiggy']);expect(availabilitySummary(availabilityRows(s,'starters-0'))).toBe('Mixed availability');
 });
 it('requires permission, boolean values, valid channel and exact tenant/outlet scope',()=>{
  const s=seed(),c=command(s,false);expect(()=>applyCommand(s,c)).toThrow('permission');expect(()=>applyCommand(s,c,{actor:'Meera',permissions:[]})).toThrow('permission');
  for(const payload of [{...c.payload,enabled:'false'},{...c.payload,channel:'All sales'},{...c.payload,tenantId:randomUUID()},{...c.payload,outletId:randomUUID()}])expect(()=>applyCommand(s,{...c,payload},manager)).toThrow();
 });
 it('keeps other tenant/outlet values isolated',()=>{
  const a=change(seed(),false),b={...structuredClone(a),tenantId:randomUUID(),outletId:randomUUID()};expect(itemAvailable(b,'starters-0','Swiggy')).toBe(true);
  const changed=change(b,true);expect(changed.availability!.filter(r=>r.outlet_id===a.outletId)).toEqual(a.availability);expect(itemAvailable(a,'starters-0','Dine-in')).toBe(false);
 });
 it('All update shares a revision, has one audit event and does not generate print work',()=>{
  const before=seed(),c=command(before,false),s=applyCommand(before,c,manager);expect(new Set(availabilityRows(s,'starters-0').map(r=>r.revision)).size).toBe(1);
  expect(s.tickets).toEqual(before.tickets);expect(s.jobs).toEqual(before.jobs);expect(s.orders).toEqual(before.orders);expect(s.invoices).toEqual(before.invoices);
  expect(s.availabilityAudit).toEqual([expect.objectContaining({actor:'Manager',outlet_id:s.outletId,menu_item_id:'starters-0',command_id:c.id,changes:expect.any(Array),timestamp:expect.any(String)})]);expect(s.availabilityAudit![0].changes).toHaveLength(5);
  expect(applyCommand(s,c,manager)).toBe(s);
 });
 it('rejects concurrent writes globally and against row revisions even after an explicit refresh',()=>{
  const initial=seed(),a=command(initial,false),b=command(initial,true),s=applyCommand(initial,a,manager);
  expect(()=>applyCommand(s,b,manager)).toThrow('Revision conflict');expect(()=>applyCommand(s,{...b,revision:s.revision},manager)).toThrow('Revision conflict');expect(s.availabilityAudit).toHaveLength(1);
 });
 it('validates adding and increasing items by the order channel',()=>{
  let s=exec(seed(),'shiftOpen',{opening:0});s=change(s,false,'Takeaway');
  s=exec(s,'open',{table:'Takeaway',channel:'Takeaway',guests:1});const takeaway=s.orders.at(-1)!;
  expect(()=>exec(s,'add',{orderId:takeaway.id,menuId:'starters-0'})).toThrow('currently unavailable');
  s=exec(s,'add',{orderId:s.orders[0].id,menuId:'starters-0'});s=change(s,false,'Dine-in');const o=s.orders[0],line=o.lines.at(-1)!;
  expect(()=>exec(s,'edit',{orderId:o.id,lineId:line.id,qty:line.qty+1})).toThrow('currently unavailable');
 });
 it('revalidates persisted offline carts on submission and permits correction',()=>{
  let s=seed();const id=s.orders[0].id;s=change(s,false);const restored=JSON.parse(JSON.stringify(s)) as State;
  expect(unavailableDraftItems(restored,restored.orders[0]).map(l=>l.name)).toEqual(['Paneer tikka']);
  expect(()=>exec(restored,'kot',{orderId:id})).toThrow('Currently unavailable: Paneer tikka');expect(restored.jobs).toHaveLength(0);
  s=exec(restored,'edit',{orderId:id,lineId:restored.orders[0].lines[0].id,qty:0});expect(()=>exec(s,'kot',{orderId:id})).not.toThrow();
 });
 it('retains accepted KOTs and permits billing accepted items after disable',()=>{
  let s=seed();const id=s.orders[0].id;s=exec(s,'kot',{orderId:id});const before=structuredClone(s);s=change(s,false);
  expect(s.orders).toEqual(before.orders);expect(s.tickets).toEqual(before.tickets);expect(s.jobs).toEqual(before.jobs);expect(s.invoices).toEqual(before.invoices);
  expect(unavailableDraftItems(s,s.orders[0])).toHaveLength(0);s=exec(s,'invoice',{orderId:id});expect(s.invoices.at(-1)!.orderId).toBe(id);
 });
 it('rejects new preparation of a disabled accepted item while preserving its original KOT',()=>{
  let s=seed(),id=s.orders[0].id;s=exec(s,'kot',{orderId:id});const tickets=structuredClone(s.tickets);s=change(s,false);s=exec(s,'edit',{orderId:id,lineId:s.orders[0].lines[0].id,note:'Extra hot'});
  expect(()=>exec(s,'kot',{orderId:id})).toThrow('Currently unavailable');expect(s.tickets).toEqual(tickets);
 });
 it('supports Home Delivery, Swiggy and Zomato service orders with channel validation',()=>{
  let s=exec(seed(),'shiftOpen',{opening:0});for(const channel of ['Home Delivery','Swiggy','Zomato'] as const){s=exec(s,'open',{table:channel,channel,guests:1});expect(s.orders.at(-1)!.mode).toBe(channel);s=change(s,false,channel);expect(()=>exec(s,'add',{orderId:s.orders.at(-1)!.id,menuId:'starters-0'})).toThrow('unavailable');}
 });
});

describe('availability persistence and hub',()=>{
 it('rolls back every channel, snapshot, audit and outbox when a bulk write fails midway',()=>{
  const db=new SQLiteStore(':memory:');try{const initial=db.read();db.db.exec("CREATE TRIGGER fail_bulk BEFORE UPDATE ON item_channel_availability WHEN NEW.channel='Swiggy' AND NEW.is_enabled=0 BEGIN SELECT RAISE(ABORT,'storage failure'); END;");
   expect(()=>db.execute(command(initial,false),manager)).toThrow('storage failure');expect(db.read()).toEqual(initial);
   expect(db.db.prepare('SELECT * FROM item_channel_availability WHERE is_enabled=0').all()).toHaveLength(0);expect(db.db.prepare('SELECT * FROM availability_audit').all()).toHaveLength(0);
  }finally{db.close();}
 });
 it('migrates existing snapshots, persists five rows and audit atomically across restart, and deduplicates',()=>{
  const dir=mkdtempSync(join(tmpdir(),'availability-')),path=join(dir,'test.db');let db=new SQLiteStore(path);try{
   const initial=db.read(),c=command(initial,false),s=db.execute(c,manager);db.close();db=new SQLiteStore(path);expect(db.read()).toEqual(s);expect(db.execute(c,manager)).toEqual(s);
   expect(db.db.prepare('SELECT * FROM item_channel_availability WHERE menu_item_id=? AND outlet_id=?').all('starters-0',s.outletId)).toHaveLength(5);
   const stale=command(initial,true);expect(()=>db.execute(stale,manager)).toThrow('Revision conflict');expect(db.read()).toEqual(s);
   expect(db.db.prepare('SELECT * FROM availability_audit').all()).toHaveLength(1);
  }finally{db.close();rmSync(dir,{recursive:true,force:true});}
 });
 it('hub accepts authorized staff only; payload actor/permission claims have no authority',{timeout:15000},async()=>{
  const {app,store}=createHub(':memory:','secret');const headers={authorization:'Bearer secret'};
  try{const c=command(store.read(),false);expect((await app.inject({method:'POST',url:'/v1/commands',headers,payload:{...c,payload:{...c.payload,actor:'Manager',permissions:['menu-availability']}}})).statusCode).toBe(400);
   const login=await app.inject({method:'POST',url:'/v1/staff/login',headers,payload:{staff:'Meera',pin:'1234'}});const cashier=login.json();expect((await app.inject({method:'POST',url:'/v1/commands',headers:{...headers,'x-staff-session':cashier.session},payload:c})).statusCode).toBe(403);
   const managerLogin=await app.inject({method:'POST',url:'/v1/staff/login',headers,payload:{staff:'Manager',pin:'2468'}});const auth={...headers,'x-staff-session':managerLogin.json().session};
   expect((await app.inject({method:'POST',url:'/v1/commands',headers:auth,payload:c})).statusCode).toBe(200);expect((await app.inject({method:'POST',url:'/v1/commands',headers:auth,payload:c})).statusCode).toBe(200);expect(store.read().availabilityAudit).toHaveLength(1);
  }finally{await app.close();}
 });
});

describe('provider and durable cloud synchronization',()=>{
 it('unconnected providers never report success, and availability remains functional',async()=>{
  const db=new SQLiteStore(':memory:');try{db.execute(command(db.read(),false),manager);await new HubSync(db).tick();expect(availabilityRows(db.read(),'starters-0').filter(r=>['Swiggy','Zomato'].includes(r.channel)).map(r=>r.external_status)).toEqual(['Not connected','Not connected']);expect(itemAvailable(db.read(),'starters-0','Swiggy')).toBe(false);}finally{db.close();}
 });
 it('failed and unacknowledged provider requests remain failed; acknowledged retry becomes Synced',async()=>{
  const db=new SQLiteStore(':memory:');let ack=false;const adapter:PlatformAvailabilityAdapter={channel:'Swiggy',versionFenced:true,async setAvailability(){return {acknowledged:ack,reference:ack?'provider-123':undefined};}};
  try{db.execute(command(db.read(),false,'Swiggy'),manager);const worker=new HubSync(db,undefined,[adapter]);await worker.tick();await worker.tick();
   let s=db.read(),row=availabilityRows(s,'starters-0').find(r=>r.channel==='Swiggy')!;expect(row.external_status).toBe('Failed');expect(row.external_error).toContain('acknowledgment');
   const retry=command(s,false,'Swiggy');retry.type='availabilityRetry';db.execute(retry,manager);ack=true;await worker.tick();s=db.read();row=availabilityRows(s,'starters-0').find(r=>r.channel==='Swiggy')!;expect(row.external_status).toBe('Synced');expect(row.external_reference).toBe('provider-123');
  }finally{db.close();}
 });
 it('late provider acknowledgments cannot replace newer choices or claim they were synced',async()=>{
  const db=new SQLiteStore(':memory:');try{db.execute(command(db.read(),false,'Zomato'),manager);const old=availabilityRows(db.read(),'starters-0').find(r=>r.channel==='Zomato')!;db.execute(command(db.read(),true,'Zomato'),manager);
   expect(db.updateExternal(old,'Synced',undefined,'old-reference')).toBe(false);const row=availabilityRows(db.read(),'starters-0').find(r=>r.channel==='Zomato')!;expect(row.is_enabled).toBe(true);expect(row.external_reference).toBeUndefined();
  }finally{db.close();}
 });
 it('cloud outbox stays durable on failure and deletes only acknowledged IDs with its cursor',async()=>{
  const db=new SQLiteStore(':memory:');let fail=true;try{const c=command(db.read(),false);db.execute(c,manager);const worker=new HubSync(db,{async push(state){if(fail)throw new Error('Offline');return {acknowledgedIds:state.outbox.map(o=>o.id),cursor:'cloud-cursor'};}});
   await worker.tick();expect(db.read().outbox[0]).toMatchObject({id:c.id,attempts:1,error:expect.stringContaining('Offline')});expect(db.cursor()).toBeNull();
   fail=false;db.db.prepare('UPDATE outlet_state SET body=? WHERE id=1').run(JSON.stringify({...db.read(),outbox:db.read().outbox.map(o=>({...o,nextAttempt:undefined}))}));await worker.tick();expect(db.read().outbox).toHaveLength(0);expect(db.cursor()).toBe('cloud-cursor');
  }finally{db.close();}
 });
 it('cloud-originated commands wait for hub acceptance and stale requests are rejected',async()=>{
  const db=new SQLiteStore(':memory:');try{const request=command(db.read(),false),results:(string|undefined)[]=[];const worker=new HubSync(db,{async push(){return {acknowledgedIds:[],cursor:''};},async requests(){return [{command:request,actor:'cloud-manager'}];},async resolveRequest(_id,error){results.push(error);}});
   expect(itemAvailable(db.read(),'starters-0','Dine-in')).toBe(true);await worker.tick();expect(itemAvailable(db.read(),'starters-0','Dine-in')).toBe(false);expect(db.read().availabilityAudit![0].actor).toBe('cloud-manager');await worker.tick();expect(db.read().availabilityAudit).toHaveLength(1);expect(results).toEqual([undefined,undefined]);
   const stale=command(seed(),true);const rejected=new HubSync(db,{async push(){return {acknowledgedIds:[],cursor:''};},async requests(){return [{command:stale,actor:'cloud-manager'}];},async resolveRequest(_id,error){results.push(error);}});await rejected.tick();expect(results.at(-1)).toContain('Revision conflict');expect(itemAvailable(db.read(),'starters-0','Dine-in')).toBe(false);
  }finally{db.close();}
 });
});

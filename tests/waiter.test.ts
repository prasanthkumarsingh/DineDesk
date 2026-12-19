import {occupiedTables} from '../packages/contracts/src/table-occupancy';
import {describe,it,expect} from 'vitest';
import {randomUUID} from 'node:crypto';
import {SQLiteStore} from '../packages/db-sqlite/src/index';
import {createHub} from '../services/outlet-hub/src/server';
import type {WaiterCommand,DraftItem} from '../packages/contracts/src/waiter';
import {waiterSnapshot} from '../packages/domain/src/waiter';
import {previewInvoices} from '../packages/domain/src/index';
import {guestTotals} from '../apps/waiter-app/src/totals';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const actor={actor:'Meera',permissions:['waiter','serve','kot-send','draft-edit','kds-simulate']};
const line=(menuId='starters-0',guest='shared'):DraftItem=>({id:randomUUID(),menuId,guest,qty:1,variant:'Regular',note:''});
function command(db:SQLiteStore,type:WaiterCommand['type'],payload:WaiterCommand['payload']):WaiterCommand{const s=db.read();return {id:randomUUID(),revision:s.revision,tenantId:s.tenantId,outletId:s.outletId,type,payload};}
describe('waiter commands reuse transactional POS ordering',()=>{
 it('durably cancels uncertain intents and refuses delayed submissions without undoing acceptance',()=>{const folder=mkdtempSync(join(tmpdir(),'waiter-cancel-')),path=join(folder,'hub.db');let db=new SQLiteStore(path);try{const cancelled=command(db,'waiterSubmit',{orderId:db.read().orders[0].id,items:[line()]});expect(db.cancelWaiter(cancelled.id,'d',actor.actor).status).toBe('cancelled');db.close();db=new SQLiteStore(path);expect(()=>db.executeWaiter(cancelled,actor,'d')).toThrow(/cancelled/);expect(db.read().tickets).toHaveLength(0);const accepted=command(db,'waiterSubmit',{orderId:db.read().orders[0].id,items:[line()]});const result=db.executeWaiter(accepted,actor,'d');expect(db.cancelWaiter(accepted.id,'d',actor.actor)).toEqual({status:'accepted',result});expect(()=>db.cancelWaiter(accepted.id,'foreign-device',actor.actor)).toThrow();}finally{db.close();rmSync(folder,{recursive:true,force:true});}});
 it('persists durable waiter results across hub storage restart',()=>{const folder=mkdtempSync(join(tmpdir(),'waiter-hub-')),path=join(folder,'hub.db');let db=new SQLiteStore(path);try{const c=command(db,'waiterSubmit',{orderId:db.read().orders[0].id,items:[line()]});const result=db.executeWaiter(c,actor,'d');db.close();db=new SQLiteStore(path);expect(db.commandResult(c.id,'d',actor.actor)).toEqual(result);expect(db.executeWaiter(c,actor,'d')).toEqual(result);expect(db.read().tickets).toHaveLength(1);expect(db.read().jobs).toHaveLength(2);}finally{db.close();rmSync(folder,{recursive:true,force:true});}});
 it('two devices cannot create separate sessions for an available table',()=>{const db=new SQLiteStore(':memory:');try{db.execute({id:randomUUID(),revision:db.read().revision,type:'shiftOpen',payload:{opening:0}});const first=command(db,'waiterJoin',{table:'T01',guests:2}),second=command(db,'waiterJoin',{table:'T01',guests:2});const result=db.executeWaiter(first,actor,'a');expect(()=>db.executeWaiter(second,actor,'b')).toThrow(/Revision conflict/);expect(db.executeWaiter(command(db,'waiterJoin',{table:'T01'}),actor,'b').orderId).toBe(result.orderId);expect(db.read().orders.filter(o=>o.table==='T01'&&o.status==='open')).toHaveLength(1);}finally{db.close();}});
 it('lost acknowledgment, double send, guest ownership, incremental stations and paired print jobs',()=>{const db=new SQLiteStore(':memory:');try{
  const id=db.read().orders[0].id;const c=command(db,'waiterSubmit',{orderId:id,items:[line('starters-1','Guest 1'),line('mains-0','Guest 2'),line()]});
  const accepted=db.executeWaiter(c,actor,'device');expect(db.executeWaiter(c,actor,'device')).toEqual(accepted);expect(db.commandResult(c.id,'device',actor.actor)).toEqual(accepted);
  const s=db.read(),o=s.orders.find(o=>o.id===id)!;expect(o.lines[0].sent).toBe(0);expect(o.lines.slice(1).map(l=>l.guest)).toEqual(['Guest 1','Guest 2','shared']);
  expect(s.tickets).toHaveLength(1);expect(s.jobs.map(j=>j.copy)).toEqual(['KITCHEN','COUNTER']);expect(s.tickets[0].changes).toHaveLength(3);
  const second=db.executeWaiter(command(db,'waiterSubmit',{orderId:id,items:[line('drinks-0','Guest 2')]}),actor,'device');expect(second.ticketIds).toHaveLength(1);
  const ticket=db.read().tickets.at(-1)!;expect(ticket.station).toBe('Beverage');expect(ticket.changes).toEqual([expect.objectContaining({name:'Fresh lime soda',qty:1,action:'ADD'})]);expect(db.read().jobs).toHaveLength(4);
  const jobs=db.read().jobs;db.execute({id:randomUUID(),revision:db.read().revision,type:'print',payload:{jobId:jobs[0].id,result:'failed'}});expect(db.commandResult(c.id,'device',actor.actor)).toEqual(accepted);
  expect(()=>db.commandResult(c.id,'other-device',actor.actor)).toThrow();
 }finally{db.close();}});
 it('rolls back all additions if any menu item is unavailable',()=>{const db=new SQLiteStore(':memory:');try{
  const initial=db.read();const row=initial.availability!.find(a=>a.menu_item_id==='drinks-0'&&a.channel==='Dine-in')!;
  db.execute({id:randomUUID(),revision:initial.revision,type:'availability',payload:{tenantId:initial.tenantId,outletId:initial.outletId,menuId:'drinks-0',channel:'Dine-in',enabled:false,expected:{'Dine-in':row.revision}}},{actor:'Manager',permissions:['menu-availability']});
  const before=db.read();expect(()=>db.executeWaiter(command(db,'waiterSubmit',{orderId:before.orders[0].id,items:[line(),line('drinks-0')]}),actor,'d')).toThrow(/unavailable/);expect(db.read()).toEqual(before);
 }finally{db.close();}});
 it('does not prepare or block on another POS draft that is now unavailable',()=>{const db=new SQLiteStore(':memory:');try{const s=db.read(),o=s.orders[0],row=s.availability!.find(a=>a.menu_item_id===o.lines[0].menuId&&a.channel==='Dine-in')!;db.execute({id:randomUUID(),revision:s.revision,type:'availability',payload:{tenantId:s.tenantId,outletId:s.outletId,menuId:row.menu_item_id,channel:'Dine-in',enabled:false,expected:{'Dine-in':row.revision}}},{actor:'Manager',permissions:['menu-availability']});db.executeWaiter(command(db,'waiterSubmit',{orderId:o.id,items:[line('drinks-0')]}),actor,'d');expect(db.read().orders.find(x=>x.id===o.id)!.lines[0]).toEqual(o.lines[0]);expect(db.read().tickets[0].changes).toEqual([expect.objectContaining({name:'Fresh lime soda'})]);}finally{db.close();}});
 it('joins occupied sessions safely and rejects simultaneous edits, closed sessions and scope attacks',()=>{const db=new SQLiteStore(':memory:');try{
  const open=command(db,'waiterJoin',{table:'T05',guests:2}),stale=command(db,'waiterJoin',{table:'T05',guests:2});const result=db.executeWaiter(open,actor,'a');expect(result.orderId).toBe('sample-1');expect(()=>db.executeWaiter(stale,actor,'b')).toThrow(/Revision conflict/);
  const join=db.executeWaiter(command(db,'waiterJoin',{table:'T05'}),actor,'b');expect(join.orderId).toBe(result.orderId);expect(db.read().orders.filter(o=>o.table==='T05')).toHaveLength(1);
  expect(()=>db.executeWaiter({...command(db,'waiterSubmit',{orderId:'closed-session',items:[line()]}),outletId:'other'},actor,'a')).toThrow(/scope/);
  expect(()=>db.executeWaiter(command(db,'waiterSubmit',{orderId:'closed-session',items:[line()]}),actor,'a')).toThrow(/Original table session/);
  expect(()=>db.executeWaiter(command(db,'waiterSubmit',{orderId:result.orderId,items:[line()]}),{actor:'Intruder',permissions:[]},'a')).toThrow(/permission/);
 }finally{db.close();}});
 it('preserves POS tax rounding, shared allocations, bill requests, readiness and occupied status',()=>{const db=new SQLiteStore(':memory:');try{
  const id=db.read().orders[0].id;db.executeWaiter(command(db,'waiterSubmit',{orderId:id,items:[line('mains-0','Guest 1'),line('starters-1','Guest 2'),line()]}),actor,'d');
  // Prepare the existing POS draft through the POS before requesting a bill.
  db.execute({id:randomUUID(),revision:db.read().revision,type:'kot',payload:{orderId:id}});
  const s=db.read(),o=s.orders.find(o=>o.id===id)!;expect(guestTotals(o,s.settings.taxBps,s.settings.discountBps).map(g=>g.total)).toEqual(previewInvoices(s,o,'guest').map(i=>i.total));
  db.executeWaiter(command(db,'waiterBill',{orderId:id}),actor,'d');expect(db.read().billRequests?.[0].status).toBe('pending');
  expect(()=>db.execute({id:randomUUID(),revision:db.read().revision,type:'billAck',payload:{requestId:db.read().billRequests![0].id}},actor)).toThrow(/permission/);
  db.execute({id:randomUUID(),revision:db.read().revision,type:'billAck',payload:{requestId:db.read().billRequests![0].id}},{actor:'Manager',permissions:['bill-ack']});
  const ticketId=s.tickets[0].id;expect(()=>db.executeWaiter(command(db,'waiterServed',{orderId:id,ticketId}),actor,'d')).toThrow(/ready/);
  db.executeWaiter(command(db,'waiterSimulate',{orderId:id,ticketId,status:'Ready'}),actor,'d');db.executeWaiter(command(db,'waiterServed',{orderId:id,ticketId}),actor,'d');
  expect(db.read().orders.find(o=>o.id===id)?.status).toBe('open');expect(waiterSnapshot(db.read()).preparation?.[0].status).toBe('Served');
 }finally{db.close();}});
 it('HTTP enrollment, device/staff scoping, role denial, result lookup and websocket cursor recovery',{timeout:15000},async()=>{
  const hub=createHub(':memory:','admin');try{
   const enroll=await hub.app.inject({method:'POST',url:'/v1/device-enrollments',headers:{authorization:'Bearer admin'},payload:{}});expect(enroll.statusCode).toBe(200);
   const redeemed=await hub.app.inject({method:'POST',url:'/v1/enrollment/redeem',payload:{token:enroll.json().token}});expect(redeemed.statusCode).toBe(200);
   expect((await hub.app.inject({method:'POST',url:'/v1/enrollment/redeem',payload:{token:enroll.json().token}})).statusCode).toBe(401);
   const headers:Record<string,string>={authorization:'Bearer '+redeemed.json().token};
   expect((await hub.app.inject({method:'GET',url:'/v1/state',headers})).statusCode).toBe(401);
   expect((await hub.app.inject({method:'GET',url:'/v1/waiter/state',headers})).statusCode).toBe(401);
   const login=await hub.app.inject({method:'POST',url:'/v1/waiter/login',headers,payload:{staff:'Meera',pin:'1234'}});headers['x-staff-session']=login.json().session;
   const snapshot=await hub.app.inject({method:'GET',url:'/v1/waiter/state',headers});expect(snapshot.json().tenantId).toBe(hub.store.read().tenantId);expect(snapshot.json().invoices).toBeUndefined();
   const c=command(hub.store,'waiterSubmit',{orderId:hub.store.read().orders[0].id,items:[line()]});const sent=await hub.app.inject({method:'POST',url:'/v1/waiter/commands',headers,payload:c});expect(sent.statusCode).toBe(200);
   expect((await hub.app.inject({method:'POST',url:'/v1/waiter/commands',headers,payload:c})).json()).toEqual(sent.json());
   expect((await hub.app.inject({method:'GET',url:'/v1/waiter/commands/'+c.id,headers})).json()).toEqual(sent.json());
   expect((await hub.app.inject({method:'POST',url:'/v1/waiter/commands',headers,payload:{...command(hub.store,'waiterJoin',{table:'T05'}),tenantId:'another-tenant'}})).statusCode).toBe(400);
   expect((await hub.app.inject({method:'POST',url:'/v1/waiter/commands',headers,payload:{...c,id:randomUUID(),type:'invoice'}})).statusCode).toBe(400);
   const forbidden=command(hub.store,'waiterSimulate',{orderId:c.payload.orderId,ticketId:sent.json().ticketIds[0],status:'Ready'});expect((await hub.app.inject({method:'POST',url:'/v1/waiter/commands',headers,payload:forbidden})).statusCode).toBe(403);
   const ticket=await hub.app.inject({method:'POST',url:'/v1/waiter/update-ticket',headers,payload:{}});
   let resolveMessage!:(value:string)=>void;const messagePromise=new Promise<string>(r=>{resolveMessage=r;});const socket=await hub.app.injectWS('/v1/waiter/updates?ticket='+ticket.json().ticket,{}, {onInit:ws=>ws.once('message',d=>resolveMessage(d.toString()))});const message=await messagePromise;expect(JSON.parse(message).cursor).toBe(hub.store.read().revision);socket.close();
   await hub.app.inject({method:'POST',url:'/v1/waiter/logout',headers,payload:{}});expect((await hub.app.inject({method:'GET',url:'/v1/waiter/state',headers})).statusCode).toBe(401);
  }finally{await hub.app.close();}
 });
});


it('shows an empty waiter visit as available on both devices until food is submitted',()=>{
 const db=new SQLiteStore(':memory:');
 try{
  db.execute({id:randomUUID(),revision:db.read().revision,type:'shiftOpen',payload:{opening:0}});
  const {orderId}=db.executeWaiter(command(db,'waiterJoin',{table:'T01',guests:2}),actor,'a');
  for(const view of [db.read(),waiterSnapshot(db.read())])expect(occupiedTables(view).has('T01')).toBe(false);
  db.executeWaiter(command(db,'waiterSubmit',{orderId,items:[line()]}),actor,'a');
  for(const view of [db.read(),waiterSnapshot(db.read())])expect(occupiedTables(view).get('T01')?.id).toBe(orderId);
 }finally{db.close();}
});

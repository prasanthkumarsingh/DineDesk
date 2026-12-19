import {occupiedTables} from '../../contracts/src/table-occupancy';
import type {State,StaffSession,Command} from '../../contracts/src/index';
import {waiterCommandSchema,type WaiterCommand,type WaiterData,type WaiterResult,type WaiterSnapshot} from '../../contracts/src/waiter';
import {applyCommand,assert} from './index';

export function waiterSnapshot(s:State):WaiterSnapshot {
 const {revision,tenantId,outletId,menu,tables,orders,tickets,jobs,availability,settings}=s;
 const extra=s as State & WaiterData;
 return {revision,tenantId,outletId,menu,tables:tables.filter(table=>!table.archived),orders:orders.filter(o=>o.mode==='Dine-in'&&o.status==='open'),tickets,jobs,availability,settings,cursor:revision,demoAuth:false,kdsConnected:false,billRequests:extra.billRequests||[],preparation:extra.preparation||[]};
}
export function applyWaiter(original:State,input:WaiterCommand,actor:StaffSession,deviceId:string,createId:()=>string=()=>crypto.randomUUID()):{state:State;result:WaiterResult}{
 const c=waiterCommandSchema.parse(input),p=c.payload;
 assert(c.tenantId===original.tenantId&&c.outletId===original.outletId,'Outlet scope mismatch');
 assert(actor.permissions.includes('waiter'),'Waiter permission required');
 assert(!original.commands[c.id],'Command ID already used by another operation');
 assert(c.revision===original.revision,'Revision conflict: refresh and review the original table session');
 let s=structuredClone(original) as State & WaiterData;
 const before=new Set(s.tickets.map(t=>t.id));let orderId=p.orderId;
 const run=(type:Command['type'],payload:Command['payload'],id:string=createId())=>{s=applyCommand(s,{id,revision:s.revision,type,payload},actor);};
 if(c.type==='waiterSubmit')assert(actor.permissions.includes('kot-send'),'KOT send permission required');
 if(c.type==='waiterJoin'){
  assert(s.tables.some(t=>t.id===p.table&&!t.archived),'Unknown table');
  const existing=s.orders.find(o=>o.table===p.table&&o.status==='open');
  if(existing){
   orderId=existing.id;
   if(!occupiedTables(s).has(existing.table)){
    assert(!s.tables.find(t=>t.id===existing.table)?.disabled,'Table disabled');
    if(p.guests)existing.guests=p.guests;
    existing.waiterId=actor.actor;
    existing.waiter=actor.name||actor.actor;
   }
  }
  else {const sessionId=createId();run('open',{table:p.table,channel:'Dine-in',guests:p.guests||2,waiter:actor.actor},sessionId);orderId=sessionId;}
 }else{
  const o=s.orders.find(o=>o.id===p.orderId&&o.status==='open'&&o.mode==='Dine-in');
  assert(o,'Original table session is closed or missing. Review; never retarget this command.');
  assert(!s.invoices.some(i=>i.orderId===o.id),'Session is already invoiced');
  if(c.type==='waiterGuests'){assert(p.guests&&p.guests>=o.guests,'Only adding guests is supported');o.guests=p.guests;}
  if(c.type==='waiterSubmit'){
   assert(p.items?.length,'Add new items before sending');
   assert(new Set(p.items.map(i=>i.id)).size===p.items.length,'Duplicate draft line IDs');
   for(const item of p.items){assert(!s.orders.some(o=>o.lines.some(l=>l.id===item.id))&&!s.commands[item.id],'Draft item already exists');const m=s.menu.find(m=>m.id===item.menuId);assert(m&&m.variants.some(v=>v.name===item.variant),'Unknown variant');assert(!item.modifier||m.modifiers.some(m=>m.name===item.modifier),'Unknown modifier');run('add',{...item,orderId:o.id},item.id);}
   // Calculate preparation for mobile additions only; restore all POS lines before persistence.
   const current=s.orders.find(x=>x.id===o.id)!;
   const previous=current.lines.filter(l=>!p.items!.some(i=>i.id===l.id));
   current.lines=current.lines.filter(l=>p.items!.some(i=>i.id===l.id));
   run('kot',{orderId:o.id});
   const prepared=s.orders.find(x=>x.id===o.id)!;prepared.lines=[...previous,...prepared.lines];
  }
  if(c.type==='waiterBill'){
   assert(o.lines.every(l=>l.qty===l.sent&&!l.held&&l.note===l.sentNote&&l.modifier===l.sentModifier),'Send pending preparation before requesting bills');
   s.billRequests??=[];assert(!s.billRequests.some(b=>b.orderId===o.id&&b.status==='pending'),'Bill request already pending');
   s.billRequests.push({id:c.id,orderId:o.id,mode:'guest',status:'pending',actor:actor.actor,time:new Date().toISOString()});
  }
  if(c.type==='waiterBillAck'){assert(actor.permissions.includes('bill-ack'),'Cashier permission required');const b=s.billRequests?.find(b=>b.orderId===o.id&&b.status==='pending');assert(b,'Pending request not found');b.status='acknowledged';}
  if(c.type==='waiterServed'||c.type==='waiterSimulate'){
   assert(s.tickets.some(t=>t.id===p.ticketId&&t.orderId===o.id),'Ticket not in this session');s.preparation??=[];
   let prep=s.preparation.find(x=>x.ticketId===p.ticketId);
   if(c.type==='waiterSimulate'){assert(actor.permissions.includes('kds-simulate'),'KDS simulator permission required');assert(!prep||prep.simulated,'Real kitchen status cannot be simulated');assert(p.status&&p.status!=='Served','Invalid simulated state');if(!prep){prep={ticketId:p.ticketId!,status:'Accepted',simulated:true};s.preparation.push(prep);}prep.status=p.status;prep.simulated=true;}
   else {assert(actor.permissions.includes('serve'),'Serve permission required');assert(prep?.status==='Ready','Only ready preparation can be served');prep.status='Served';}
  }
 }
 s.revision++;const acceptedAt=new Date().toISOString();s.commands[c.id]={revision:s.revision};
 s.events.push({id:c.id,type:c.type,time:acceptedAt,revision:s.revision});s.outbox.push({id:c.id,eventId:c.id,attempts:0,status:'queued'});
 s.audit.push({time:acceptedAt,action:c.type,staff:actor.actor,reason:JSON.stringify({commandId:c.id,deviceId,tenantId:s.tenantId,outletId:s.outletId,orderId,table:s.orders.find(o=>o.id===orderId)?.table})});
 return {state:s,result:{id:c.id,revision:s.revision,orderId,ticketIds:s.tickets.filter(t=>!before.has(t.id)).map(t=>t.id),acceptedAt}};
}

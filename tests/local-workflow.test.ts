import {it,expect} from 'vitest';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createHub} from '../services/outlet-hub/src/server';
import {SQLiteStore} from '../packages/db-sqlite/src/index';
import {seed} from '../packages/domain/src/seed';
import {ticketHTML} from '../packages/printer-adapters/src/index';
import type {WaiterCommand} from '../packages/contracts/src/waiter';

it('empty hub: POS menu → paired waiter → two guests → incremental KOT → POS → independent simulated printing → restart',{timeout:30000},async()=>{
 const dir=mkdtempSync(join(tmpdir(),'local-flow-')),path=join(dir,'hub.db');let hub=createHub(path,'admin',{empty:true,demoStaff:true});
 try{
  const admin={authorization:'Bearer admin'};
  expect((await hub.app.inject('/health')).json().ok).toBe(true);
  expect(hub.store.read().invoices).toEqual([]);expect(hub.store.read().menu).toEqual([]);expect(hub.store.read().tables).toEqual([]);
  hub.store.applyFloor(1,[{id:'T01',name:'Table 01',section:'AC Hall'}]);
  const login=await hub.app.inject({method:'POST',url:'/v1/staff/login',headers:admin,payload:{staff:'Manager',pin:'2468'}});
  const pos={...admin,'x-staff-session':login.json().session};
  const command=async(type:string,payload:unknown)=>{
   const id=randomUUID();
   const submit=()=>hub.app.inject({method:'POST',url:'/v1/commands',headers:pos,payload:{id,revision:hub.store.read().revision,type,payload}});
   let response=await submit();
   if(response.statusCode===409)response=await submit();
   expect(response.statusCode,response.body).toBe(200);
   return response.json();
  };
  await command('shiftOpen',{opening:0});
  const food={...seed().menu[0],id:'food',name:'POS saved lunch',price:12345};
  const drink={...seed().menu.find(m=>m.category==='Drinks')!,id:'drink'};
  await command('menu',{create:food});await command('menu',{create:drink});
  const enrollment=await hub.app.inject({method:'POST',url:'/v1/device-enrollments',headers:admin,payload:{}});
  const paired=await hub.app.inject({method:'POST',url:'/v1/enrollment/redeem',payload:{token:enrollment.json().token}});
  const device={authorization:'Bearer '+paired.json().token};
  const staff=await hub.app.inject({method:'POST',url:'/v1/waiter/login',headers:device,payload:{staff:'Meera',pin:'1234'}});
  const waiter={...device,'x-staff-session':staff.json().session};
  expect((await hub.app.inject({url:'/v1/waiter/state',headers:waiter})).json().menu[0]).toMatchObject({name:food.name,price:12345});
  const send=async(type:WaiterCommand['type'],payload:WaiterCommand['payload'],override:Partial<WaiterCommand>={})=>{
   const s=hub.store.read(),c={id:randomUUID(),revision:s.revision,tenantId:s.tenantId,outletId:s.outletId,type,payload,...override};
   const response=await hub.app.inject({method:'POST',url:'/v1/waiter/commands',headers:waiter,payload:c});return {response,c};
  };
  const joined=await send('waiterJoin',{table:'T01',guests:2});expect(joined.response.statusCode).toBe(200);const orderId=joined.response.json().orderId;
  const item=(menuId:string,guest:string)=>({id:randomUUID(),menuId,guest,qty:1,variant:'Regular',note:''});
  const first=await send('waiterSubmit',{orderId,items:[item('food','Guest 1'),item('food','Guest 2')]});expect(first.response.statusCode,first.response.body).toBe(200);
  const original=first.response.json();expect((await send(first.c.type,first.c.payload,first.c)).response.json()).toEqual(original);
  expect((await send(first.c.type,{...first.c.payload,items:[item('drink','Guest 1')]},{...first.c,payload:{orderId,items:[item('drink','Guest 1')]}})).response.statusCode).toBe(400);
  const accepted=(await hub.app.inject({url:'/v1/state',headers:pos})).json();expect(accepted.orders[0].lines.map((l:{guest:string})=>l.guest)).toEqual(['Guest 1','Guest 2']);expect(accepted.jobs).toHaveLength(2);
  const second=await send('waiterSubmit',{orderId,items:[item('drink','Guest 2')]});expect(second.response.statusCode).toBe(200);
  const s=hub.store.read();expect(s.tickets).toHaveLength(2);expect(s.tickets[1].changes).toEqual([expect.objectContaining({name:drink.name,qty:1,action:'ADD'})]);expect(s.jobs).toHaveLength(4);
  const template=await hub.app.inject({url:'/v1/print-jobs/'+s.jobs[0].id+'/template',headers:pos});expect(template.statusCode).toBe(200);expect(template.body).toContain('max-width:74mm');expect(template.body).toContain('@page{margin:3mm}');expect(template.body).toContain(food.name);expect(hub.store.read().jobs[0].attempts).toBe(0);
  const row=s.availability!.find(a=>a.menu_item_id==='drink'&&a.channel==='Dine-in')!;
  await command('availability',{tenantId:s.tenantId,outletId:s.outletId,menuId:'drink',channel:'Dine-in',enabled:false,expected:{'Dine-in':row.revision}});
  const before=hub.store.read();expect((await send('waiterSubmit',{orderId,items:[item('food','Guest 1'),item('drink','Guest 2')]})).response.statusCode).toBe(400);expect(hub.store.read()).toEqual(before);
  expect((await send('waiterSubmit',{orderId,items:[item('food','Guest 1')]},{outletId:'foreign-outlet'})).response.statusCode).toBe(400);
  await hub.printing.tick();
  await hub.printing.idle();
  const initial=hub.store.db.prepare('SELECT job_id,result FROM printer_deliveries').all();
  expect(initial).toHaveLength(4);
  expect(initial.every(d=>d.result==='simulated')).toBe(true);
  expect(new Set(initial.map(d=>d.job_id))).toEqual(new Set(s.jobs.map(j=>j.id)));
  const simulate=(jobId:string,result:string)=>{for(const status of ['submitting',result])hub.store.execute({id:randomUUID(),revision:hub.store.read().revision,type:'print',payload:{jobId,result:status,internal:true}});};
  simulate(s.jobs[0].id,'printed');simulate(s.jobs[1].id,'failed');simulate(s.jobs[1].id,'printed');
  expect(hub.store.read().jobs[0].attempts).toBe(1);expect(hub.store.read().jobs[1].attempts).toBe(2);
  await command('print',{jobId:s.jobs[0].id,result:'printed',reprint:true,reason:'Damaged simulated slip'});
  await hub.printing.idle();
  const deliveries=hub.store.db.prepare('SELECT * FROM printer_deliveries ORDER BY rowid').all();
  expect(deliveries.slice(initial.length).map(d=>d.result)).toEqual(['submitting','printed','submitting','failed','submitting','printed','queued','simulated']);
  expect(deliveries.every(d=>d.physical_confirmed===0)).toBe(true);expect(String(deliveries.at(-1)!.output)).toContain('REPRINT');
  expect(ticketHTML(s.tickets[0],s.jobs[0])).toContain('max-width:74mm');
  expect(ticketHTML({...s.tickets[0],number:'</title><script>bad</script>'},s.jobs[0])).not.toContain('<script>');
  const committed=hub.store.read();expect(hub.store.db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  await hub.app.close();hub=createHub(path,'admin',{empty:true,demoStaff:true});expect(hub.store.read()).toEqual(committed);expect(hub.store.commandResult(first.c.id,paired.json().deviceId,'Meera')).toEqual(original);
 }finally{await hub.app.close();rmSync(dir,{recursive:true,force:true});}
});

it('imports original IDs and payment evidence once; dry-run, malformed records and conflicting identities never overwrite data',()=>{
 const db=new SQLiteStore(':memory:',{empty:true});
 try{
  const original=seed(),envelope={format:'dinedesk-business-v1',identity:'original-profile',exportedAt:new Date().toISOString(),state:original};
  const before=db.read();expect(db.importBusiness(envelope,true)).toMatchObject({dryRun:true,invoices:1,payments:1});expect(db.read()).toEqual(before);
  const charged=structuredClone(envelope);charged.state.invoices[0].charges=[{name:'Delivery',amount:500}];charged.state.invoices[0].total+=500;expect(db.importBusiness(charged,true)).toMatchObject({invoices:1});
  const invalid=structuredClone(envelope);invalid.state.orders[0].lines[0].menuId='missing';expect(()=>db.importBusiness(invalid)).toThrow(/missing menu/);expect(db.read()).toEqual(before);
  const fractional=structuredClone(envelope);fractional.state.menu[0].price=1.5;expect(()=>db.importBusiness(fractional)).toThrow();
  db.importBusiness(envelope);expect(db.read().invoices).toEqual(original.invoices);expect(db.read().orders).toEqual(original.orders);
  expect(db.importBusiness(envelope)).toMatchObject({alreadyImported:true});expect(db.read().invoices).toHaveLength(1);
  expect(()=>db.importBusiness({...envelope,state:{...original,revision:4}})).toThrow(/identity reused/);
  expect(()=>db.importBusiness({...envelope,identity:'another-file'})).toThrow(/contains business data/);
 }finally{db.close();}
});

it('independent outlets have different identities and reject devices paired with another hub',{timeout:15000},async()=>{
 const first=createHub(':memory:','first-admin',{empty:true,demoStaff:true}),second=createHub(':memory:','second-admin',{empty:true,demoStaff:true});
 try{
  expect(first.store.read().outletId).not.toBe(second.store.read().outletId);
  const enrollment=await first.app.inject({method:'POST',url:'/v1/device-enrollments',headers:{authorization:'Bearer first-admin'},payload:{}});
  const paired=await first.app.inject({method:'POST',url:'/v1/enrollment/redeem',payload:{token:enrollment.json().token}});
  const denied=await second.app.inject({method:'POST',url:'/v1/waiter/login',headers:{authorization:'Bearer '+paired.json().token},payload:{staff:'Meera',pin:'1234'}});expect(denied.statusCode).toBe(401);
 }finally{await first.app.close();await second.app.close();}
});

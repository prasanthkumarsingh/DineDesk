import {describe,it,expect} from 'vitest';
import {randomBytes,createHash,randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import Fastify from 'fastify';
import {createHub} from '../services/outlet-hub/src/server';
import {registerKitchen} from '../services/outlet-hub/src/kitchen';
import type {LocalHTTPS} from '../services/outlet-hub/src/local-https';
import {SQLiteStore} from '../packages/db-sqlite/src/index';
import type {Command} from '../packages/contracts/src/index';
const sha=(s:string)=>createHash('sha256').update(s).digest('hex');
function device(db:SQLiteStore,id=randomUUID(),branch=db.read().outletId){const token=randomBytes(32).toString('hex'),s=db.read();db.db.prepare('INSERT INTO kitchen_devices VALUES(?,?,?,?,?,1)').run(sha(token),id,s.tenantId,branch,'Fictional kitchen');return {id,token};}
function run(db:SQLiteStore,type:Command['type'],payload:Command['payload']){return db.execute({id:randomUUID(),revision:db.read().revision,type,payload});}
function fixture(db:SQLiteStore){run(db,'shiftOpen',{opening:0});const orderId=randomUUID();db.execute({id:orderId,revision:db.read().revision,type:'open',payload:{table:'T01',guests:2}});run(db,'add',{orderId,menuId:'drinks-4',qty:2});run(db,'kot',{orderId});const first=db.read().tickets.at(-1)!;run(db,'add',{orderId,menuId:'mains-0',qty:1});run(db,'kot',{orderId});return {orderId,first,second:db.read().tickets.at(-1)!};}
describe('Kitchen display uses committed branch KOTs',()=>{
 it('shows distinct increments without money, deduplicates retries and arbitrates two displays',async()=>{
  const h=createHub(':memory:','admin');try{const a=device(h.store),b=device(h.store),x=fixture(h.store),before=h.store.read();const get=()=>h.app.inject({url:'/v1/kitchen/state',headers:{authorization:'Bearer '+a.token}});
   const snapshot=(await get()).json();expect(snapshot.tickets.map((t:any)=>t.changes.map((l:any)=>l.qty))).toEqual([[2],[1]]);expect(snapshot.tickets[0].changes[0].name).toBe('Masala chai');expect(JSON.stringify(snapshot)).not.toMatch(/price|payment|discount|refund|pin_hash|kitchenPrinter/);for(const t of [x.first,x.second])expect(before.jobs.filter(j=>j.ticketId===t.id).map(j=>j.copy).sort()).toEqual(['COUNTER','KITCHEN']);
   const p={id:randomUUID(),ticketId:x.first.id,version:0,status:'Preparing'},post=(token:string,body:Record<string,unknown>)=>h.app.inject({method:'POST',url:'/v1/kitchen/status',headers:{authorization:'Bearer '+token},payload:body});
   expect((await post(a.token,p)).statusCode).toBe(200);expect((await post(a.token,p)).json()).toEqual({ticketId:x.first.id,version:1,status:'Preparing'});expect((await post(b.token,{...p,id:randomUUID()})).statusCode).toBe(409);expect((await post(b.token,{...p,id:randomUUID(),version:1,status:'Ready'})).statusCode).toBe(200);
   expect((await get()).json().tickets.find((t:any)=>t.id===x.first.id).status).toBe('Ready');expect(h.store.read().jobs).toEqual(before.jobs);expect(h.store.read().invoices).toEqual(before.invoices);expect(h.store.read().orders).toEqual(before.orders);
   expect((await h.app.inject({url:'/v1/state',headers:{authorization:'Bearer '+a.token}})).statusCode).toBe(401);expect((await h.app.inject({url:'/v1/waiter/state',headers:{authorization:'Bearer '+a.token}})).statusCode).toBe(401);
  }finally{await h.app.close();}
 });
 it('only shows committed cancellations, retains original quantities and acknowledges before or after preparation',()=>{
  const db=new SQLiteStore(':memory:');try{const d=device(db),x=fixture(db),line=db.read().orders.find(o=>o.id===x.orderId)!.lines[0];db.policy.apply({version:1,staff:[{id:'m',name:'Fictional manager',role:'Manager',active:true,permissions:{}}]});const manager={actor:'m',permissions:[]},owner={actor:'owner:test',permissions:['owner-verified']};
   const cancel:Command={id:randomUUID(),revision:db.read().revision,type:'cancelSent',payload:{orderId:x.orderId,lineId:line.id,quantity:1,reason:'Guest correction',disposition:'not-prepared'}};const approval=db.policy.request(cancel,db.read(),manager);expect(()=>db.execute(cancel,manager)).toThrow(/approval/);expect(db.kitchenSnapshot().tickets).toHaveLength(2);
   db.policy.decide(approval.id,true,owner,db.read());db.execute({...cancel,payload:{...cancel.payload,approvalId:approval.id}},manager);const ct=db.read().tickets.at(-1)!;expect(db.kitchenSnapshot().tickets.find(t=>t.id===ct.id)!.changes[0].originalTickets[0].id).toBe(x.first.id);const jobs=db.read().jobs.length;
   db.updateKitchen({id:randomUUID(),ticketId:ct.id,version:0,status:'Acknowledged'},d.id);expect(db.read().tickets.find(t=>t.id===x.first.id)!.changes[0].qty).toBe(2);expect(db.read().orders.find(o=>o.id===x.orderId)!.lines[0].sent).toBe(1);
   db.updateKitchen({id:randomUUID(),ticketId:x.first.id,version:0,status:'Preparing'},d.id);db.updateKitchen({id:randomUUID(),ticketId:x.first.id,version:1,status:'Ready'},d.id);
   const c2:Command={id:randomUUID(),revision:db.read().revision,type:'cancelSent',payload:{...cancel.payload,disposition:'wasted'}};db.execute(c2,owner);const board=db.kitchenSnapshot(),last=board.tickets.find(t=>t.id===c2.id)!;expect(last.status).toBe('Accepted');expect(last.changes[0].originalTickets[0].status).toBe('Ready');db.updateKitchen({id:randomUUID(),ticketId:c2.id,version:0,status:'Acknowledged'},d.id);expect(db.read().jobs.length).toBe(jobs+2);expect(db.read().tickets.find(t=>t.id===x.first.id)!.changes[0].qty).toBe(2);
  }finally{db.close();}
 });
 it('survives restart without internet and rejects wrong-branch or disabled devices',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'dinedesk-kitchen-')),path=join(dir,'test.db');let h=createHub(path,'admin');try{const a=device(h.store),foreign=device(h.store,randomUUID(),'other-beach-road'),x=fixture(h.store);h.store.updateKitchen({id:randomUUID(),ticketId:x.second.id,version:0,status:'Preparing'},a.id);const before=h.store.read();await h.app.close();h=createHub(path,'admin');
   const get=(token:string)=>h.app.inject({url:'/v1/kitchen/state',headers:{authorization:'Bearer '+token}});expect((await get(a.token)).json().tickets.find((t:any)=>t.id===x.second.id).status).toBe('Preparing');expect((await get(foreign.token)).statusCode).toBe(401);expect(h.store.read().jobs).toEqual(before.jobs);
   h.store.db.prepare('UPDATE kitchen_devices SET active=0 WHERE id=?').run(a.id);expect((await get(a.token)).statusCode).toBe(401);expect(()=>h.store.updateKitchen({id:randomUUID(),ticketId:x.first.id,version:0,status:'Preparing'},a.id)).toThrow(/disabled/);
  }finally{await h.app.close();rmSync(dir,{recursive:true,force:true});}
 });
 it('authorizes only kitchen capabilities with a single-use expiring setup link; hardware scope is rechecked',async()=>{
  const db=new SQLiteStore(':memory:'),app=Fastify();let allowed=true;
  registerKitchen(app,db,s=>allowed&&s==='hardware',{prepare:async()=>{},status:()=>({address:'https://192.0.2.10:4311',certificate:'public certificate'})} as unknown as LocalHTTPS);
  try{expect((await app.inject({method:'POST',url:'/v1/kitchen-devices',payload:{}})).statusCode).toBe(403);const setup=(await app.inject({method:'POST',url:'/v1/kitchen-devices',headers:{'x-staff-session':'hardware'},payload:{}})).json();const token=setup.url.split('#')[1];const redeem=()=>app.inject({method:'POST',url:'/v1/kitchen/enroll',payload:{token,name:'Fictional kitchen'}});const enrolled=await redeem();expect(enrolled.statusCode).toBe(200);expect((await redeem()).statusCode).toBe(401);expect(db.db.prepare('SELECT token_hash FROM kitchen_devices').get()!.token_hash).toBe(sha(enrolled.json().token));allowed=false;expect((await app.inject({method:'POST',url:'/v1/kitchen-devices',headers:{'x-staff-session':'hardware'},payload:{}})).statusCode).toBe(403);
  }finally{await app.close();db.close();}
 });
 it('does not discard replacement ADD items on mixed cancellation KOTs',()=>{const db=new SQLiteStore(':memory:');try{const d=device(db),x=fixture(db),line=db.read().orders.find(o=>o.id===x.orderId)!.lines[0];run(db,'edit',{orderId:x.orderId,lineId:line.id,note:'Less sugar',reason:'Correction'});run(db,'kot',{orderId:x.orderId});const t=db.read().tickets.at(-1)!;expect(t.changes.map(l=>l.action)).toEqual(['CANCEL','ADD']);expect(()=>db.updateKitchen({id:randomUUID(),ticketId:t.id,version:0,status:'Preparing'},d.id)).toThrow();db.updateKitchen({id:randomUUID(),ticketId:t.id,version:0,status:'Acknowledged'},d.id);expect(db.kitchenSnapshot().tickets.find(k=>k.id===t.id)!.status).toBe('Accepted');db.updateKitchen({id:randomUUID(),ticketId:t.id,version:1,status:'Preparing'},d.id);db.updateKitchen({id:randomUUID(),ticketId:t.id,version:2,status:'Ready'},d.id);}finally{db.close();}});
});

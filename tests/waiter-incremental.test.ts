import {it,expect} from 'vitest';
import {randomUUID} from 'node:crypto';
import {SQLiteStore} from '../packages/db-sqlite/src/index';
import type {Command} from '../packages/contracts/src/index';
import type {WaiterCommand} from '../packages/contracts/src/waiter';

it('routes waiter tea and dosa increments separately and prints one full counter bill',()=>{
 const db=new SQLiteStore(':memory:');
 const waiter={actor:'Meera',permissions:['waiter','serve','kot-send','draft-edit']};
 function pos(type:Command['type'],payload:Command['payload']){
  db.execute({id:randomUUID(),revision:db.read().revision,type,payload},{actor:'Manager',permissions:['menu-availability']});
 }
 function submit(type:WaiterCommand['type'],payload:WaiterCommand['payload']){
  const {revision,tenantId,outletId}=db.read();
  const c={id:randomUUID(),type,payload,revision,tenantId,outletId};
  const result=db.executeWaiter(c,waiter,'qa-tablet');
  expect(db.executeWaiter(c,waiter,'qa-tablet').orderId).toBe(result.orderId);
  return result.orderId;
 }
 try{
  pos('shiftOpen',{opening:0});
  pos('menu',{menuId:'drinks-0',name:'Tea'});
  pos('menu',{menuId:'starters-0',name:'Dosa'});
  const orderId=submit('waiterJoin',{table:'T01',guests:2});
  const tickets=()=>db.read().tickets.filter(t=>t.orderId===orderId);
  const copies=(n:number)=>db.read().jobs.filter(j=>j.ticketId===tickets()[n].id).map(j=>j.copy).sort();
  for(const [n,menuId,name,qty] of [[0,'drinks-0','Tea',2],[1,'starters-0','Dosa',1]] as const){
   submit('waiterSubmit',{orderId,items:[{id:randomUUID(),guest:'shared',menuId,qty,variant:'Regular',note:''}]});
   expect(tickets()).toHaveLength(n+1);
   expect(tickets()[n].changes.map(c=>[c.name,c.qty])).toEqual([[name,qty]]);
   expect(copies(n)).toEqual(['COUNTER','KITCHEN']);
  }
  pos('invoice',{orderId,mode:'whole'});
  const invoice=db.read().invoices.find(i=>i.orderId===orderId)!;
  expect(invoice.lines.map(l=>[l.name,l.qty])).toEqual([['Tea',2],['Dosa',1]]);
  pos('billPrint',{invoiceId:invoice.id});
  pos('billPrint',{invoiceId:invoice.id});
  expect(tickets()).toHaveLength(3);
  expect(copies(2)).toEqual(['COUNTER']);
 }finally{db.close();}
});

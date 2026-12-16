import {expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {applyCommand} from '../packages/domain/src/index';
import {seed} from '../packages/domain/src/seed';
import {businessRecords} from '../packages/db-sqlite/src/business-sync';
import type {Command} from '../packages/contracts/src/index';

it('retains a Rs 10 shortage and identifies the reviewer in the exported shift and audit',()=>{
 let state=seed();
 state.orders=[]; state.invoices=[]; state.shifts=[];
 const cashier={actor:'cashier-A',permissions:[] as string[]};
 const manager={actor:'manager-B',permissions:['closed-shift']};
 function run(type:Command['type'],payload:Record<string,unknown>,actor=cashier){
  const id=randomUUID();
  state=applyCommand(state,{id,type,payload,revision:state.revision},actor);
  return id;
 }
 const shiftId=run('shiftOpen',{opening:50000});
 run('settings',{taxBps:0,discountBps:0});
 run('menu',{menuId:'drinks-0',price:90000});
 const orderId=run('open',{table:'T01',guests:1});
 run('add',{orderId,menuId:'drinks-0',qty:1});
 run('kot',{orderId});
 run('invoice',{orderId,mode:'whole'});
 for(const [method,amount] of [['Cash',20000],['UPI',30000],['Card',40000]]){
  run('pay',{invoiceId:state.invoices[0].id,method,amount,reference:'QA-'+method});
 }
 run('shiftClose',{denominations:{500:1,100:1,50:1,20:2}});
 const reason='Drawer short by ten';
 expect(()=>run('review',{shiftId,reason})).toThrow('permission');
 run('review',{shiftId,reason},manager);
 const records=businessRecords(state);
 const shift=records.find(r=>r.kind==='shift')!.body;
 expect(shift).toMatchObject({cashier:cashier.actor,opening:50000,expected:70000,counted:69000,variance:-1000,
  collections:{Cash:{collected:20000},UPI:{collected:30000},Card:{collected:40000}},review:reason});
 expect(shift.reviewedBy).toBe(manager.actor);
 expect(records.find(r=>r.body.action==='Manager variance review')?.body).toMatchObject({staff:manager.actor,shiftId,reason});
});

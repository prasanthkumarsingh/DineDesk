import {occupiedTables} from '../packages/contracts/src/table-occupancy';
import {describe,it,expect} from 'vitest';
import {randomUUID} from 'node:crypto';
import {applyCommand,distribute,paid,expectedCash,previewInvoices,orderTotals,roundRate} from '../packages/domain/src/index';
import {seed} from '../packages/domain/src/seed';
import type {State,Command} from '../packages/contracts/src/index';
function setup(){let state=seed();state.orders=[];state.invoices=[];state.shifts=[];const exec=(type:Command['type'],payload:Record<string,unknown>={},id:string=randomUUID())=>{state=applyCommand(state,{type,payload,id,revision:state.revision});return state;};exec('shiftOpen',{opening:200000});const id=randomUUID();exec('open',{table:'T01',guests:2},id);return {exec,id,get state(){return state;}};}
function bill(){const x=setup();x.exec('add',{orderId:x.id,menuId:'starters-0',qty:1});x.exec('kot',{orderId:x.id});x.exec('invoice',{orderId:x.id,mode:'whole'});return x;}
it('freezes collected tenders and keeps a later cash refund in the shift that processed it',()=>{
 const x=bill(), invoiceId=x.state.invoices[0].id;
 x.exec('pay',{invoiceId,method:'Cash',amount:10000,received:15000});
 x.exec('pay',{invoiceId,method:'UPI',amount:15000,reference:'PhonePe'});
 x.exec('pay',{invoiceId,method:'Card',amount:4925,status:'pending',reference:'Terminal'});
 const cash=x.state.invoices[0].payments[0];
 x.exec('shiftClose',{denominations:{500:4,100:1}});
 const first=structuredClone(x.state.shifts[0]);
 expect(first).toMatchObject({expected:210000,counted:210000,variance:0,collections:{
  Cash:{collected:10000,refunds:0},UPI:{collected:15000,refunds:0},Card:{collected:0,refunds:0},
 }});
 x.exec('shiftOpen',{opening:50000});
 x.exec('refund',{invoiceId,paymentId:cash.id,amount:1000,reason:'Returned item'});
 x.exec('shiftClose',{denominations:{200:2,50:1,20:2}});
 expect(x.state.shifts[0]).toEqual(first);
 expect(x.state.shifts[1]).toMatchObject({expected:49000,counted:49000,variance:0,collections:{
  Cash:{collected:0,refunds:1000},UPI:{collected:0,refunds:0},Card:{collected:0,refunds:0},
 }});
});
describe('restaurant domain transactions',()=>{
 it('preview is side-effect free and order totals match line rounding on issued snapshots',()=>{const x=setup();x.exec('menu',{menuId:'starters-0',price:10001});x.exec('settings',{discountBps:333,taxBps:725});x.exec('add',{orderId:x.id,menuId:'starters-0',qty:3});x.exec('add',{orderId:x.id,menuId:'drinks-0',qty:1});const before=structuredClone(x.state);const previews=previewInvoices(x.state,x.state.orders[0],'guests');const totals=orderTotals(x.state.orders[0],725,333);expect(previews.reduce((n,i)=>n+i.total,0)).toBe(totals.subtotal-totals.discount+totals.tax);expect(x.state).toEqual(before);expect(roundRate(9999999999999,725)).toBe(Number((9999999999999n*725n+5000n)/10000n));});
 it('cannot issue before a sent preparation note change has reached the kitchen',()=>{const x=setup();x.exec('add',{orderId:x.id,menuId:'starters-0'});x.exec('kot',{orderId:x.id});const l=x.state.orders[0].lines[0];x.exec('edit',{orderId:x.id,lineId:l.id,note:'Allergy preparation note'});expect(()=>x.exec('invoice',{orderId:x.id})).toThrow('Send all');x.exec('kot',{orderId:x.id});expect(x.state.tickets[1].changes.map(c=>c.action)).toEqual(['CANCEL','ADD']);x.exec('invoice',{orderId:x.id});expect(x.state.invoices).toHaveLength(1);});
 it('shares a single item across two guests with exactly conserved paise and snapshots',()=>{const x=setup();x.exec('settings',{taxBps:500});x.exec('add',{orderId:x.id,menuId:'starters-0'});x.exec('kot',{orderId:x.id});x.exec('invoice',{orderId:x.id,mode:'guests'});expect(x.state.invoices.map(i=>i.total)).toEqual([14963,14962]);expect(x.state.invoices.reduce((n,i)=>n+i.total,0)).toBe(29925);expect(x.state.invoices.map(i=>i.lines[0].qty)).toEqual([.5,.5]);const snapshot=structuredClone(x.state.invoices);x.exec('menu',{menuId:'starters-0',price:99999});x.exec('settings',{taxBps:1800});expect(x.state.invoices).toEqual(snapshot);expect(()=>x.exec('edit',{orderId:x.id,lineId:x.state.orders[0].lines[0].id,qty:2})).toThrow('locked');});
 it('adding one drink prints only that drink and a matching pair per station',()=>{const x=setup();x.exec('add',{orderId:x.id,menuId:'starters-0'});x.exec('kot',{orderId:x.id});x.exec('add',{orderId:x.id,menuId:'drinks-0'});x.exec('kot',{orderId:x.id});expect(x.state.tickets[1].changes).toEqual([expect.objectContaining({name:'Fresh lime soda',qty:1,action:'ADD'})]);expect(x.state.jobs).toHaveLength(4);for(const t of x.state.tickets)expect(x.state.jobs.filter(j=>j.ticketId===t.id).map(j=>j.copy)).toEqual(['KITCHEN','COUNTER']);});
 it('one KOT command with two stations creates one slip per destination and no duplicates on retry',()=>{const x=setup();x.exec('add',{orderId:x.id,menuId:'starters-0'});x.exec('add',{orderId:x.id,menuId:'drinks-0'});const cmd={id:randomUUID(),revision:x.state.revision,type:'kot' as const,payload:{orderId:x.id}};const first=applyCommand(x.state,cmd),retried=applyCommand(first,cmd);expect(retried).toBe(first);expect(first.tickets).toHaveLength(1);expect(first.tickets[0].changes).toHaveLength(2);expect(first.jobs).toHaveLength(2);const id=randomUUID();const opened=applyCommand(x.state,{id,revision:x.state.revision,type:'open',payload:{table:'T04',guests:2}});expect(applyCommand(opened,{id,revision:0,type:'open',payload:{table:'T04',guests:2}}).orders).toHaveLength(2);});
 it('does not reprint a successful kitchen job while retrying a counter failure',()=>{const x=bill();const [k,c]=x.state.jobs;x.exec('print',{jobId:k.id,result:'printed'});x.exec('print',{jobId:c.id,result:'failed'});x.exec('print',{jobId:c.id,result:'printed'});expect(x.state.jobs[0].attempts).toBe(1);expect(x.state.jobs[1].attempts).toBe(2);expect(()=>x.exec('print',{jobId:k.id,result:'printed'})).toThrow('explicit reprint');x.exec('print',{jobId:k.id,result:'printed',reprint:true,reason:'Paper copy damaged'});expect(x.state.jobs[0].reprints).toBe(1);expect(x.state.audit.at(-1)?.action).toContain('REPRINT');});
 it('delivery unknown requires audited decision',()=>{const x=bill(),job=x.state.jobs[0];x.exec('print',{jobId:job.id,result:'delivery-unknown'});expect(()=>x.exec('print',{jobId:job.id,result:'printed'})).toThrow('audited reprint');});
 it('mixed tenders cannot exceed balance and manual non-cash references are required',()=>{const x=bill(),i=x.state.invoices[0];x.exec('pay',{invoiceId:i.id,method:'Cash',amount:10000,received:20000});expect(x.state.invoices[0].payments[0].change).toBe(10000);expect(()=>x.exec('pay',{invoiceId:i.id,method:'UPI',amount:19925})).toThrow('reference');x.exec('pay',{invoiceId:i.id,method:'UPI',amount:19925,reference:'MANUAL-1'});expect(paid(x.state.invoices[0])).toBe(29925);expect(x.state.orders[0].status).toBe('completed');expect(x.state.invoices[0].payments[1].verification).toBe('manual');expect(()=>x.exec('pay',{invoiceId:i.id,method:'Card',amount:1,reference:'EXTRA'})).toThrow('exceeds');});
 it('pending and unknown collections reserve balance',()=>{const x=bill(),i=x.state.invoices[0];x.exec('pay',{invoiceId:i.id,method:'UPI',amount:i.total,status:'unknown',reference:'U-1'});expect(paid(x.state.invoices[0])).toBe(0);expect(()=>x.exec('pay',{invoiceId:i.id,method:'Cash',amount:1})).toThrow('balance');});
 it('enforces item-level Pluxee eligibility and remaining eligible amount',()=>{const x=setup();x.exec('add',{orderId:x.id,menuId:'starters-0'});x.exec('add',{orderId:x.id,menuId:'drinks-5'});x.exec('kot',{orderId:x.id});x.exec('invoice',{orderId:x.id});const i=x.state.invoices[0];expect(()=>x.exec('pay',{invoiceId:i.id,method:'Pluxee',amount:i.total,reference:'PX-1'})).toThrow('eligible');x.exec('pay',{invoiceId:i.id,method:'Pluxee',amount:29925,reference:'PX-2'});expect(()=>x.exec('pay',{invoiceId:i.id,method:'Pluxee',amount:1,reference:'PX-3'})).toThrow('eligible');});
 it('quantity decreases cancel and sent modifier changes cancel and replace',()=>{const x=setup();x.exec('add',{orderId:x.id,menuId:'starters-0',qty:2});x.exec('kot',{orderId:x.id});const line=x.state.orders[0].lines[0];expect(()=>x.exec('edit',{orderId:x.id,lineId:line.id,qty:1})).toThrow('reason');x.exec('edit',{orderId:x.id,lineId:line.id,qty:1,reason:'Guest cancelled'});x.exec('kot',{orderId:x.id});expect(x.state.tickets[1].changes[0]).toMatchObject({action:'CANCEL',qty:1});x.exec('edit',{orderId:x.id,lineId:line.id,modifier:'Less spicy'});x.exec('kot',{orderId:x.id});expect(x.state.tickets[2].changes.map(c=>c.action)).toEqual(['CANCEL','ADD']);});
 it('holding prevents kitchen submission and invoicing until release',()=>{const x=setup();x.exec('add',{orderId:x.id,menuId:'starters-0'});const l=x.state.orders[0].lines[0];x.exec('edit',{orderId:x.id,lineId:l.id,held:true});x.exec('kot',{orderId:x.id});expect(x.state.tickets).toHaveLength(0);expect(()=>x.exec('invoice',{orderId:x.id})).toThrow('Send all');x.exec('edit',{orderId:x.id,lineId:l.id,held:false});x.exec('kot',{orderId:x.id});expect(x.state.tickets).toHaveLength(1);});
 it('quantity allocation invoices conserve totals and create no preparation tickets',()=>{const x=setup();x.exec('add',{orderId:x.id,menuId:'starters-0',qty:3});x.exec('kot',{orderId:x.id});const l=x.state.orders[0].lines[0];x.exec('invoice',{orderId:x.id,mode:'custom',allocations:{[l.id]:[1,2]}});expect(x.state.invoices.map(i=>i.lines[0].qty)).toEqual([1,2]);expect(x.state.invoices.reduce((n,i)=>n+i.total,0)).toBe(89775);expect(x.state.tickets).toHaveLength(1);});
 it('cash expected includes refunds and drawer movements, excludes non-cash and locks closed declaration',()=>{const x=bill(),i=x.state.invoices[0];x.exec('pay',{invoiceId:i.id,method:'Cash',amount:10000});x.exec('pay',{invoiceId:i.id,method:'UPI',amount:19925,reference:'U1'});const payment=x.state.invoices[0].payments[0];x.exec('refund',{invoiceId:i.id,paymentId:payment.id,amount:1000,reason:'Returned item'});x.exec('cash',{kind:'paid-in',amount:5000,reason:'Float top up'});x.exec('cash',{kind:'paid-out',amount:2000,reason:'Supplies'});x.exec('cash',{kind:'drop',amount:3000,reason:'Safe'});expect(expectedCash(x.state,x.state.shifts[0])).toBe(209000);x.exec('shiftClose',{denominations:{'500':4,'50':1,'20':2}});expect(x.state.shifts[0]).toMatchObject({expected:209000,counted:209000,variance:0,sync:'queued'});expect(()=>x.exec('cash',{kind:'paid-in',amount:1,reason:'Late edit'})).toThrow('Open shift');});
 it('rejects stale revisions, invalid integers and conserves rounding over many splits',()=>{const x=setup();expect(()=>applyCommand(x.state,{id:randomUUID(),revision:0,type:'kot',payload:{orderId:x.id}})).toThrow('Revision conflict');expect(()=>x.exec('cash',{kind:'paid-in',amount:1.2,reason:'Invalid'})).toThrow('integer');for(let total=1;total<1000;total++)expect(distribute(total,[1,1,1,1,1,1,1]).reduce((a,b)=>a+b,0)).toBe(total);});
});

it('separates the tip from sales and includes it in the cash drawer and receipt',async()=>{
 const x=bill(),{id:invoiceId,total}=x.state.invoices[0];
 const {customerBillText}=await import('../packages/printer-adapters/src/index');
 x.exec('pay',{invoiceId,method:'Cash',amount:total,received:total+500,tip:500});
 const invoice=x.state.invoices[0];
 expect(paid(invoice)).toBe(total);
 expect(invoice.payments[0]).toMatchObject({tip:500,change:0,amount:total});
 expect(expectedCash(x.state,x.state.shifts[0])).toBe(200000+total+500);
 expect(customerBillText(invoice,x.state)).toContain('Paid including tip');
 expect(x.state.orders[0].status).toBe('completed');
});
it('leaves a short payment open and treats extra cash as change without an explicit tip',()=>{
 const x=bill(),{id:invoiceId,total}=x.state.invoices[0];
 x.exec('pay',{invoiceId,method:'Cash',amount:total-500});
 expect(x.state.orders[0].status).toBe('open');
 expect(total-paid(x.state.invoices[0])).toBe(500);
 x.exec('pay',{invoiceId,method:'Cash',amount:500,received:1000});
 expect(x.state.invoices[0].payments[1].change).toBe(500);
 expect(expectedCash(x.state,x.state.shifts[0])).toBe(200000+total);
});
it('rejects tips on partial, unconfirmed and underfunded payments',()=>{
 const x=bill(),{id:invoiceId,total}=x.state.invoices[0];
 const p={invoiceId,method:'Cash',amount:total,tip:100,received:total+100};
 expect(()=>x.exec('pay',{...p,amount:total-1})).toThrow();
 expect(()=>x.exec('pay',{...p,received:total})).toThrow();
 expect(()=>x.exec('pay',{...p,method:'UPI',reference:'test',status:'pending'})).toThrow();
 x.exec('pay',{...p,method:'UPI',reference:'test'});
 expect(x.state.invoices[0].payments[0].tip).toBe(100);
});
it('closes an underpaid bill with a separate settlement discount and no extra cash',async()=>{
 const x=bill(),{id:invoiceId,total,orderId}=x.state.invoices[0];
 const p={invoiceId,orderId,method:'Cash',amount:total-500,received:total-500,settlementDiscount:500};
 expect(()=>x.exec('pay',{...p,settlementDiscount:499})).toThrow();
 x.exec('pay',p);
 const i=x.state.invoices[0];
 expect(i.total).toBe(total);
 expect(paid(i)).toBe(total-500);
 expect(i.credits?.[0]).toMatchObject({net:500,settlementDiscount:true});
 expect(x.state.orders[0].status).toBe('completed');
 expect(expectedCash(x.state,x.state.shifts[0])).toBe(200000+total-500);
 expect(()=>x.exec('pay',{invoiceId,method:'Cash',amount:500})).toThrow();
 const {customerBillText}=await import('../packages/printer-adapters/src/index');
 expect(customerBillText(i,x.state)).toContain('Settlement discount');
});

it('keeps diet choices and the matching menu ID on new kitchen tickets',()=>{
 const x=setup(), menuId='starters-0';
 for(const foodType of ['Veg','Non-Veg','Egg']){
  x.exec('menu',{menuId,foodType});
  expect(x.state.menu.find(m=>m.id===menuId)).toMatchObject({foodType,veg:foodType==='Veg'});
 }
 expect(()=>x.exec('menu',{menuId,foodType:'invalid'})).toThrow();
 x.exec('add',{orderId:x.id,menuId,qty:1});
 x.exec('kot',{orderId:x.id});
 x.exec('menu',{menuId,foodType:'Veg'});
 expect(x.state.tickets.at(-1)?.changes[0]).toMatchObject({menuId,foodType:'Egg'});
});

it('leaves an empty visit available, tracks unsent items and frees the table when the last draft is removed',()=>{
 const x=setup();
 expect(occupiedTables(x.state).has('T01')).toBe(false);
 x.exec('add',{orderId:x.id,menuId:'starters-0',qty:1});
 expect(occupiedTables(x.state).get('T01')?.id).toBe(x.id);
 const lineId=x.state.orders.find(o=>o.id===x.id)!.lines[0].id;
 x.exec('edit',{orderId:x.id,lineId,qty:0});
 expect(occupiedTables(x.state).has('T01')).toBe(false);
});
it('allows moving to a previously visited table but never overwrites a real order',()=>{
 const x=setup(), empty=randomUUID();
 x.exec('open',{table:'T02',guests:2},empty);
 x.exec('add',{orderId:x.id,menuId:'starters-0',qty:1});
 x.exec('move',{orderId:x.id,table:'T02'});
 expect(occupiedTables(x.state).get('T02')?.id).toBe(x.id);
 expect(()=>x.exec('add',{orderId:empty,menuId:'starters-0',qty:1})).toThrow();
 const other=randomUUID();
 x.exec('open',{table:'T01',guests:2},other);
 expect(()=>x.exec('move',{orderId:other,table:'T02'})).toThrow('Destination must be available');
});

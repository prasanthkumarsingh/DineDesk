import {describe,it,expect,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {SQLiteStore} from '../packages/db-sqlite/src/index';
import {PrintWorker} from '../services/outlet-hub/src/printing';
import {createHub} from '../services/outlet-hub/src/server';
import type {Command} from '../packages/contracts/src/index';
import type {WindowsPrinter} from '../packages/printer-adapters/src/windows';
import {customerBill,customerBillText, ticketHTML, ticketReceiptRows, ticketText} from '../packages/printer-adapters/src/index';
const actor={actor:'Manager',permissions:['menu-availability']};
function setup(path=':memory:'){
 const store=new SQLiteStore(path);const exec=(type:Command['type'],payload:Record<string,unknown>={},id=randomUUID())=>store.execute({id,revision:store.read().revision,type,payload},actor);
 exec('settings',{printingMode:'physical',kitchenPrinter:'Kitchen USB',counterPrinter:'Counter LAN'});
 if(!store.read().shifts.some(s=>!s.closed))exec('shiftOpen',{opening:0});
 const orderId=randomUUID();exec('open',{table:'T01',guests:2},orderId);
 return {store,exec,orderId};
}
describe('Windows destination printing',()=>{
 it('keeps staff names and the combined tax breakdown on a saved bill after GSTIN removal',()=>{
   const x=setup();
   const billPrint={manager:'Asha',address:'Test Street',gstin:'27ABCDE1234A1Z5',splitGst:true,extraName:'Local tax',extraBps:100};
   x.exec('settings',{taxBps:600,billPrint});
   x.exec('menu',{menuId:'drinks-0',name:'Tea',price:10000});
   x.exec('add',{orderId:x.orderId,menuId:'drinks-0'});
   x.exec('kot',{orderId:x.orderId});
   x.store.execute({id:randomUUID(),revision:x.store.read().revision,type:'invoice',payload:{orderId:x.orderId}},{...actor,name:'Ravi'});
   x.exec('settings',{taxBps:500,billPrint:{...billPrint,gstin:'',extraName:'',extraBps:0}});
   const state=x.store.read(), invoice=state.invoices.at(-1)!;
   expect(state.settings.billPrint?.gstin).toBe('');
   expect(invoice.total).toBe(10600);
   const text=customerBillText(invoice,state);
   expect(text).toContain('GSTIN: 27ABCDE1234A1Z5');
   expect(text).toContain('Name: Asha');
   expect(text).toContain('Cashier: Ravi');
   expect(text).toMatch(/CGST 2[.]5%\s+2[.]50\nSGST 2[.]5%\s+2[.]50\nLocal tax 1%\s+1[.]00/);
   x.store.close();
 });

 it('wakes after POS requests and drains new bills while a KOT is submitting',async()=>{
  vi.useFakeTimers({toFake:['setInterval','clearInterval']});
  const calls:string[]=[];
  let release!:()=>void;
  const spool=new Promise<void>(resolve=>{release=resolve;});
  const hub=createHub(':memory:','secret',{printer:{
   list:async()=>({identity:'service',printers:[]}),
   submit:async (printer,_text,_title,rows)=>{
    calls.push(printer);
    const expectedColumns=calls.length===3 ? ['Item','Qty.','Price','Amount'] : ['Item','Qty.'];
    expect(rows?.find(row=>row.cells[0]?.text==='Item')?.cells.map(cell=>cell.text)).toEqual(expectedColumns);
    if(calls.length===1)await spool;
    return {status:'submitted'};
   },
  }});
  try{
   const login=(await hub.app.inject({method:'POST',url:'/v1/staff/login',headers:{authorization:'Bearer secret'},payload:{staff:'Manager',pin:'2468'}})).json();
   const headers={authorization:'Bearer secret','x-staff-session':login.session};
   const send=async(type:Command['type'],payload:Record<string,unknown>,id=randomUUID())=>{
    const response=await hub.app.inject({method:'POST',url:'/v1/commands',headers,payload:{id,revision:hub.store.read().revision,type,payload}});
    expect(response.statusCode,response.body).toBe(200);
   };
   const orderId=randomUUID();
   await send('settings',{printingMode:'physical',kitchenPrinter:'Kitchen USB',counterPrinter:'Counter LAN'});
   if(!hub.store.read().shifts.some(shift=>!shift.closed))await send('shiftOpen',{opening:0});
   await send('open',{table:'T01',guests:2},orderId);
   await send('add',{orderId,menuId:'drinks-0'});
   await send('kot',{orderId});
   expect(calls).toEqual(['Kitchen USB']);
   await send('invoice',{orderId});
   await send('billPrint',{invoiceId:hub.store.read().invoices.at(-1)!.id});
   expect(calls).toHaveLength(1);
   release();
   await hub.printing.idle();
   expect(calls).toEqual(['Kitchen USB','Counter LAN','Counter LAN']);
   expect(hub.store.read().jobs.every(job=>job.status==='submitted')).toBe(true);
  }finally{
   release();
   try{await hub.app.close();}finally{vi.useRealTimers();}
  }
 });
 it('accepts a payment after printer-only revisions but rejects a competing business edit',async()=>{
  const x=setup();
  x.exec('add',{orderId:x.orderId,menuId:'drinks-0'});
  x.exec('kot',{orderId:x.orderId});
  x.exec('invoice',{orderId:x.orderId});
  const invoice=x.store.read().invoices.at(-1)!;
  x.exec('billPrint',{invoiceId:invoice.id});
  const payment={id:randomUUID(),revision:x.store.read().revision,type:'pay' as const,
   payload:{invoiceId:invoice.id,method:'Cash',amount:invoice.total}};
  const worker=new PrintWorker(x.store,{list:async()=>({identity:'test',printers:[]}),submit:async()=>({status:'submitted'})});
  await worker.tick();
  expect(x.store.read().revision).toBeGreaterThan(payment.revision);
  x.store.execute(payment,actor);
  x.store.execute(payment,actor);
  expect(x.store.read().invoices.at(-1)?.payments).toHaveLength(1);
  expect(()=>x.store.execute({...payment,id:randomUUID()},actor)).toThrow('Revision conflict');
  expect(x.store.read().jobs.filter(j=>j.ticketId==='bill-'+invoice.id).map(j=>j.copy)).toEqual(['COUNTER']);
  x.store.close();
 });
 it('sends incremental KOTs once, bill only to counter, and deduplicates repeated clicks',async()=>{
  const x=setup();const calls:{printer:string;text:string;copy?:string}[]=[];
  x.exec('menu',{menuId:'drinks-0',name:'Tea'});
  x.exec('menu',{menuId:'starters-0',name:'Dosa'});
  const printer:WindowsPrinter={list:async()=>({identity:'test service',printers:[]}),submit:async(printer,text,_title,_rows,copy)=>{calls.push({printer,text,copy});return {status:'submitted'};}};
  const worker=new PrintWorker(x.store,printer);
  x.exec('add',{orderId:x.orderId,menuId:'drinks-0',qty:2});x.exec('kot',{orderId:x.orderId});x.exec('kot',{orderId:x.orderId});
  await Promise.all([worker.tick(),worker.tick()]);expect(calls.map(c=>c.printer)).toEqual(['Kitchen USB','Counter LAN']);expect(calls.map(c=>c.copy)).toEqual(['KITCHEN','COUNTER']);expect(calls.every(c=>c.text.includes('ADD 2')&&c.text.includes('Tea'))).toBe(true);
  x.exec('add',{orderId:x.orderId,menuId:'starters-0',qty:1});x.exec('kot',{orderId:x.orderId});await worker.tick();expect(calls).toHaveLength(4);expect(calls.slice(2).map(c=>c.printer)).toEqual(['Kitchen USB','Counter LAN']);expect(calls.slice(2).every(c=>c.text.includes('ADD 1')&&c.text.includes('Dosa')&&!c.text.includes('Tea'))).toBe(true);
  const kotCount=x.store.read().tickets.length;x.exec('invoice',{orderId:x.orderId,mode:'whole'});const invoice=x.store.read().invoices.at(-1)!;
  x.exec('billPrint',{invoiceId:invoice.id});x.exec('billPrint',{invoiceId:invoice.id});await worker.tick();expect(calls).toHaveLength(5);expect(calls[4].printer).toBe('Counter LAN');expect(calls[4].text).toContain('CUSTOMER BILL');expect(calls[4].text).toMatch(/^Tea\s+2\s+\S+\s+\S+$/m);expect(calls[4].text).toMatch(/^Dosa\s+1\s+\S+\s+\S+$/m);expect(x.store.read().tickets.filter(t=>!t.kind)).toHaveLength(kotCount);expect(x.store.read().jobs.every(j=>j.status==='submitted'||j.printingMode!=='physical')).toBe(true);x.store.close();
 });
 it('formats configured GST, optional invoice charges, mixed tenders and duplicate customer bills',()=>{
  const x=setup();
  try{
   x.exec('settings',{restaurant:'Fixture Cafe',taxBps:500,billPrint:{address:'12 Test Street\nTest City',gstin:'27abcde1234a1z5',splitGst:true}});
   x.exec('menu',{menuId:'drinks-0',name:'Long Chicken Fry Biryani',price:1010});
   x.exec('add',{orderId:x.orderId,menuId:'drinks-0'});
   x.exec('kot',{orderId:x.orderId});
   x.exec('invoice',{orderId:x.orderId});
   const invoice=x.store.read().invoices.at(-1)!;
   x.exec('pay',{invoiceId:invoice.id,method:'Cash',amount:500,received:1000});
   x.exec('pay',{invoiceId:invoice.id,method:'Card',amount:invoice.total-500,reference:'test'});
   x.exec('billPrint',{invoiceId:invoice.id});
   const state=x.store.read(), paid=state.invoices.at(-1)!;
   const bill=state.tickets.find(ticket=>ticket.kind==='bill')!;
   const job=state.jobs.find(job=>job.ticketId===bill.id)!;
   expect(bill.text).toBe(customerBillText(paid,state));
   expect(bill.text).toMatch(/CGST 2\.5%\s+0\.26\nSGST 2\.5%\s+0\.25/);
   expect(bill.text).toContain('GSTIN: 27ABCDE1234A1Z5');
   expect(bill.text).toContain('Token No.: 1');
   expect(bill.text).not.toContain('KOT');
   const unpaid=customerBill({...paid,payments:[]},{...state,tickets:[...state.tickets,...state.tickets]});
   expect(unpaid.text).toContain('Token No.: 1\n');
   const positions=(label:string)=>unpaid.receiptRows.find(r=>r.cells[0]?.text===label)?.cells.map(c=>[c.width,c.align]);
   expect(positions('Balance due')).toEqual(positions('Grand Total'));
   const cells=bill.receiptRows!.flatMap(row=>row.cells);
   expect(cells.filter(c=>/Token|KOT/.test(c.text)).map(c=>c.text)).toEqual(['Token No.: 1']);
   expect(bill.receiptRows!.find(r=>r.cells[0]?.text==='Long Chicken Fry Biryani')?.cells[1].align).toBe('center');
   expect(bill.text).toMatch(/Paid via Cash\s+5\.00[\s\S]+Paid via Card\s+5\.61[\s\S]+Change returned\s+5\.00/);
   expect(bill.text).not.toContain('Service charge');
   expect(bill.text?.split('\n').every(line=>line.length<=32)).toBe(true);
   const withCharge=customerBillText({...paid,total:paid.total+50,charges:[{name:'Service charge',amount:50}]},state);
   expect(withCharge).toMatch(/Service charge\s+0\.50[\s\S]+GRAND TOTAL \(INR\)\s+11\.11[\s\S]+Balance due\s+0\.50/);
   expect(ticketText(bill,{...job,reprints:1})).toMatch(/^ +DUPLICATE\n/);
   expect(ticketText(bill,job)).not.toContain('COUNTER COPY');
   const billRows=ticketReceiptRows(bill,{...job,reprints:1,printingMode:'physical'})!;
   expect(billRows[0].cells[0]).toMatchObject({text:'Duplicate',align:'center'});
   expect(billRows.find(row=>row.cells[0]?.text==='Item')?.cells.map(cell=>cell.text))
    .toEqual(['Item','Qty.','Price','Amount']);
   expect(billRows.find(row=>row.cells[0]?.text==='Grand Total')?.cells)
    .toMatchObject([{bold:true},{text:'₹ 10.61',bold:true,align:'right'}]);
   const kot=state.tickets.find(ticket=>!ticket.kind)!;
   const originalJob=state.jobs.find(job=>job.ticketId===kot.id)!;
   const kitchen=ticketText({...kot, changes:[...kot.changes,
    {action:'CANCEL',qty:1,name:'Dosa',modifier:'Extra crisp',note:'Wrong table'}]},
    {...originalJob,reprints:1},'Asia/Kolkata');
   expect(kitchen).toMatch(/REPRINT[\s\S]+KITCHEN COPY[\s\S]+ADD 1[\s\S]+CANCEL 1 x Dosa\n  Modifier: Extra crisp\n  Note: Wrong table/);
   expect(kitchen.split('\n').every(line=>line.length<=32)).toBe(true);
   const cancelled={...kot,changes:[{action:'CANCEL' as const,qty:2,name:'Dosa <hot>',modifier:'Extra crisp',note:'Wrong table'}]};
   expect(ticketHTML(cancelled,originalJob)).toContain('CANCEL Dosa &lt;hot&gt;');
   expect(ticketReceiptRows(cancelled,originalJob)?.find(row=>row.cells[0]?.text==='CANCEL Dosa <hot>')?.cells[1])
    .toMatchObject({text:'2',align:'right',bold:true});
  }finally{x.store.close();}
 });
 it('restores a mixed payment and transferred order without duplicating a retried collection',()=>{
  const dir=mkdtempSync(join(tmpdir(),'dinedesk-cashier-'));
  try{
   const path=join(dir,'cashier.db'),x=setup(path);
   x.exec('add',{orderId:x.orderId,menuId:'drinks-0'});
   x.exec('kot',{orderId:x.orderId});
   const original=x.store.read().tickets.at(-1);
   x.exec('move',{orderId:x.orderId,table:'T04'});
   expect(x.store.read().tickets.at(-1)).toEqual(original);
   expect(x.store.read().audit.at(-1)).toMatchObject({staff:'Manager',action:'Table transfer'});
   x.exec('invoice',{orderId:x.orderId});
   const invoice=x.store.read().invoices.at(-1)!;
   x.exec('pay',{invoiceId:invoice.id,method:'Cash',amount:100,received:200});
   const upi={id:randomUUID(),revision:x.store.read().revision,type:'pay' as const,
    payload:{invoiceId:invoice.id,method:'UPI',amount:invoice.total-100,reference:'TEST-UPI'}};
   x.store.execute(upi,actor);
   x.store.close();
   const restored=new SQLiteStore(path);
   try{
    restored.execute(upi,actor);
    const state=restored.read();
    expect(state.orders.find(order=>order.id===x.orderId)).toMatchObject({table:'T04',status:'completed'});
    expect(state.invoices.at(-1)?.payments).toMatchObject([{method:'Cash',change:100},{method:'UPI',reference:'TEST-UPI'}]);
   }finally{restored.close();}
  }finally{rmSync(dir,{recursive:true,force:true});}
 });
 it('retries only failed counter and never retries ambiguous output',async()=>{
  const x=setup();x.exec('add',{orderId:x.orderId,menuId:'drinks-0',qty:2});x.exec('kot',{orderId:x.orderId});
  const calls:string[]=[];let counterFails=true;const worker=new PrintWorker(x.store,{list:async()=>({identity:'test',printers:[]}),submit:async p=>{calls.push(p);return p==='Counter LAN'&&counterFails?{status:'failed',error:'Offline'}:{status:'submitted'};}});
  await worker.tick();expect(calls).toEqual(['Kitchen USB','Counter LAN']);const failed=x.store.read().jobs.find(j=>j.status==='failed')!;
  expect(failed.error).toContain('Offline');x.exec('print',{jobId:failed.id,result:'failed',internal:true});counterFails=false;await worker.tick();expect(calls).toEqual(['Kitchen USB','Counter LAN','Counter LAN']);
  x.exec('testPrint',{copy:'COUNTER'});const ambiguous=new PrintWorker(x.store,{list:async()=>({identity:'test',printers:[]}),submit:async()=>{throw Error('helper terminated');}});await ambiguous.tick();const job=x.store.read().jobs.at(-1)!;expect(job.status).toBe('delivery-unknown');await worker.tick();expect(calls).toHaveLength(3);
  expect(()=>x.exec('print',{jobId:job.id,reprint:true})).toThrow('reason');x.exec('print',{jobId:job.id,reprint:true,reason:'Inspected queue and paper; absent'});await worker.tick();expect(calls).toHaveLength(4);expect(x.store.read().audit.at(-1)?.action).toContain('REPRINT');x.store.close();
 });
 it('recovers pending jobs on database restart and quarantines interrupted submission',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'dinedesk-print-'));try{
   const path=join(dir,'test.db'),x=setup(path);x.exec('testPrint',{copy:'COUNTER'});const id=x.store.read().jobs.at(-1)!.id;x.exec('print',{jobId:id,result:'submitting',internal:true});x.exec('testPrint',{copy:'KITCHEN'});x.store.close();
   const store=new SQLiteStore(path),calls:string[]=[];const worker=new PrintWorker(store,{list:async()=>({identity:'test',printers:[]}),submit:async p=>{calls.push(p);return {status:'submitted'};}});worker.recover();await worker.tick();expect(store.read().jobs.find(j=>j.id===id)?.status).toBe('delivery-unknown');expect(calls).toEqual(['Kitchen USB']);store.close();
  }finally{rmSync(dir,{recursive:true,force:true});}
 });
 it('does not release simulated or legacy jobs to hardware on mode change',async()=>{const x=setup();x.exec('settings',{printingMode:'simulation'});x.exec('testPrint',{copy:'COUNTER'});x.exec('settings',{printingMode:'physical'});let calls=0;await new PrintWorker(x.store,{list:async()=>({identity:'test',printers:[]}),submit:async()=>{calls++;return {status:'submitted'};}}).tick();expect(calls).toBe(0);x.store.close();});
 it('test slips work without any restaurant orders and clients cannot forge success',async()=>{
  const hub=createHub(':memory:','secret',{empty:true,demoStaff:true,printer:{list:async()=>({identity:'service',printers:[]}),submit:async()=>({status:'submitted'})}});
  const login=(await hub.app.inject({method:'POST',url:'/v1/staff/login',headers:{authorization:'Bearer secret'},payload:{staff:'Manager',pin:'2468'}})).json();
  const headers={authorization:'Bearer secret','x-staff-session':login.session};
  const send=async(type:string,payload:unknown)=>hub.app.inject({method:'POST',url:'/v1/commands',headers,payload:{id:randomUUID(),revision:hub.store.read().revision,type,payload}});
  expect((await send('testPrint',{copy:'KITCHEN'})).statusCode).toBe(200);
  const cashier=(await hub.app.inject({method:'POST',url:'/v1/staff/login',headers:{authorization:'Bearer secret'},payload:{staff:'Meera',pin:'1234'}})).json();
  for(const [type,payload] of [
   ['refund',{invoiceId:'test',reason:'Manual correction'}],
   ['print',{jobId:hub.store.read().jobs[0].id,reprint:true,reason:'Paper damaged'}]
  ]){
   const result=await hub.app.inject({method:'POST',url:'/v1/commands',headers:{...headers,'x-staff-session':cashier.session},
    payload:{id:randomUUID(),revision:hub.store.read().revision,type,payload}});
   expect(result.statusCode).toBe(403);
  }
  expect((await send('print',{jobId:hub.store.read().jobs[0].id,reprint:true,reason:'Paper damaged'})).statusCode).toBe(200);
  expect(hub.store.read().audit.at(-1)).toMatchObject({staff:'Manager',reason:'Paper damaged'});
  expect((await send('print',{jobId:hub.store.read().jobs[0].id,result:'printed'})).statusCode).toBe(400);expect((await send('print',{jobId:hub.store.read().jobs[0].id,result:'submitted',internal:true})).statusCode).toBe(400);await hub.app.close();
 });
});

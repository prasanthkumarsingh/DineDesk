import {it,expect} from 'vitest';
import {SQLiteStore} from '../packages/db-sqlite/src/index';
import {reportingBody,businessRecords} from '../packages/db-sqlite/src/business-sync';
import {reconcile} from '../services/outlet-hub/src/business-sync';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const owner={actor:'owner:fictional',permissions:['owner-verified']};
it('does not assign unconfirmed historical databases; captures durable markers in the same rollback boundary',()=>{
 const s=new SQLiteStore(':memory:');try{const d=s.delivery;d.materialize();expect(d.pending()).toEqual([]);const state=s.read();d.confirm({restaurantId:state.tenantId,branchId:state.outletId});while(d.status().dirty)d.materialize(3);expect(d.pending().length).toBeGreaterThan(0);const pending=d.status().pending;
 s.db.exec('BEGIN');s.db.prepare("UPDATE outlet_state SET body=body WHERE id=1").run();expect(d.status().dirty).toBe(1);s.db.exec('ROLLBACK');expect(d.status().dirty).toBe(0);expect(d.status().pending).toBe(pending);
 expect(()=>d.confirm({restaurantId:randomUUID(),branchId:randomUUID()})).toThrow('identity');
 }finally{s.close();}
});
it('resumes interrupted backfill alongside new sales and retains retries across restart',()=>{
 const dir=mkdtempSync(join(tmpdir(),'dinedesk-delivery-')),path=join(dir,'test.db');let s=new SQLiteStore(path);try{
 const original=s.read();s.delivery.confirm({restaurantId:original.tenantId,branchId:original.outletId});s.delivery.materialize(1);expect(s.delivery.status().dirty).toBeGreaterThan(0);s.execute({id:randomUUID(),revision:s.read().revision,type:'shiftOpen',payload:{opening:1000}},owner);s.close();s=new SQLiteStore(path);
 while(s.delivery.status().dirty)s.delivery.materialize(2);const records=s.delivery.records();expect(records.some(r=>r.kind==='shift')).toBe(true);const batch=s.delivery.pending();const ids=batch.map(r=>String(r.eventId));s.delivery.failed(ids,'Fictional WAN outage');expect(s.delivery.pending()).toEqual([]);s.close();s=new SQLiteStore(path);expect(s.delivery.status().pending).toBeGreaterThan(0);expect(s.delivery.status().error).toContain('WAN');s.db.exec('UPDATE business_outbox SET next_attempt=0');expect(s.delivery.pending().map(r=>r.eventId)).toEqual(ids);
 s.delivery.acknowledge([{eventId:ids[0],status:'invalid',error:'Repair record'}]);expect(s.delivery.status().invalid).toBe(1);expect(s.delivery.pending().some(r=>r.eventId===ids[0])).toBe(false);
 }finally{s.close();rmSync(dir,{recursive:true,force:true});}
});
it('exports business amounts and outcomes but excludes credentials, references and spool/hardware payloads',()=>{
 const s=new SQLiteStore(':memory:');try{const state=s.read();state.settings.kitchenPrinter='SECRET-QUEUE';state.tickets.push({id:'spool',orderId:state.orders[0].id,number:'1',table:'T01',waiter:'Fictional',time:'2026-11-21',station:'Kitchen',changes:[],text:'SECRET-SPOOL'});const exported=JSON.stringify(businessRecords(state));expect(exported).not.toContain('SECRET-');expect(reportingBody({credential:{salt:'x',hash:'y'},details:{pin:'secret',ownerPin:'secret',deviceSecret:'secret',authorization:'secret',reference:'secret',reason:'Correction'}})).toEqual({details:{reason:'Correction'}});
 }finally{s.close();}
});
it('reconciliation checks IDs, versions, duplicate input and separate financial components, not queue length',()=>{
 const a={kind:'order',id:'one',version:1,hash:'a',body:{invoices:[{id:'bill',businessDate:'2026-11-21',total:10500,discount:500,tax:500,payments:[{businessDate:'2026-11-21',amount:10500,status:'succeeded'}],refunds:[{businessDate:'2026-11-21',amount:1000}]}]}};
 const r=reconcile([a],[{...a,version:2,hash:'b'}],'2026-11-21');expect(r.mismatched).toEqual(['order:one']);expect(r.localTotals).toMatchObject({total:10500,discount:500,tax:500,tenders:10500,refunds:1000});expect(reconcile([a,a],[],'2026-11-21').duplicates.local).toBe(1);expect(reconcile([a],[],'2026-11-21').missingInCloud).toEqual(['order:one']);
});
it('quarantines an oversized record without blocking unrelated branch records',()=>{
 const s=new SQLiteStore(':memory:');try{const state=s.read();s.delivery.confirm({restaurantId:state.tenantId,branchId:state.outletId});state.menu[0].name='x'.repeat(7*1024*1024);s.db.prepare('UPDATE outlet_state SET body=? WHERE id=1').run(JSON.stringify(state));s.delivery.materialize();expect(s.delivery.status().invalid).toBe(1);expect(s.delivery.status().issues[0].error).toContain('6 MiB');expect(s.delivery.pending().some(r=>r.kind==='order')).toBe(true);}finally{s.close();}
});
it('materializes a long backlog in bounded resumable passes while newer local work continues',()=>{
 const s=new SQLiteStore(':memory:');try{let state=s.read();s.delivery.confirm({restaurantId:state.tenantId,branchId:state.outletId});for(let n=0;n<350;n++)state.events.push({id:randomUUID(),type:'fictional-backlog',time:'2026-11-20T10:00:00Z',revision:n});s.db.prepare('UPDATE outlet_state SET body=? WHERE id=1').run(JSON.stringify(state));s.delivery.materialize(25);expect(s.delivery.status().dirty).toBeGreaterThan(0);s.execute({id:randomUUID(),revision:s.read().revision,type:'shiftOpen',payload:{opening:2000}},owner);let passes=1;while(s.delivery.status().dirty){s.delivery.materialize(25);passes++;}expect(passes).toBeGreaterThan(10);expect(s.delivery.records().filter(r=>r.kind==='event'&&r.body.type==='fictional-backlog')).toHaveLength(350);expect(s.delivery.records().some(r=>r.kind==='shift')).toBe(true);let delivered=0;while(s.delivery.status().pending){const batch=s.delivery.pending();expect(batch.length).toBeLessThanOrEqual(20);expect(batch.length).toBeGreaterThan(0);s.delivery.acknowledge(batch.map(r=>({eventId:String(r.eventId),status:'accepted'})));delivered+=batch.length;}expect(delivered).toBeGreaterThan(350);expect(s.read().shifts.at(-1)?.opening).toBe(2000);}finally{s.close();}
});
it('read-only reconciliation sees newly committed data before materialization without changing delivery metadata',()=>{
 const s=new SQLiteStore(':memory:');try{const scope={restaurantId:s.read().tenantId,branchId:s.read().outletId};s.delivery.confirm(scope);while(s.delivery.status().dirty)s.delivery.materialize();const oldPrice=s.delivery.records().find(r=>r.kind==='configuration')!.body.menu[0].price;const item=s.read().menu[0];s.execute({id:randomUUID(),revision:s.read().revision,type:'menu',payload:{menuId:item.id,price:oldPrice+123}},owner);const before=s.db.prepare('SELECT total_changes() AS n').get()!.n;s.delivery.confirm(scope);const current=s.delivery.currentRecords().find(r=>r.kind==='configuration')!;expect(current.pendingMaterialization).toBe(true);expect(current.body.menu[0].price).toBe(oldPrice+123);expect(s.delivery.records().find(r=>r.kind==='configuration')!.body.menu[0].price).toBe(oldPrice);expect(s.db.prepare('SELECT total_changes() AS n').get()!.n).toBe(before);}finally{s.close();}
});
it('reconciles manual discounts from issued invoice line snapshots when the optional header discount is absent',()=>{
 const record={kind:'order',id:'fictional',hash:'x',version:1,body:{invoices:[{businessDate:'2026-11-21',lines:[{gross:200000,rate:100000,qty:2,net:192000,discount:8000}],subtotal:192000,tax:0,total:192000,payments:[],refunds:[]}]}};expect(reconcile([record],[record],'2026-11-21').localTotals.discount).toBe(8000);
});
it('does not skip a backed-off earlier entity version, while unrelated sales can upload',()=>{
 const s=new SQLiteStore(':memory:');try{const state=s.read();s.delivery.confirm({restaurantId:state.tenantId,branchId:state.outletId});while(s.delivery.status().dirty)s.delivery.materialize();const first=s.delivery.pending().find(r=>r.kind==='configuration')!;s.delivery.failed([String(first.eventId)],'Fictional lost response');s.execute({id:randomUUID(),revision:s.read().revision,type:'menu',payload:{menuId:state.menu[0].id,price:9999}},owner);s.delivery.materialize();expect(s.delivery.pending().some(r=>r.kind==='configuration')).toBe(false);expect(s.delivery.pending().some(r=>r.kind==='event')).toBe(true);s.db.prepare('UPDATE business_outbox SET next_attempt=0 WHERE event_id=?').run(String(first.eventId));expect(s.delivery.pending().filter(r=>r.kind==='configuration').map(r=>r.version)).toEqual([1]);s.delivery.acknowledge([{eventId:String(first.eventId),status:'accepted'}]);expect(s.delivery.pending().find(r=>r.kind==='configuration')?.version).toBe(2);}finally{s.close();}
});

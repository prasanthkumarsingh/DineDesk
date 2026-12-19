import {foodTypes,dietLabels} from './menu-diet';
import {z} from 'zod';
import type {State} from './index';
import {salesChannels} from './index';
const money=z.number().int().nonnegative().max(10000000000),id=z.string().min(1),text=z.string(),flag=z.boolean();
const option=z.object({name:id,extra:money}).passthrough();
const line=z.object({id,menuId:id,name:id,price:money,qty:money,sent:money,guest:id,held:flag,note:text,modifier:text,sentModifier:text,sentNote:text,station:id,eligible:flag}).passthrough();
const payment=z.object({id,method:z.enum(['Cash','UPI','Card','Pluxee']),amount:money,received:money,change:money,tip:money.optional(),status:z.enum(['pending','failed','unknown','succeeded']),verification:z.enum(['manual','mock']),settlement:z.enum(['unsettled','simulated']),reference:text,time:id}).passthrough();
export const stateImportSchema=z.object({
 revision:money,tenantId:id,outletId:id,
 menu:z.array(z.object({id,name:id,category:id,price:money,veg:flag,foodType:z.enum(foodTypes).optional(),eligible:flag,station:id,icon:text,variants:z.array(option).min(1),modifiers:z.array(option),active:flag,archived:flag.optional(),archiveReason:z.string().trim().min(1).max(500).optional()}).passthrough()),
 tables:z.array(z.object({id,section:id,name:id.optional(),seats:z.number().int().positive().optional(),archived:z.boolean().optional(),disabled:z.boolean().optional()}).passthrough()),
 orders:z.array(z.object({id,table:id,guests:z.number().int().min(1).max(12),waiter:id,mode:z.enum(salesChannels),status:z.enum(['open','completed']),lines:z.array(line),created:id}).passthrough()),
 tickets:z.array(z.object({id,number:id,orderId:text,table:id,waiter:id,time:id,station:id,changes:z.array(z.object({menuId:id.optional(),foodType:z.enum(dietLabels).optional(),oldQty:z.number().int().nonnegative().optional(),newQty:z.number().int().nonnegative().optional(),name:id,qty:z.number().int().positive(),action:z.enum(['ADD','CANCEL']),modifier:text,note:text}))}).passthrough()),
 jobs:z.array(z.object({id,ticketId:id,copy:z.enum(['KITCHEN','COUNTER']),status:z.enum(['queued','submitting','submitted','simulated','printed','failed','delivery-unknown']),attempts:money,reprints:money}).passthrough()),
 invoices:z.array(z.object({id,orderId:id,guest:id,time:id,subtotal:money,tax:money,total:money,taxBps:money,discountBps:money,charges:z.array(z.object({name:id,amount:money})).optional(),credits:z.array(z.object({id,time:id,net:money,tax:money,charges:money,reason:id,staff:id,lines:z.array(z.object({lineId:id,qty:z.number().positive(),net:money}))}).passthrough()).optional(),lines:z.array(z.object({lineId:id,name:id,qty:z.number().positive(),rate:money,net:money,tax:money,total:money,eligible:flag,modifier:text}).passthrough()),payments:z.array(payment),refunds:z.array(z.object({id,paymentId:id,amount:money,reason:id,time:id}).passthrough())}).passthrough()),
 shifts:z.array(z.object({id,opened:id,opening:money,movements:z.array(z.object({id,kind:z.enum(['paid-in','paid-out','drop']),amount:money,reason:id})),sync:z.enum(['queued','synced'])}).passthrough()),
 settings:z.object({restaurant:id,taxBps:money.max(10000),discountBps:money.max(10000),kitchenPrinter:text,counterPrinter:text}).passthrough(),
 availability:z.array(z.object({tenant_id:id,outlet_id:id,menu_item_id:id,channel:z.enum(salesChannels),is_enabled:flag,revision:money,updated_at:id,updated_by:id,external_status:z.enum(['Not connected','Pending sync','Synced','Failed']),external_attempts:money,available_at:z.iso.datetime().optional(),resume_command_id:id.optional()}).passthrough()).optional(),
 commands:z.record(text,z.object({revision:money}).passthrough()),events:z.array(z.object({id,type:id,time:id,revision:money}).passthrough()),
 outbox:z.array(z.object({id,eventId:id,attempts:money,status:z.literal('queued')}).passthrough()),audit:z.array(z.object({time:id,action:id,reason:text}).passthrough())
}).passthrough();
export const importEnvelopeSchema=z.object({format:z.literal('dinedesk-business-v1'),identity:id,exportedAt:id,state:stateImportSchema});
export function validateImport(value:unknown):State{
 const s=stateImportSchema.parse(value) as State;
 const unique=(rows:{id:string}[],label:string)=>{if(new Set(rows.map(r=>r.id)).size!==rows.length)throw Error(`Duplicate ${label} IDs`);};
 for(const [label,rows] of Object.entries({menu:s.menu,tables:s.tables,orders:s.orders,lines:s.orders.flatMap(o=>o.lines),tickets:s.tickets,jobs:s.jobs,invoices:s.invoices,payments:s.invoices.flatMap(i=>i.payments),events:s.events}))unique(rows,label);
 const require=(ok:unknown,message:string)=>{if(!ok)throw Error(message);};
 for(const o of s.orders){require(o.mode!=='Dine-in'||s.tables.some(t=>t.id===o.table),`Order ${o.id}: missing table`);for(const l of o.lines){require(s.menu.some(m=>m.id===l.menuId),`Line ${l.id}: missing menu item`);require(l.guest==='shared'||Array.from({length:o.guests},(_,i)=>`Guest ${i+1}`).includes(l.guest),`Line ${l.id}: invalid guest`);}}
 for(const t of s.tickets)require((t.kind==='test'&&!t.orderId)||s.orders.some(o=>o.id===t.orderId),`Ticket ${t.id}: missing order`);
 for(const j of s.jobs)require(s.tickets.some(t=>t.id===j.ticketId),`Job ${j.id}: missing ticket`);
 for(const i of s.invoices){const order=s.orders.find(o=>o.id===i.orderId);require(order,`Invoice ${i.id}: missing order`);for(const l of i.lines)require(order!.lines.some(x=>x.id===l.lineId),`Invoice ${i.id}: missing line ${l.lineId}`);require(i.total===i.subtotal+i.tax+(i.charges||[]).reduce((n,c)=>n+c.amount,0),`Invoice ${i.id}: totals disagree`);for(const r of i.refunds)require(i.payments.some(p=>p.id===r.paymentId),`Refund ${r.id}: missing payment evidence`);}
 for(const o of s.outbox)require(s.events.some(e=>e.id===o.eventId),`Outbox ${o.id}: missing event`);
 for(const a of s.availability||[])require(a.tenant_id===s.tenantId&&a.outlet_id===s.outletId&&s.menu.some(m=>m.id===a.menu_item_id),'Availability: invalid outlet scope or missing menu item');
 return s;
}

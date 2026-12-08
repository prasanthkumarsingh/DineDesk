import {describe,it,expect,vi,afterAll} from 'vitest';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {seed} from '../packages/domain/src/seed';
import {waiterSnapshot} from '../packages/domain/src/waiter';
import type {Adapter} from '../apps/waiter-app/src/api';
import {HubError} from '../apps/waiter-app/src/errors';
import type {WaiterCommand,WaiterResult} from '../packages/contracts/src/waiter';

const location=vi.hoisted(()=>({path:''}));
// Run the app's actual SQL and queue logic on Node SQLite. Native bridge/device testing is separate.
vi.mock('expo-sqlite',()=>({openDatabaseAsync:async()=>{
 const db=new DatabaseSync(location.path);
 const api={execAsync:async(sql:string)=>{db.exec(sql);},runAsync:async(sql:string,...params:any[])=>db.prepare(sql).run(...params),getFirstAsync:async(sql:string,...params:any[])=>db.prepare(sql).get(...params),getAllAsync:async(sql:string,...params:any[])=>db.prepare(sql).all(...params),closeAsync:async()=>db.close(),withExclusiveTransactionAsync:async(fn:(tx:unknown)=>Promise<void>)=>{db.exec('BEGIN IMMEDIATE');try{await fn(api);db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}}};return api;
}}));
import {draft,saveDraft,enqueue,queue,closeStorage,update} from '../apps/waiter-app/src/storage';
import {reconcile} from '../apps/waiter-app/src/sync';
const folder=mkdtempSync(join(tmpdir(),'waiter-queue-'));location.path=join(folder,'mobile.db');
afterAll(async()=>{await closeStorage();rmSync(folder,{recursive:true,force:true});});
function fixture(){const s=waiterSnapshot(seed()),id=s.orders[0].id;const c:WaiterCommand={id:randomUUID(),revision:s.revision,tenantId:s.tenantId,outletId:s.outletId,type:'waiterSubmit',payload:{orderId:id,items:[{id:randomUUID(),menuId:'starters-0',qty:1,variant:'Regular',guest:'Guest 1',note:''}]}};return {s,c};}
describe('mobile durable intent reconciliation',()=>{
 it('drafts and queued intents survive close/reopen, and staff scopes remain separate',async()=>{const {c}=fixture(),scope='waiter-a';await saveDraft(scope,c.payload.orderId!,c.payload.items!);await closeStorage();expect(await draft(scope,c.payload.orderId!)).toEqual(c.payload.items);const entry=await enqueue(scope,c);await closeStorage();expect(await draft(scope,c.payload.orderId!)).toEqual([]);expect(await queue(scope)).toEqual([entry]);expect(await queue('waiter-b')).toEqual([]);});
 it('lost acknowledgment is recovered by original ID without submitting twice',async()=>{const {c,s}=fixture(),e=await enqueue('lost',c);let accepted:WaiterResult|undefined;const submit=vi.fn(async()=>{accepted={id:c.id,revision:1,orderId:c.payload.orderId,ticketIds:['one-kot'],acceptedAt:new Date().toISOString()};throw new Error('response lost');});const api={state:async()=>s,result:async()=>accepted,submit} as unknown as Adapter;await reconcile(e,api);expect(e.status).toBe('uncertain');await closeStorage();const restored=(await queue('lost'))[0];await reconcile(restored,api);expect(restored.status).toBe('accepted');expect(submit).toHaveBeenCalledTimes(1);expect(restored.command.id).toBe(c.id);});
 it('stale commands never target a replacement table session',async()=>{const {c,s}=fixture(),e=await enqueue('stale',c);s.orders=s.orders.map(o=>o.id===c.payload.orderId?{...o,id:'new-session-on-same-table'}:o);const submit=vi.fn();await reconcile(e,{state:async()=>s,result:async()=>undefined,submit} as unknown as Adapter);expect(e.status).toBe('review');expect(e.error).toMatch(/Original session closed/);expect(submit).not.toHaveBeenCalled();expect(e.command.payload.orderId).toBe(c.payload.orderId);});
 it('revision conflicts and authorization failures require visible review',async()=>{const {c,s}=fixture(),e=await enqueue('conflict',c);s.revision++;const submit=vi.fn();await reconcile(e,{state:async()=>s,result:async()=>undefined,submit} as unknown as Adapter);expect(e.status).toBe('review');expect(submit).not.toHaveBeenCalled();e.status='pending';await update(e);await reconcile(e,{result:async()=>{throw new HubError('Staff login required',401);}} as unknown as Adapter);expect(e.status).toBe('review');expect(e.error).toContain('Staff login');});
});

import type {Adapter} from './api';
import {HubError} from './errors';
import {queue,update,type QueueEntry} from './storage';
let tail=Promise.resolve();
export async function withSyncLock<T>(work:()=>Promise<T>){const prior=tail;let release!:()=>void;tail=new Promise<void>(r=>{release=r;});await prior;try{return await work();}finally{release();}}
export async function reconcile(entry:QueueEntry,api:Adapter){
 try{
  // Always ask first: an earlier POST may have committed before its acknowledgment was lost.
  const prior=await api.result(entry.id);if(prior){entry.status='accepted';entry.result=prior;entry.error=undefined;await update(entry);return;}
  const s=await api.state(),c=entry.command;
  if(c.tenantId!==s.tenantId||c.outletId!==s.outletId)throw new HubError('Outlet changed. Review required.',409);
  if(c.payload.orderId&&!s.orders.some(o=>o.id===c.payload.orderId&&o.status==='open'))throw new HubError('Original session closed. Do not move this order to another session.',409);
  if(c.revision!==s.revision)throw new HubError('Restaurant data changed. Review original guests, availability and session before retrying.',409);
  entry.attempted=true;entry.status='uncertain';await update(entry);
  entry.result=await api.submit(c);entry.status='accepted';entry.error=undefined;await update(entry);
 }catch(e){entry.status=e instanceof HubError&&e.status>=400&&e.status<500?'review':entry.attempted?'uncertain':'pending';entry.error=e instanceof Error?e.message:'Connection failed';await update(entry);}
}
export async function syncQueue(scope:string,api:Adapter){await withSyncLock(async()=>{for(const e of await queue(scope)){if(e.status==='pending'||e.status==='uncertain'){await reconcile(e,api);if(e.status==='pending'||e.status==='uncertain')break;}}});}

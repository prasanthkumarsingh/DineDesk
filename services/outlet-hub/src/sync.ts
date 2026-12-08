import type {SQLiteStore} from '../../../packages/db-sqlite/src/index';
import {platformKey,type PlatformAvailabilityAdapter} from '../../../packages/domain/src/platform-availability';
import type {Availability} from '../../../packages/contracts/src/index';
import type {SyncAdapter} from '../../../packages/db-supabase/src/index';
export class HubSync {
 private task?:Promise<void>;
 constructor(private store:SQLiteStore,private cloud?:SyncAdapter,private platforms:PlatformAvailabilityAdapter[]=[]){ }
 tick():Promise<void>{if(!this.task)this.task=this.run().finally(()=>{this.task=undefined;});return this.task;}
 private async run(){
  this.store.resumeDue();
  for(const row of this.store.read().availability||[]){
   if(!['Swiggy','Zomato'].includes(row.channel))continue;
   const adapter=this.platforms.find(p=>p.channel===row.channel);
   if(!adapter){if(row.external_status!=='Not connected')this.store.updateExternal(row,'Not connected');continue;}
   if(row.external_status==='Not connected'){this.store.updateExternal(row,'Pending sync');continue;}
   if(row.external_status==='Synced'||(row.external_next_attempt&&Date.parse(row.external_next_attempt)>Date.now()))continue;
   await this.deliver(row,adapter);
  }
  if(this.cloud){
   const s=this.store.read(),pending=s.outbox.filter(o=>!o.nextAttempt||Date.parse(o.nextAttempt)<=Date.now());
   if(pending.length||(!s.outbox.length&&!this.store.lastSync())){try{const ack=await this.cloud.push({...s,outbox:pending},this.store.cursor());this.store.syncAcknowledged(ack.acknowledgedIds,ack.cursor);}catch(e){this.store.syncFailed(pending.map(o=>o.id),String(e));}}
   if(this.cloud.requests&&this.cloud.resolveRequest){for(const request of await this.cloud.requests(this.store.read())){
    let error:string|undefined;try{this.store.execute(request.command,{actor:request.actor,permissions:['menu-availability']});}catch(e){error=String(e);}
    await this.cloud.resolveRequest(request.command.id,error);
   }}
  }
 }
 private async deliver(row:Availability,adapter:PlatformAvailabilityAdapter){
  try{const ack=await adapter.setAvailability({tenantId:row.tenant_id,outletId:row.outlet_id,itemId:row.menu_item_id,enabled:row.is_enabled,revision:row.revision,idempotencyKey:platformKey(row)});
   if(!ack.acknowledged||!ack.reference)throw new Error('Provider acknowledgment missing');this.store.updateExternal(row,'Synced',undefined,ack.reference);
  }catch(e){this.store.updateExternal(row,'Failed',e instanceof Error?e.message:String(e));}
 }
}

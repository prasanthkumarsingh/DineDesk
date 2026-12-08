import {createClient,type SupabaseClient} from '@supabase/supabase-js';
import type {SQLiteStore} from '../../../packages/db-sqlite/src/index';
import type {ActivationOptions} from './activation';

import {reconcile} from '../../../packages/domain/src/business-reconciliation';
export {reconcile} from '../../../packages/domain/src/business-reconciliation';

export class BranchBusinessSync {
 busy=false;
 stopped=false;
 retryAt=0;
 failures=0;
 private cached?:{sealed:string;cloud:SupabaseClient;binding:any};
 constructor(readonly store:Pick<SQLiteStore,'db'|'delivery'>,readonly activation?:ActivationOptions){}
 private connection(){
  if(!this.activation?.url||!this.activation.key)return;
  const row=this.store.db.prepare('SELECT binding FROM pos_activation WHERE id=1').get();if(!row?.binding)return;
  if(this.cached?.sealed===row.binding)return this.cached;
  const binding=JSON.parse(this.activation.protect(String(row.binding),true));
  this.store.delivery.confirm({restaurantId:binding.restaurantId,branchId:binding.branchId});
  const cloud=createClient(this.activation.url,this.activation.key,{auth:{persistSession:false,autoRefreshToken:false},global:{fetch:(input,init)=>fetch(input,{...init,signal:AbortSignal.timeout(4000)})}});
  this.cached={sealed:String(row.binding),cloud,binding};return this.cached;
 }
 async tick(ignoreBackoff=false){if(this.busy||this.stopped||(!ignoreBackoff&&Date.now()<this.retryAt))return;this.busy=true;let records:any[]=[];try{
  const connection=this.connection();if(!connection)return;
  this.store.delivery.materialize();records=this.store.delivery.pending(20,ignoreBackoff);
  // Bound payload size as well as record count. Oversized individual records stay visible.
  while(records.length>1&&Buffer.byteLength(JSON.stringify(records))>6*1024*1024)records.pop();
  const {cloud,binding}=connection;
  const {data,error}=await cloud.rpc('hub_business_exchange',{device_secret:binding.deviceSecret,restaurant_id:binding.restaurantId,branch_id:binding.branchId,records,delivery_status:this.store.delivery.status()});
  if(error)throw Error('Cloud delivery unavailable. Check connectivity and migration 202611210001.');
  if(!Array.isArray(data)||data.length!==records.length||new Set(data.map(r=>r.eventId)).size!==data.length||data.some(r=>!records.some(p=>p.eventId===r.eventId)||!['accepted','duplicate','invalid'].includes(r.status)))throw Error('Invalid cloud acknowledgement; delivery retained');
  this.failures=0;this.retryAt=0;
  if(!this.stopped)this.store.delivery.acknowledge(data);
 }catch(e){this.retryAt=Date.now()+Math.min(30000,1000*2**Math.min(++this.failures,5));if(!this.stopped)this.store.delivery.failed(records.map(r=>r.eventId),'Cloud delivery unavailable; pending records retained. Check internet and branch delivery migration.');}finally{this.busy=false;}}
 async reconciliation(date:string){const connection=this.connection();if(!connection)throw Error('Confirmed activated branch and cloud connection required');const cloudRecords:any[]=[];let after_kind='',after_id='';for(;;){const {data,error}=await connection.cloud.rpc('hub_business_read',{device_secret:connection.binding.deviceSecret,after_kind,after_id});if(error||!Array.isArray(data))throw Error('Cloud reconciliation unavailable');cloudRecords.push(...data);if(data.length<100)break;after_kind=data.at(-1).kind;after_id=data.at(-1).id;}return {...reconcile(this.store.delivery.currentRecords(),cloudRecords,date),branchScope:JSON.parse(this.store.delivery.get('scope')),delivery:this.store.delivery.status()};}
 async close(){this.stopped=true;while(this.busy)await new Promise(resolve=>setTimeout(resolve,20));}
}



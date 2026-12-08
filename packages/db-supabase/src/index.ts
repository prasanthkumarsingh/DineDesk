import {createClient,type SupabaseClient} from '@supabase/supabase-js';
import {commandSchema,type State,type Command} from '../../contracts/src/index';
export const cloudClient=(url:string,anonKey:string)=>createClient(url,anonKey);
export interface SyncAdapter {
 push(state:State,cursor:string|null):Promise<{acknowledgedIds:string[];cursor:string}>;
 requests?(state:State):Promise<{command:Command;actor:string}[]>;
 resolveRequest?(id:string,error?:string):Promise<void>;
}
// Hub-only adapter. Credentials stay in the hub process, never in VITE_* variables.
export class SupabaseEventAdapter implements SyncAdapter {
 constructor(private client:SupabaseClient){}
 async push(state:State,cursor:string|null){
  const events=state.outbox.map(o=>({id:o.id,tenant_id:state.tenantId,outlet_id:state.outletId,payload:state.events.find(e=>e.id===o.eventId)}));
  const {error}=await this.client.rpc('accept_hub_events',{batch:events});if(error)throw error;
  const snapshot={...state,events:[],outbox:[],commands:{},availability:[],availabilityAudit:[],jobs:[]};
  const {error:snapshotError}=await this.client.rpc('accept_report_snapshot',{snapshot,pending_count:0});if(snapshotError)throw snapshotError;
  return {acknowledgedIds:events.map(e=>e.id),cursor:events.at(-1)?.id||cursor||''};
 }
 async requests(state:State){
  const {data,error}=await this.client.from('menu_availability_requests').select('*').eq('tenant_id',state.tenantId).eq('outlet_id',state.outletId).eq('status','pending').order('created_at').limit(50);if(error)throw error;
  const requests:{command:Command;actor:string}[]=[];
  for(const row of data||[]){const parsed=commandSchema.safeParse(row.command);if(!parsed.success||!['availability','availabilityRetry'].includes(parsed.data.type)||parsed.data.id!==row.id||parsed.data.payload.tenantId!==state.tenantId||parsed.data.payload.outletId!==state.outletId){await this.resolveRequest(row.id,'Invalid availability request');continue;}
   const {data:membership,error:memberError}=await this.client.from('tenant_members').select('permissions').eq('tenant_id',state.tenantId).eq('user_id',row.actor).maybeSingle();if(memberError)throw memberError;if(!membership?.permissions?.includes('menu-availability')){await this.resolveRequest(row.id,'Menu-availability permission revoked');continue;}
   requests.push({command:parsed.data,actor:String(row.actor)});
  }
  return requests;
 }
 async resolveRequest(id:string,error?:string){const {error:failure}=await this.client.from('menu_availability_requests').update({status:error?'failed':'accepted',error:error??null,resolved_at:new Date().toISOString()}).eq('id',id);if(failure)throw failure;}
}

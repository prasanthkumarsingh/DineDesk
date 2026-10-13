import {createClient,type SupabaseClient} from '@supabase/supabase-js';
import type {State} from '../../contracts/src/index';
export const cloudClient=(url:string,anonKey:string)=>createClient(url,anonKey);
// Delivery boundary only. Automatic bidirectional synchronization is deliberately disabled.
// Keep outbox queued until server acknowledgement and cursor persistence are implemented.
export interface SyncAdapter {push(state:State,cursor:string|null):Promise<{acknowledgedIds:string[];cursor:string}>}
export class SupabaseEventAdapter implements SyncAdapter {constructor(private client:SupabaseClient){}async push(state:State,cursor:string|null){const events=state.outbox.map(o=>({id:o.id,tenant_id:state.tenantId,outlet_id:state.outletId,payload:state.events.find(e=>e.id===o.eventId)}));const {error}=await this.client.from('outlet_events').upsert(events,{onConflict:'tenant_id,id'});if(error)throw error;return {acknowledgedIds:events.map(e=>e.id),cursor:events.at(-1)?.id||cursor||''};}}

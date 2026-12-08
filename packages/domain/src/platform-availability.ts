import type {Availability} from '../../contracts/src/index';
export interface PlatformAvailabilityAdapter {
 channel:'Swiggy'|'Zomato';
 // Approved adapters must fence provider writes by revision, including delayed requests.
 versionFenced:true;
 setAvailability(input:{tenantId:string;outletId:string;itemId:string;enabled:boolean;revision:number;idempotencyKey:string}):Promise<{acknowledged:boolean;reference?:string}>;
}
export const platformKey=(a:Availability)=>`${a.tenant_id}:${a.outlet_id}:${a.menu_item_id}:${a.channel}:${a.revision}`;

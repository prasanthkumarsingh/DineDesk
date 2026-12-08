import {salesChannels,type State,type SalesChannel,type Availability,type Order} from '../../contracts/src/index';

export function availabilityRows(s:Pick<State,'tenantId'|'outletId'|'availability'>,itemId:string):Availability[]{
 return salesChannels.map(channel=>s.availability?.find(a=>a.tenant_id===s.tenantId&&a.outlet_id===s.outletId&&a.menu_item_id===itemId&&a.channel===channel)??{
  tenant_id:s.tenantId,outlet_id:s.outletId,menu_item_id:itemId,channel,is_enabled:true,revision:0,updated_at:new Date(0).toISOString(),updated_by:'migration',external_status:'Not connected',external_attempts:0
 });
}
export function availabilitySummary(rows:Availability[]){const enabled=rows.filter(r=>r.is_enabled).length;return enabled===rows.length?'Available everywhere':enabled===0?'Unavailable everywhere':'Mixed availability';}
export function itemAvailable(s:Pick<State,'tenantId'|'outletId'|'availability'|'menu'>,itemId:string,channel:SalesChannel){return !!s.menu.find(m=>m.id===itemId&&m.active&&!m.archived)&&availabilityRows(s,itemId).find(r=>r.channel===channel)!.is_enabled;}
// Sent quantities are accepted kitchen work. Only new quantities/preparation are revalidated.
export function unavailableDraftItems(s:State,o:Order){return o.lines.filter(l=>l.qty>0&&(l.qty>l.sent||(l.sent>0&&(l.modifier!==l.sentModifier||l.note!==l.sentNote)))&&!itemAvailable(s,l.menuId,o.mode));}
export function initializeAvailability(s:State){s.availability??=[];s.availabilityAudit??=[];for(const item of s.menu)for(const row of availabilityRows(s,item.id))if(!s.availability.some(a=>a.tenant_id===row.tenant_id&&a.outlet_id===row.outlet_id&&a.menu_item_id===row.menu_item_id&&a.channel===row.channel))s.availability.push(row);return s;}


export function archiveMenuItem(s:State,id:string,time:string,actor:string){
 const item=s.menu.find(row=>row.id===id);
 if(!item||item.archived&&!item.active&&!s.availability?.some(row=>row.menu_item_id===id&&(row.is_enabled||row.available_at)))return;
 item.archived=true;item.active=false;
 for(const row of s.availability||[]){
  if(row.menu_item_id!==id)continue;
  Object.assign(row,{is_enabled:false,available_at:undefined,resume_command_id:undefined,revision:s.revision+1,
   updated_at:time,updated_by:actor,external_next_attempt:time,external_attempts:0,external_error:undefined,
   external_status:row.external_status==='Not connected'?'Not connected':['Swiggy','Zomato'].includes(row.channel)?'Pending sync':'Not connected'});
 }
}

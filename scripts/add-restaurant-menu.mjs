import {readFileSync,mkdirSync,writeFileSync} from 'node:fs';
import {homedir} from 'node:os';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';

const catalog=JSON.parse(readFileSync(new URL('../data/restaurant-menu-30.json',import.meta.url),'utf8'));
if(catalog.length!==30||new Set(catalog.map(i=>i.id)).size!==30)throw Error('Expected exactly 30 unique menu items');
for(const item of catalog){
 if(!Number.isSafeInteger(item.price)||item.price<=0||!item.variants.length||!item.variants.every(v=>Number.isSafeInteger(v.extra)&&v.extra>=0)||!item.modifiers.every(v=>Number.isSafeInteger(v.extra)&&v.extra>=0))throw Error(`Invalid menu amounts/options: ${item.name}`);
}
const dataDirectory=process.env.HUB_DATA_DIR||path.join(process.env.LOCALAPPDATA||path.join(homedir(),'.local','share'),'DineDesk','hub');
const token=process.env.HUB_TOKEN||readFileSync(path.join(dataDirectory,'admin-token'),'utf8').trim();
const base=new URL(process.env.HUB_ADMIN_URL||'http://127.0.0.1:4310');
if(base.protocol!=='https:'&&!(base.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(base.hostname)))throw Error('Remote hub administrator connections require HTTPS');
let session='';
async function request(route,body){
 const response=await fetch(new URL(route,base),{method:body===undefined?'GET':'POST',headers:{authorization:`Bearer ${token}`,'content-type':'application/json','x-staff-session':session},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(15000)});
 const data=await response.json();if(!response.ok)throw Object.assign(Error(data.error||`Hub request failed: ${response.status}`),{status:response.status});return data;
}
function commandId(scope,item){const hex=createHash('sha256').update(`restaurant-menu-30-v1:${scope}:${item.id}`).digest('hex');return `${hex.slice(0,8)}-${hex.slice(8,12)}-4${hex.slice(13,16)}-a${hex.slice(17,20)}-${hex.slice(20,32)}`;}
try{
 const initial=await request('/v1/state');
 const pending=catalog.filter(item=>!initial.menu.some(existing=>existing.id===item.id));
 for(const item of pending)if(initial.menu.some(existing=>existing.name.toLowerCase()===item.name.toLowerCase()))throw Error(`Existing item with another ID: ${item.name}. Retaining it without creating a duplicate.`);
 if(process.argv.includes('--dry-run')){console.log(JSON.stringify({restaurant:initial.settings.restaurant,toAdd:pending.length,alreadyPresent:30-pending.length,categories:[...new Set(catalog.map(i=>i.category))]},null,2));}
 else{
  session=(await request('/v1/staff/login',{staff:'Manager',pin:process.env.HUB_MANAGER_PIN||'2468'})).session;
  if(pending.length){
   const backups=new URL('../artifacts/menu-backups/',import.meta.url);mkdirSync(backups,{recursive:true});
   const filename=`before-menu-${new Date().toISOString().replace(/[:.]/g,'-')}.json`;
   writeFileSync(new URL(filename,backups),JSON.stringify({format:'dinedesk-business-v1',identity:randomUUID(),exportedAt:new Date().toISOString(),state:initial},null,2),{flag:'wx'});
   console.log(`Preserved business snapshot: artifacts/menu-backups/${filename}`);
  }
  let added=0;
  for(const item of pending){
   for(let attempt=0;attempt<5;attempt++){
    const current=await request('/v1/state');
    if(current.tenantId!==initial.tenantId||current.outletId!==initial.outletId)throw Error('Hub outlet changed; refusing to continue');
    if(current.menu.some(existing=>existing.id===item.id))break;
    if(current.menu.some(existing=>existing.name.toLowerCase()===item.name.toLowerCase()))throw Error(`Menu changed: ${item.name} already exists under another ID`);
    try{await request('/v1/commands',{id:commandId(`${current.tenantId}:${current.outletId}`,item),revision:current.revision,type:'menu',payload:{create:item}});added++;break;}
    catch(error){if(error.status===409&&attempt<4)continue;throw error;}
   }
  }
  const final=await request('/v1/state');
  for(const item of catalog){
   const saved=final.menu.find(m=>m.id===item.id);if(!saved)throw Error(`Verification failed: ${item.name} missing`);
   if(pending.some(m=>m.id===item.id)&&JSON.stringify(saved)!==JSON.stringify(item))throw Error(`Verification failed: details differ for ${item.name}`);
   if(!final.availability?.some(a=>a.menu_item_id===item.id&&a.channel==='Dine-in'))throw Error(`Missing Dine-in availability: ${item.name}`);
  }
  console.log(JSON.stringify({restaurant:final.settings.restaurant,added,alreadyPresent:30-pending.length,totalMenuItems:final.menu.length,categories:Object.fromEntries([...new Set(catalog.map(m=>m.category))].map(category=>[category,catalog.filter(m=>m.category===category).length])),activeNewItems:catalog.filter(m=>final.menu.find(i=>i.id===m.id)?.active).length,availabilityRows:final.availability.filter(a=>catalog.some(m=>m.id===a.menu_item_id)).length,orders:final.orders.length,invoices:final.invoices.length,verified:true},null,2));
 }
}finally{if(session)await request('/v1/staff/logout',{});}

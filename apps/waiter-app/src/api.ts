import * as SecureStore from 'expo-secure-store';
import * as Crypto from 'expo-crypto';
import type {DeviceCredentials,WaiterLogin,WaiterCommand,WaiterResult,WaiterSnapshot} from '../../../packages/contracts/src/waiter';
import {enrollmentSchema} from '../../../packages/contracts/src/waiter';
import {get,put,commitDemo} from './storage';
import {jsonRequest} from './http';

import {HubError} from './errors';
export {HubError} from './errors';
export interface Adapter {directory?():Promise<import('../../../packages/contracts/src/index').StaffDirectoryEntry[]>;requestApproval?(command:import('../../../packages/contracts/src/index').Command):Promise<unknown>;executeApprovals?():Promise<unknown>;state():Promise<WaiterSnapshot>;login(staff:string,pin:string):Promise<WaiterLogin>;logout():Promise<void>;submit(c:WaiterCommand):Promise<WaiterResult>;result(id:string):Promise<WaiterResult|undefined>;cancel(id:string):Promise<{status:'accepted';result:WaiterResult}|{status:'cancelled'}>;subscribe(refresh:()=>void):()=>void}
export const credentialKey='dinedesk-device-v1';
export const staffKey='dinedesk-staff-v1';
export async function testConnection(value:string){
 const u=new URL(value);if(u.protocol!=='https:'||u.username||u.password||u.search||u.hash||u.pathname!=='/')throw Error('Enter an HTTPS origin, for example https://pos.restaurant.lan:4310');
 if(['localhost','127.0.0.1','[::1]'].includes(u.hostname))throw Error('Use the POS computer LAN address or DNS name. localhost points to this phone.');
 const {response,data}=await jsonRequest(u.origin+'/health');if(!response.ok||data.service!=='outlet-hub')throw Error('Address reached, but it is not a healthy DineDesk hub');return 'Hub reachable over trusted HTTPS. Ready to pair.';
}
export async function pair(value:unknown):Promise<DeviceCredentials>{const e=enrollmentSchema.parse(value),u=new URL(e.address);if(['localhost','127.0.0.1','[::1]'].includes(u.hostname))throw new Error('Use the POS computer LAN address, not localhost');if(u.username||u.password||u.search||u.hash)throw new Error('Use an HTTPS hub origin without credentials or query parameters');const address=u.origin;const {response,data}=await jsonRequest(address+'/v1/enrollment/redeem',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({token:e.token})},e.certificate?{address,certificate:e.certificate}:undefined);if(!response.ok)throw new Error(data.error||'Pairing failed');const credentials={...data,address,...(e.certificate?{certificate:e.certificate}:{})} as DeviceCredentials;await SecureStore.setItemAsync(credentialKey,JSON.stringify(credentials));return credentials;}
export function hubAdapter(device:DeviceCredentials,staff?:WaiterLogin):Adapter {
 if(new URL(device.address).protocol!=='https:')throw new Error('Restaurant API requires HTTPS');
 async function request<T>(path:string,body?:unknown):Promise<T>{const {response,data}=await jsonRequest(device.address+'/v1/waiter/'+path,{method:body===undefined?'GET':'POST',headers:{authorization:`Bearer ${device.token}`,'x-staff-session':staff?.session||'','content-type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)},device.certificate?{address:device.address,certificate:device.certificate}:undefined);if(!response.ok)throw new HubError(data.error||'Hub request failed',response.status);return data;}
 return {directory:()=>request('directory'),requestApproval:command=>request('approvals',command),executeApprovals:()=>request('approvals/execute',{}),state:()=>request('state'),login:(staff,pin)=>request('login',{staff,pin}),logout:()=>request('logout',{}),submit:c=>request('commands',c),cancel:id=>request('commands/'+id+'/cancel',{}),result:async id=>{try{return await request('commands/'+id);}catch(e){if(e instanceof HubError&&e.status===404)return undefined;throw e;}},subscribe:refresh=>{
  if(device.certificate)return ()=>{}; // Pinned local HTTPS uses authoritative six-second cursor recovery polling.
  let stopped=false,ws:WebSocket|undefined,retry:ReturnType<typeof setTimeout>;
  const connect=async()=>{try{const {ticket}=await request<{ticket:string}>('update-ticket',{});if(stopped)return;ws=new WebSocket(device.address.replace(/^https:/,'wss:')+'/v1/waiter/updates?ticket='+encodeURIComponent(ticket));ws.onmessage=()=>refresh();ws.onerror=()=>ws?.close();ws.onclose=()=>{if(!stopped)retry=setTimeout(()=>void connect(),3000);};}catch{if(!stopped)retry=setTimeout(()=>void connect(),5000);}};
  void connect();return()=>{stopped=true;clearTimeout(retry);ws?.close();};
 }};
}
export async function demoAdapter():Promise<Adapter>{
 // Same domain and allocations as POS; isolated fictional state, never a live KDS.
 if(typeof globalThis.structuredClone!=='function')globalThis.structuredClone=<T,>(v:T)=>JSON.parse(JSON.stringify(v));
 const {seed}=await import('../../../packages/domain/src/seed');const {applyWaiter,waiterSnapshot}=await import('../../../packages/domain/src/waiter');
 let state=await get<ReturnType<typeof seed>>('demo-state');if(!state){state=seed();state.orders=state.orders.filter(o=>o.table!=='T05');state.shifts.push({id:'demo-shift',opened:new Date().toISOString(),opening:0,movements:[],sync:'queued'});await put('demo-state',state);}
 let who:WaiterLogin={actor:'Meera',permissions:['waiter','serve','kot-send','draft-edit','kds-simulate'],session:'demo',demo:true};
 return {directory:async()=>['Meera','Arjun','Manager'].map(id=>({id,name:id,role:id==='Manager'?'Manager':'Waiter',code:id})),state:async()=>({...waiterSnapshot(state!),demoAuth:true}),login:async(staff,pin)=>{if(!['Meera','Arjun','Manager'].includes(staff)||pin!==(staff==='Manager'?'2468':'1234'))throw new Error('Incorrect demo PIN');who={actor:staff,permissions:['waiter','serve','kot-send','draft-edit','kds-simulate',...(staff==='Manager'?['bill-ack']:[])],session:'demo',demo:true};return who;},logout:async()=>{},cancel:async id=>{const result=await get<WaiterResult>('demo-result:'+id);if(result)return {status:'accepted',result};await put('demo-cancel:'+id,true);return {status:'cancelled'};},result:id=>get<WaiterResult>('demo-result:'+id),submit:async c=>{if(await get<boolean>('demo-cancel:'+c.id))throw new HubError('Command cancelled before acceptance',409);const old=await get<WaiterResult>('demo-result:'+c.id);if(old)return old;const next=applyWaiter(state!,c,who,'demo-device',Crypto.randomUUID);await commitDemo(next.state,c.id,next.result);state=next.state;return next.result;},subscribe:()=>()=>{}};
}




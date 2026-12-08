import type {PosActivationRequest, PosActivationStatus, PosPreview} from '../../../packages/contracts/src/pos-activation';
import {openDB} from 'idb';
import type {Command,State,StorageAdapter,StaffSession,StaffDirectoryEntry} from '../../../packages/contracts/src/index';
declare global {interface Window {dinedesk?:{staffDirectory:()=>Promise<StaffDirectoryEntry[]>;staffControl:(path:string,body?:unknown)=>Promise<any>;activation:(input?:PosActivationRequest)=>Promise<PosActivationStatus | PosPreview>;printers:()=>Promise<import('../../../packages/printer-adapters/src/windows').QueueInfo>;hubStatus:()=>Promise<{ok:boolean;address:string;version?:string;printing?:string;error?:string}>;setupPairing:()=>Promise<import('../../../packages/contracts/src/waiter').PairingDisplay>;pairing:(create:boolean)=>Promise<import('../../../packages/contracts/src/waiter').PairingDisplay>;importBusiness:(envelope:unknown,dryRun:boolean)=>Promise<unknown>;reports:(query:unknown)=>Promise<ReturnType<typeof import('../../../packages/domain/src/reports').buildReports>>;getSession:()=>Promise<StaffSession|undefined>;signOut:()=>Promise<void>;signIn:(staff:string,pin:string)=>Promise<StaffSession>;read:()=>Promise<State>;execute:(c:Command)=>Promise<State>}}}
export const browserActivation=():Promise<PosActivationStatus>=>hubRequest('/v1/activation');
export const staffDirectory=():Promise<StaffDirectoryEntry[]>=>window.dinedesk?window.dinedesk.staffDirectory():hubRequest('/v1/staff/directory');
export function hubMessage(error:unknown){
 const message=error instanceof Error?error.message:'The local hub is unavailable.';
 return message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '').replace(/^(?:TypeError: )?fetch failed$/,'Cannot reach the local hub. Check the connection and retry.');
}
const database=()=>openDB('dinedesk-demo',1,{upgrade(db){db.createObjectStore('state');}});
const browserHub:StorageAdapter={
 async getSession(){return (await hubRequest('/v1/staff/session'))??undefined;},
 async signIn(staff,pin){const identity=await hubRequest('/v1/staff/login',{staff,pin});sessionStorage.setItem('dinedesk-hub-session',identity.session);return {actor:identity.actor,name:identity.name,role:identity.role,policyVersion:identity.policyVersion,permissions:identity.permissions};},
 async signOut(){const pending=hubRequest('/v1/staff/logout',{});sessionStorage.removeItem('dinedesk-hub-session');await pending;},
 read:()=>hubRequest('/v1/state'),execute:c=>hubRequest('/v1/commands',c)
};
async function hubRequest(path:string,body?:unknown){const response=await fetch('/__hub'+path,{method:body?'POST':'GET',headers:{'content-type':'application/json','x-staff-session':sessionStorage.getItem('dinedesk-hub-session')||''},body:body?JSON.stringify(body):undefined});if(!response.headers.get('content-type')?.includes('application/json'))throw new Error('Local hub not running. Start pnpm dev or use the desktop POS.');const data=await response.json();if(!response.ok)throw new Error(data.error||'Local hub unavailable');return data;}
export const storage:StorageAdapter=window.dinedesk?{getSession:()=>window.dinedesk!.getSession?.()??Promise.resolve(undefined),signOut:()=>window.dinedesk!.signOut(),signIn:(staff,pin)=>window.dinedesk!.signIn(staff,pin),read:()=>window.dinedesk!.read(),execute:c=>window.dinedesk!.execute(c)}:browserHub;
export const importBusiness=(envelope:unknown,dryRun:boolean)=>window.dinedesk?window.dinedesk.importBusiness(envelope,dryRun):hubRequest('/v1/import',{envelope,dryRun});
export async function legacyExport(){
 const db=await database();const state=await db.get('state','current');db.close();
 const keys=Object.keys(localStorage);const local=Object.fromEntries(keys.map(key=>[key,localStorage.getItem(key)]));
 return {format:'dinedesk-legacy-backup-v1',exportedAt:new Date().toISOString(),indexedDB:{database:'dinedesk-demo',store:'state',key:'current',state:state??null},localStorage:local};
}

export async function localReport(query:{from:string;to:string;group:'day'|'month';exporting?:boolean}){return window.dinedesk?window.dinedesk.reports(query):hubRequest('/v1/reports',query);}

export const waiterPairing=(create=false):Promise<import('../../../packages/contracts/src/waiter').PairingDisplay>=>window.dinedesk?window.dinedesk.pairing(create):hubRequest('/v1/pairing',create?{}:undefined);


export const setupWaiterPairing=():Promise<import('../../../packages/contracts/src/waiter').PairingDisplay>=>window.dinedesk?window.dinedesk.setupPairing():hubRequest('/v1/pairing/setup',{});

export const printerQueues=()=>window.dinedesk?window.dinedesk.printers():hubRequest('/v1/printers');

export async function staffControl(path:string,body?:unknown){if(window.dinedesk)return window.dinedesk.staffControl(path,body);const result=await hubRequest(path,body);if(path==='/v1/owner/authorize'||path==='/v1/owner/login')sessionStorage.setItem('dinedesk-hub-session',result.session);return result;}

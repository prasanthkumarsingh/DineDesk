import React,{createContext,useContext,useEffect,useRef,useState} from 'react';
import {AppState,Vibration} from 'react-native';
import NetInfo from '@react-native-community/netinfo';
import * as SecureStore from 'expo-secure-store';
import * as Crypto from 'expo-crypto';
import {QueryClient,QueryClientProvider,useQuery} from '@tanstack/react-query';
import type {DeviceCredentials,WaiterCommand,WaiterLogin,WaiterSnapshot} from '../../../packages/contracts/src/waiter';
import {hubAdapter,demoAdapter,credentialKey,staffKey,HubError,type Adapter} from './api';
import {enqueue,get,queue,saveSnapshot,type QueueEntry} from './storage';
import {syncQueue} from './sync';

const client=new QueryClient({defaultOptions:{queries:{retry:false,networkMode:'always'},mutations:{networkMode:'always'}}});
interface Model {device?:DeviceCredentials;staff?:WaiterLogin;api?:Adapter;scope:string;state?:WaiterSnapshot;loading:boolean;restored:boolean;reachable:boolean;internet:boolean|null;entries:QueueEntry[];version:number;error:string;busy:boolean;setDevice:(d:DeviceCredentials)=>void;demo:()=>Promise<void>;login:(name:string,pin:string)=>Promise<void>;logout:()=>Promise<void>;refresh:()=>Promise<void>;send:(type:WaiterCommand['type'],payload:WaiterCommand['payload'])=>Promise<QueueEntry|undefined>}
const Context=createContext<Model>(null!);
export const useWaiter=()=>useContext(Context);
function Controller({children}:{children:React.ReactNode}){
 const [device,setDevice]=useState<DeviceCredentials>(),[staff,setStaff]=useState<WaiterLogin>(),[api,setApi]=useState<Adapter>(),[restored,setRestored]=useState(false),[reachable,setReachable]=useState(false),[internet,setInternet]=useState<boolean|null>(null),[entries,setEntries]=useState<QueueEntry[]>([]),[version,setVersion]=useState(0),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const lock=useRef(false),refreshLock=useRef(false),active=useRef(true),seenReady=useRef(new Set<string>());
 const scope=device&&staff?`${device.deviceId}:${device.tenantId}:${device.outletId}:${staff.actor}`:'';
 useEffect(()=>{void (async()=>{try{const d=await SecureStore.getItemAsync(credentialKey),s=await SecureStore.getItemAsync(staffKey);if(d)setDevice(JSON.parse(d));if(s)setStaff(JSON.parse(s));}finally{setRestored(true);}})();return NetInfo.addEventListener(s=>setInternet(s.isInternetReachable));},[]);
 useEffect(()=>{let alive=true;setApi(undefined);if(device)void (async()=>{const next=device.address==='demo'?await demoAdapter():hubAdapter(device,staff);if(device.address==='demo'&&staff)await next.login(staff.actor,staff.actor==='Manager'?'2468':'1234');const cached=scope?await get<WaiterSnapshot>('snapshot:'+scope):undefined;if(!alive)return;if(cached)client.setQueryData(['restaurant',scope],cached);setApi(next);})();return()=>{alive=false;};},[device,staff,scope]);
 const query=useQuery({queryKey:['restaurant',scope],enabled:!!api&&!!staff,queryFn:async()=>{try{const s=await api!.state();await saveSnapshot(scope,s);setReachable(true);return s;}catch(e){setReachable(false);throw e;}},refetchOnWindowFocus:false});
 useEffect(()=>{if(query.error instanceof HubError&&[401,403].includes(query.error.status))void logout();},[query.error]);
 async function refresh(){if(!api||!staff||!scope||refreshLock.current)return;refreshLock.current=true;try{await query.refetch();await syncQueue(scope,api);setEntries(await queue(scope));setVersion(v=>v+1);await query.refetch();}finally{refreshLock.current=false;}}
 useEffect(()=>{if(!api||!staff)return;const timer=setInterval(()=>{if(active.current)void refresh();},6000);const unsubscribe=api.subscribe(()=>void query.refetch());const sub=AppState.addEventListener('change',s=>{active.current=s==='active';if(active.current)void refresh();});void refresh();return()=>{clearInterval(timer);unsubscribe();sub.remove();};},[api,scope]);
 useEffect(()=>{for(const p of query.data?.preparation||[]){if(p.status==='Ready'&&!seenReady.current.has(p.ticketId)){seenReady.current.add(p.ticketId);if(active.current)Vibration.vibrate([0,250,120,250]);}}},[query.data]);
 useEffect(()=>{const identity=query.data?.effectiveIdentity;if(!identity)return;setStaff(previous=>{if(!previous)return previous;const next={...previous,...identity};return JSON.stringify(next)===JSON.stringify(previous)?previous:next;});},[query.data?.effectiveIdentity]);
 async function login(name:string,pin:string){if(!api)return;const session=await api.login(name,pin);await SecureStore.setItemAsync(staffKey,JSON.stringify(session));setStaff(session);setError('');}
 async function logout(){try{await api?.logout();}catch{/* Clear local credentials even when the hub cannot be reached. */}finally{await SecureStore.deleteItemAsync(staffKey);setStaff(undefined);setApi(undefined);client.clear();setEntries([]);setReachable(false);}}
 async function demo(){await SecureStore.deleteItemAsync(staffKey);setStaff(undefined);const d={address:'demo',deviceId:'demo-device',tenantId:'11111111-1111-4111-8111-111111111111',outletId:'22222222-2222-4222-8222-222222222222',token:'demo'};await SecureStore.setItemAsync(credentialKey,JSON.stringify(d));setDevice(d);}
 async function send(type:WaiterCommand['type'],payload:WaiterCommand['payload']){if(lock.current||!query.data||!api||!scope)return;lock.current=true;setBusy(true);setError('');try{if(type==='waiterSubmit'&&query.data.effectiveIdentity&&!query.data.effectiveIdentity.permissions.includes('kot-send'))throw Error('KOT send permission revoked. Your draft is retained.');const s=query.data,c:WaiterCommand={id:Crypto.randomUUID(),revision:s.revision,tenantId:s.tenantId,outletId:s.outletId,type,payload};const entry=await enqueue(scope,c);await refresh();return (await queue(scope)).find(e=>e.id===entry.id);}catch(e){setError(e instanceof Error?e.message:'Unable to save command');throw e;}finally{lock.current=false;setBusy(false);}}
 return <Context.Provider value={{device,staff,api,scope,state:query.data,loading:query.isPending,restored,reachable,internet,entries,version,error:error||(query.error instanceof Error?query.error.message:''),busy,setDevice,demo,login,logout,refresh,send}}>{children}</Context.Provider>;
}
export function Provider({children}:{children:React.ReactNode}){return <QueryClientProvider client={client}><Controller>{children}</Controller></QueryClientProvider>;}

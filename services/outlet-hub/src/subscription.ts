import {z} from 'zod';
import type {FastifyInstance} from 'fastify';
import type {SQLiteStore} from '../../../packages/db-sqlite/src/index';
import type {ActivationOptions} from './activation';
import {posSetupRpc} from './pos-setup-rpc';

const snapshot = z.object({
 restaurantId:z.uuid(), checkedAt:z.iso.datetime({offset:true}),
 endsOn:z.iso.date().nullish(),
 status:z.enum(['active','inactive','expired','stopped']), expiresAt:z.iso.datetime({offset:true}).nullable()
}).refine(s=>s.status==='stopped' || (s.status==='active' ? !!s.expiresAt && Date.parse(s.expiresAt)>Date.parse(s.checkedAt) : s.expiresAt===null));
const cached = z.object({deviceSecret:z.string(), value:snapshot});
const messages = {
 stopped:'Your subscription has been stopped. Please contact customer care.',
 expired:'Your subscription has expired. Please contact customer care. Connect to the internet after renewal.',
 inactive:'No active subscription. Please contact customer care to activate your subscription.',
 unknown:'Unable to verify your subscription. If your connection is working, contact DineDesk support.',
 clock:'Check the date and time on this PC and reconnect to verify your subscription.'
};

export function subscriptionGate(app:FastifyInstance,store:SQLiteStore,options:ActivationOptions,logout:()=>void){
 const db=store.db;
 db.exec('CREATE TABLE IF NOT EXISTS pos_subscription (id INTEGER PRIMARY KEY CHECK(id=1), sealed TEXT, last_seen INTEGER NOT NULL)');
 const save=db.prepare('INSERT OR REPLACE INTO pos_subscription VALUES(1,?,?)');
 let device:string|undefined, restaurant:string|undefined, value:z.infer<typeof snapshot>|undefined;
 let persisted=0, lastSeen=0, busy=false, stopped=false, offline=false;
 let previous:string|undefined;
 function check(){
  if(!device)return;
  const now=Date.now();
  let state:'active'|keyof typeof messages='active';
  if(!value)state='unknown';
  else if(value.status!=='active')state=value.status;
  else if(Math.max(now,lastSeen)>=Date.parse(value.expiresAt!))state='expired';
  else if(now+60000<lastSeen)state='clock';
  if(state!=='active')logout();
  if(value?.status==='active' && now>persisted && (now-persisted>=60000 || state==='expired' && previous!=='expired')){
   lastSeen=Math.max(lastSeen,now);
   try{
    db.prepare('UPDATE pos_subscription SET last_seen=? WHERE id=1').run(now);
    persisted=now;
   }catch{
    value=undefined;state='unknown';logout();
    app.log.error({restaurant},'Unable to persist subscription clock');
   }
  }
  if(state!==previous){
   app.log.info({restaurant,state,expiresAt:value?.expiresAt},'POS subscription access changed');
   previous=state;
  }
  return state==='active'?undefined:messages[state];
 }
 async function refresh(){
  if(!device||busy||stopped)return;
  busy=true;
  try{
   const response=await posSetupRpc(options,'pos_subscription_status',{device_secret:device});
   if(!response.ok){
    if(!offline)app.log.warn({restaurant,httpStatus:response.status},'Subscription RPC failed');
    throw Error();
   }
   const data=await response.json();
   if(stopped)return;
   check(); // Expire old sessions even when a renewal arrives just after midnight.
   if(data?.status==='unbound'){
    value=undefined;
    save.run(null,0);
   }else{
    const next=snapshot.parse(data);
    if(next.restaurantId!==restaurant)throw Error();
    const server=Date.parse(next.checkedAt);
    if(!value || next.status!==value.status || next.expiresAt!==value.expiresAt || next.endsOn!==value.endsOn || previous==='clock' || previous==='expired' && next.status==='active'){
     const sealed=options.protect(JSON.stringify({deviceSecret:device,value:next}));
     save.run(sealed,server);
     persisted=lastSeen=server;
    }
    value=next;
    lastSeen=Math.max(lastSeen,server);
   }
   if(offline)app.log.info({restaurant},'Subscription service reconnected');
   offline=false;
  }catch{
   if(!offline&&!stopped)app.log.warn({restaurant},'Subscription check unavailable. Only previously verified coverage can be used.');
   offline=true;
  }finally{busy=false;if(!stopped)check();}
 }
 function bind(restaurantId:string,secret:string){
  restaurant=restaurantId;device=secret;
  const row=db.prepare('SELECT sealed,last_seen FROM pos_subscription WHERE id=1').get();
  if(row?.sealed)try{
   const saved=cached.parse(JSON.parse(options.protect(String(row.sealed),true)));
   if(saved.deviceSecret===secret&&saved.value.restaurantId===restaurant){
    value=saved.value;persisted=Number(row.last_seen);lastSeen=Math.max(Number(row.last_seen),Date.parse(value.checkedAt));
   }
  }catch{app.log.warn({restaurant},'Subscription cache unreadable. Online verification required.');}
  check();
  return refresh();
 }
 const poll=setInterval(()=>void refresh(),30000);
 const expiry=setInterval(check,1000);
 app.addHook('onClose',async()=>{stopped=true;clearInterval(poll);clearInterval(expiry);});
 function endsOn(){
  // Older cached snapshots contain the exclusive instant at midnight IST.
  if(value?.endsOn)return value.endsOn;
  if(value?.expiresAt)return new Date(Date.parse(value.expiresAt)+19800000-1).toISOString().slice(0,10);
 }
 return {check,bind,endsOn};
}

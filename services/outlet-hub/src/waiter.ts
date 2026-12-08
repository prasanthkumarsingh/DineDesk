import {commandSchema} from '../../../packages/contracts/src/index';
import type {FastifyInstance} from 'fastify';
import websocket from '@fastify/websocket';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {z} from 'zod';
import type {SQLiteStore} from '../../../packages/db-sqlite/src/index';
import type {StaffSession} from '../../../packages/contracts/src/index';
import {waiterCommandSchema} from '../../../packages/contracts/src/waiter';
import {waiterSnapshot} from '../../../packages/domain/src/waiter';
import {pairingAddress,pairingQR} from './pairing';
import type {LocalHTTPS} from './local-https';

const hash=(v:string)=>createHash('sha256').update(v).digest('hex');
import {canUseApp,staffDirectory} from './auth';
export const demoIdentity=(staff:string):StaffSession=>({actor:staff,permissions:staff==='Manager'?['menu-availability','reports-view','reports-export','waiter','serve','kot-send','draft-edit','bill-ack','kds-simulate']:['waiter','serve','kot-send','draft-edit']});
export function registerWaiter(app:FastifyInstance,store:SQLiteStore,authenticate:(staff:string,pin:string,source:string)=>StaffSession|undefined,pairing?:{publicUrl?:string;localHTTPS?:LocalHTTPS;manager:(session:string)=>boolean}){
 app.register(websocket);
 const enrollments=new Map<string,number>();
 const logins=new Map<string,{deviceId:string;identity:StaffSession;expires:number}>();
 const sockets=new Map<string,{deviceId:string;expires:number}>();
 const connection=()=>{const local=pairing?.localHTTPS?.status();return pairingAddress(pairing?.publicUrl)?{address:pairingAddress(pairing?.publicUrl)}:local;};
 const status=()=>{const c=connection();return {ready:!!c?.address,address:c?.address,setupSupported:!!pairing?.localHTTPS,outlet:store.read().settings.restaurant,message:c?.address?'Ready. Scan with the updated waiter app on the same Wi-Fi.':'Local HTTPS has not been set up. Tap Set up & show QR to prepare a secure connection automatically.'};};
 app.post('/v1/pairing/setup',async(req,reply)=>{
  if(!pairing?.manager(String(req.headers['x-staff-session']||'')))return reply.code(403).send({error:'Sign in as Manager to connect a waiter'});
  if(!pairing.localHTTPS)return reply.code(409).send({error:'Local HTTPS setup requires a persistent standalone hub.'});
  try{await pairing.localHTTPS.prepare();return status();}catch(error){return reply.code(409).send({error:error instanceof Error?error.message:'HTTPS setup failed'});}
 });
 app.get('/v1/pairing',async(req,reply)=>{
  reply.header('cache-control','no-store');
  if(!pairing?.manager(String(req.headers['x-staff-session']||'')))return reply.code(403).send({error:'Sign in as Manager to connect a waiter'});
  return status();
 });
 app.post('/v1/pairing',async(req,reply)=>{
  if(!pairing?.manager(String(req.headers['x-staff-session']||'')))return reply.code(403).send({error:'Sign in as Manager to connect a waiter'});
  const c=connection(),address=c?.address;
  if(!address)return reply.code(409).send({error:'Tap Set up & show QR to prepare local HTTPS first.'});
  for(const [key,expires] of enrollments)if(expires<Date.now())enrollments.delete(key);
  const token=randomBytes(32).toString('hex'),expiresAt=Date.now()+120000;
  const image=await pairingQR(address,token,c&&'certificate' in c?c.certificate:undefined);
  // Only the latest QR shown by the POS can be redeemed.
  enrollments.clear();enrollments.set(hash(token),expiresAt);
  reply.header('cache-control','no-store');
  return {image,expiresAt,outlet:store.read().settings.restaurant,ready:true,address};
 });
 app.post('/v1/device-enrollments',async(req,reply)=>{if((store.policy.managed()||store.db.prepare('SELECT id FROM pos_activation WHERE id=1').get())&&!pairing?.manager(String(req.headers['x-staff-session']||'')))return reply.code(403).send({error:'Hardware permission required for device pairing'});const token=randomBytes(32).toString('hex');enrollments.set(hash(token),Date.now()+120000);return {token,expiresIn:120};});
 app.post('/v1/enrollment/redeem',async(req,reply)=>{
  const body=z.object({token:z.string().min(24)}).parse(req.body),key=hash(body.token),expires=enrollments.get(key);enrollments.delete(key);
  if(!expires||expires<Date.now())return reply.code(401).send({error:'Pairing token expired or already used'});
  const token=randomBytes(32).toString('hex'),id=randomUUID(),s=store.read();
  store.db.prepare('INSERT INTO waiter_devices VALUES (?,?,?,?)').run(hash(token),id,s.tenantId,s.outletId);
  return {token,deviceId:id,tenantId:s.tenantId,outletId:s.outletId};
 });
 app.register(async api=>{
  const devices=new Map<string,string>(); // Request identity lookup uses credentials stored durably in SQLite.
  api.addHook('onRequest',async(req,reply)=>{
   if(req.url.startsWith('/v1/waiter/updates?')){const ticket=new URL(req.url,'https://hub').searchParams.get('ticket')||'',entry=sockets.get(ticket);sockets.delete(ticket);if(!entry||entry.expires<Date.now())return reply.code(401).send({error:'Expired update ticket'});devices.set(req.id,entry.deviceId);return;}
   const value=String(req.headers.authorization||'').replace(/^Bearer /,'');
   const d=store.db.prepare('SELECT * FROM waiter_devices WHERE token_hash=?').get(hash(value)) as {id:string;tenant_id:string;outlet_id:string}|undefined,s=store.read();
   if(!d||d.tenant_id!==s.tenantId||d.outlet_id!==s.outletId)return reply.code(401).send({error:'Paired device required for this outlet'});
   devices.set(req.id,d.id);
   if(!['/v1/waiter/login','/v1/waiter/directory'].includes(req.url.split('?')[0])){
    const login=logins.get(String(req.headers['x-staff-session']||''));
    if(login){try{login.identity=store.policy.identity(login.identity);if(!canUseApp(store,login.identity,'waiter')){logins.delete(String(req.headers['x-staff-session']));return reply.code(403).send({error:'Waiter access disabled'});}}catch{return reply.code(403).send({error:'Staff access disabled'});}}
    if(!login||login.deviceId!==d.id||login.expires<Date.now())return reply.code(401).send({error:'Staff login required'});
   }
  });
  api.addHook('onResponse',async req=>{devices.delete(req.id);});
  const identity=(req:{headers:Record<string,unknown>})=>logins.get(String(req.headers['x-staff-session']))!.identity;
  api.get('/v1/waiter/directory',async(req,reply)=>{reply.header('Cache-Control','no-store');return staffDirectory(store,'waiter');});
  api.post('/v1/waiter/login',async(req,reply)=>{
   const body=z.object({staff:z.string().min(1).max(120),pin:z.string()}).parse(req.body);
   const who=authenticate(body.staff,body.pin,req.ip);if(!who||!canUseApp(store,who,'waiter'))return reply.code(401).send({error:'Incorrect staff PIN'});
   const session=randomBytes(32).toString('hex');logins.set(session,{deviceId:devices.get(req.id)!,identity:who,expires:Date.now()+12*3600000});return {...who,session,demo:false};
  });
  api.post('/v1/waiter/logout',async req=>{logins.delete(String(req.headers['x-staff-session']));return {ok:true};});
  api.get('/v1/waiter/session',async req=>identity(req));
  api.get('/v1/waiter/state',async req=>{store.resumeDue();return {...waiterSnapshot(store.read()),effectiveIdentity:identity(req),policyVersion:store.policy.snapshot()?.version||0};});
  api.get('/v1/waiter/commands/:id',async(req,reply)=>{try{return store.commandResult((req.params as {id:string}).id,devices.get(req.id)!,identity(req).actor)||reply.code(404).send({error:'Command not accepted'});}catch{return reply.code(403).send({error:'Command access denied'});}});
  api.post('/v1/waiter/approvals',async(req,reply)=>{try{const c=commandSchema.parse(req.body);if(c.type!=='cancelSent'||store.policy.action(c,store.read())!=='cancel-sent')throw Error('Only food corrections may be requested here');return store.recordApproval(()=>store.policy.request(c,store.read(),identity(req),{source:'Waiter',deviceId:devices.get(req.id)!}));}catch(e){return reply.code(403).send({error:String(e)});}});
  api.post('/v1/waiter/approvals/execute',async(req,reply)=>{try{const actor=identity(req);let count=0;for(const a of store.policy.list('staff_approvals').filter(a=>a.requester===actor.actor&&a.status==='approved')){store.execute({...a.command,revision:store.read().revision,payload:{...a.command.payload,approvalId:a.id}},actor,{source:'Waiter',deviceId:devices.get(req.id)!});count++;}return {count};}catch(e){return reply.code(403).send({error:String(e)});}});
  api.post('/v1/waiter/commands',async(req,reply)=>{try{return store.executeWaiter(waiterCommandSchema.parse(req.body),identity(req),devices.get(req.id)!);}catch(e){const error=e instanceof Error?e.message:'Invalid command';return reply.code(error.includes('Revision conflict')?409:error.includes('permission')?403:400).send({error});}});
  api.post('/v1/waiter/commands/:id/cancel',async(req,reply)=>{try{const id=z.uuid().parse((req.params as {id:string}).id);return store.cancelWaiter(id,devices.get(req.id)!,identity(req).actor);}catch{return reply.code(403).send({error:'Command cancellation denied'});}});
  api.post('/v1/waiter/update-ticket',async(req)=>{const ticket=randomBytes(32).toString('hex');sockets.set(ticket,{deviceId:devices.get(req.id)!,expires:Date.now()+30000});return {ticket};});
  api.get('/v1/waiter/updates',{websocket:true},(socket)=>{
   let revision=-1;const tick=()=>{const s=store.read();if(s.revision!==revision){revision=s.revision;socket.send(JSON.stringify({cursor:revision,refresh:true}));}};
   tick();const timer=setInterval(tick,1000);socket.on('close',()=>clearInterval(timer));socket.on('error',()=>clearInterval(timer));
   // Reauthenticate periodically; snapshot polling recovers all missed notifications.
   const expire=setTimeout(()=>socket.close(1000,'Refresh staff authorization'),60000);socket.on('close',()=>clearTimeout(expire));
  });
 });
}

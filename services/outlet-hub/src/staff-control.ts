import {setTimeout,setInterval} from 'node:timers';
import {createClient} from '@supabase/supabase-js';
import type {FastifyInstance} from 'fastify';
import type {SQLiteStore} from '../../../packages/db-sqlite/src/index';
import type {StaffSession} from '../../../packages/contracts/src/index';
import {commandSchema} from '../../../packages/contracts/src/index';
import {discountLimit} from '../../../packages/db-sqlite/src/staff-policy';
import {canUseApp,setStaffPin} from './auth';
import {ownerLogin} from './owner-login';
import type {PosActivationStatus} from '../../../packages/contracts/src/pos-activation';
import type {ActivationOptions} from './activation';
import {z} from 'zod';
import {businessSchema} from '../../../packages/contracts/src/branch-config';
import {floorCapabilities, withoutUnknownSeats} from '../../../packages/contracts/src/floor';
import {reportingBody, reportingSettings} from '../../../packages/db-sqlite/src/business-sync';
const floorSnapshot=z.object({branchId:z.string(),version:z.number().int().nonnegative(),retryCount:z.number().int().nonnegative().default(0),
 tables:z.preprocess(value=>Array.isArray(value)?value.map(withoutUnknownSeats):value,businessSchema.shape.tables.unwrap())});

export function registerStaffControl(app:FastifyInstance,store:SQLiteStore,sessions:Map<string,StaffSession>,activation?:ActivationOptions,activationStatus?:()=>PosActivationStatus){
 const owner=ownerLogin(store);
 app.get('/v1/owner/branch',async(req,reply)=>{
  reply.header('Cache-Control','no-store');
  const status=activationStatus?.();
  return status?.state==='activated'?{code:owner.code(),restaurantName:status.binding.restaurantName,branchName:status.binding.branchName}:{};
 });
 app.post('/v1/owner/login',async(req,reply)=>{
  if(activationStatus?.().state!=='activated')return reply.code(403).send({error:'Branch activation required'});
  const {branchCode,pin}=z.object({branchCode:z.string().max(32),pin:z.string().regex(/^\d{4,12}$/)}).parse(req.body);
  const actor=owner.authenticate(branchCode,pin,req.ip);
  if(!actor)return reply.code(401).send({error:'Owner sign-in failed. Check the PIN and branch access.'});
  const session=crypto.randomUUID();
  store.policy.event(crypto.randomUUID(),store.read(),'owner-pos-login',actor.actor,{});
  sessions.set(session,actor);
  return {...actor,session};
 });
 const resolve=(headers:Record<string,unknown>)=>{const actor=sessions.get(String(headers['x-staff-session']||''));if(!actor||!owner.valid(actor))throw Error('Staff login required');const current=store.policy.identity(actor);if(!current.permissions.includes('owner-verified')&&!canUseApp(store,current,'pos'))throw Error('Counter access disabled');return current;};
 app.post('/v1/owner/authorize',async(req,reply)=>{try{
  if(!activation?.url||!activation.key)throw Error('Owner authorization requires configured activated branch');
  const row=store.db.prepare('SELECT binding FROM pos_activation WHERE id=1').get() as {binding:string}|undefined;if(!row?.binding)throw Error('Branch activation required');
  const binding=JSON.parse(activation.protect(row.binding,true));
  const {authorizationCode}=z.object({authorizationCode:z.string().regex(/^[0-9a-f]{64}$/)}).parse(req.body);
  const cloud=createClient(activation.url,activation.key,{auth:{persistSession:false},global:{fetch:(input,init)=>fetch(input,{...init,signal:AbortSignal.timeout(4000)})}});
  const {data:ownerId,error}=await cloud.rpc('hub_redeem_owner_grant',{device_secret:binding.deviceSecret,authorization_code:authorizationCode});if(error||!ownerId)throw Error('Owner code is invalid, expired, used or belongs to another branch');
  store.policy.event(crypto.randomUUID(),store.read(),'owner-authorized','owner:'+ownerId,{expiresIn:900});
  const session=crypto.randomUUID(),actor={actor:'owner:'+ownerId,name:store.policy.snapshot()?.staff.find(person=>person.id==='pos-owner:'+ownerId)?.name,role:'Owner',permissions:['owner-verified','waiter','serve','billing','shift','menu-availability','bill-ack','refund-record','print-reprint','reports-view','reports-export']};sessions.set(session,actor);
  const timer=setTimeout(()=>sessions.delete(session),15*60000);(timer as unknown as NodeJS.Timeout).unref();return {...actor,session,expiresIn:900};
 }catch(e){return reply.code(403).send({error:e instanceof Error?e.message:'Owner authorization denied'});}});
 app.get('/v1/staff/control',async(req,reply)=>{try{const actor=resolve(req.headers);const grant=store.policy.grant(actor,'discount');const allowances=store.read().orders.map(o=>({orderId:o.id,remaining:grant.mode==='allowed'?Math.max(0,Math.min(o.lines.reduce((n,l)=>n+l.price*l.qty,0),discountLimit(o.lines.reduce((n,l)=>n+l.price*l.qty,0),grant.bps,grant.paise))-(o.discountPaise||0)):0}));return {allowances,policy:actor.permissions.includes('owner-verified')?store.policy.snapshot():undefined,approvals:store.policy.list('staff_approvals').filter(a=>a.requester===actor.actor||actor.permissions.includes('owner-verified')||store.policy.grant(actor,a.action).mode==='allowed'),exceptions:store.policy.grant(actor,'reports').mode==='allowed'?store.policy.list('staff_exceptions'):[]};}catch(e){return reply.code(403).send({error:String(e)});}});
 app.post('/v1/staff/reset',async(req,reply)=>{try{const actor=resolve(req.headers);if(!actor.permissions.includes('owner-verified'))throw Error('Verified owner required');const {staff,pin}=z.object({staff:z.string(),pin:z.string()}).parse(req.body);if(staff.startsWith('pos-owner:'))throw Error('Reset your personal PIN from the Owner Portal');if(!store.policy.snapshot()?.staff.some(s=>s.id===staff))throw Error('Staff not assigned');return store.recordApproval(()=>{setStaffPin(store,staff,pin);store.policy.event(crypto.randomUUID(),store.read(),'credential-reset',actor.actor,{performedBy:store.policy.auditIdentity(actor),affectedRecord:staff});return {ok:true};});}catch(e){return reply.code(403).send({error:String(e)});}});
 app.post('/v1/approvals',async(req,reply)=>{try{return store.recordApproval(()=>store.policy.request(commandSchema.parse(req.body),store.read(),resolve(req.headers)));}catch(e){return reply.code(403).send({error:String(e)});}});
 app.post('/v1/approvals/:id/execute',async(req,reply)=>{try{const actor=resolve(req.headers),a=store.policy.list('staff_approvals').find(a=>a.id===(req.params as {id:string}).id);if(!a||a.requester!==actor.actor)throw Error('Original requester required');return store.execute(a.executionCommand||{...a.command,revision:store.read().revision,payload:{...a.command.payload,approvalId:a.id}},actor);}catch(e){return reply.code(403).send({error:String(e)});}});
 app.post('/v1/approvals/:id',async(req,reply)=>{try{const {approve,ownerPin}=z.object({approve:z.boolean(),ownerPin:z.string().regex(/^\d{4,12}$/).optional()}).parse(req.body);const operator=resolve(req.headers);if(ownerPin&&activationStatus?.().state!=='activated')throw Error('Activated counter required');const approver=ownerPin?owner.authenticate(owner.code()||'',ownerPin,req.ip):operator;if(!approver)throw Error('Owner approval failed');return store.recordApproval(()=>store.policy.decide(String((req.params as {id:string}).id),approve,approver,store.read()));}catch(e){return reply.code(403).send({error:String(e)});}});
 let busy=false;
 store.db.exec('CREATE TABLE IF NOT EXISTS floor_apply_failure(id INTEGER PRIMARY KEY CHECK(id=1), version INTEGER NOT NULL, message TEXT NOT NULL)');
 store.db.exec('CREATE TABLE IF NOT EXISTS floor_retry_attempt(id INTEGER PRIMARY KEY CHECK(id=1),generation INTEGER NOT NULL)');
 const tick=async()=>{if(busy||!activation?.url||!activation.key)return;busy=true;try{
  const row=store.db.prepare('SELECT binding FROM pos_activation WHERE id=1').get() as {binding:string}|undefined;if(!row?.binding)return;
  const {deviceSecret,restaurantId,branchId}=JSON.parse(activation.protect(row.binding,true));const events=store.db.prepare('SELECT body FROM staff_exceptions WHERE id NOT IN (SELECT id FROM staff_delivery) ORDER BY rowid LIMIT 100').all().map(r=>JSON.parse(String(r.body)));
  const cloud=createClient(activation.url,activation.key,{auth:{persistSession:false},global:{fetch:(input,init)=>fetch(input,{...init,signal:AbortSignal.timeout(4000)})}});
  try{
   const local=store.read();
   const failedRetry=Number(store.db.prepare('SELECT generation FROM floor_retry_attempt WHERE id=1').get()?.generation??0);
   const floorFailure=store.db.prepare('SELECT version,message FROM floor_apply_failure WHERE id=1').get();
   const attempt=new Date().toISOString();
   const status=(error:string|null)=>store.db.prepare(
    'INSERT INTO floor_upload_status VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET attempted_at=excluded.attempted_at,error=excluded.error',
   ).run(attempt,error);
   status('Awaiting a cloud response');
   const floor=await cloud.rpc('hub_floor_exchange',{
    device_secret:deviceSecret,ack_version:store.floorVersion(),local_tables:local.tables.map(withoutUnknownSeats),
    open_tables:[...local.orders.filter(order=>order.mode==='Dine-in'&&order.status==='open').map(order=>order.table),floorCapabilities,...(failedRetry?[{failedRetry}]:[])],
    failed_version:floorFailure?.version??null,apply_error:floorFailure?.message??null,
   });
   if(floor.error){
    // Never persist PostgREST messages or payloads. They can contain request values.
    const code=/^(?:PGRST\d{3}|[0-9A-Z]{5})$/.test(floor.error.code)?' ('+floor.error.code+')':'';
    status(floor.status?'Floor upload rejected by cloud, HTTP '+floor.status+code:'Floor upload could not reach the cloud');
   }else{
    const parsed=floorSnapshot.safeParse(floor.data);
    if(!parsed.success)status('Invalid cloud floor response');
    else if(parsed.data.branchId!==branchId)status('Cloud floor belongs to a different branch');
    else{
     // The device binds the cloud branch. Historical SQLite tenant/outlet IDs
     // can legitimately differ and must stay attached to existing orders.
     const snapshot=parsed.data;
     try{
      if(floorFailure?.version===snapshot.version&&failedRetry===snapshot.retryCount){status(String(floorFailure.message));}
      else {
       store.applyFloor(snapshot.version,snapshot.tables);
       store.db.exec('DELETE FROM floor_apply_failure; DELETE FROM floor_retry_attempt');
       status(null);
      }
     }
     catch(error){
      const message=error instanceof Error&&error.message==='Close or move the open order before archiving this table'
       ?error.message:'Unable to apply floor to SQLite';
      store.db.prepare('INSERT INTO floor_apply_failure VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET version=excluded.version,message=excluded.message').run(snapshot.version,message);
      store.db.prepare('INSERT INTO floor_retry_attempt VALUES(1,?) ON CONFLICT(id) DO UPDATE SET generation=excluded.generation').run(snapshot.retryCount);
      status(message);
     }
    }
   }
  }catch{/* Retain the last applied floor while the cloud is unavailable. */}
  const ownerAccess=await cloud.rpc('hub_owner_pos_access',{device_secret:deviceSecret});
  if(!ownerAccess.error){
   if(ownerAccess.data===null){
    owner.clear();
    for(const [id,actor] of sessions)if(actor.permissions.includes('owner-verified'))sessions.delete(id);
   }
   else {
    owner.sync(ownerAccess.data,{restaurantId,branchId});
    for(const [id,actor] of sessions)if(!owner.valid(actor)||!owner.temporaryGrantValid(actor))sessions.delete(id);
   }
  }
  const {data,error}=await cloud.rpc('hub_staff_exchange',{device_secret:deviceSecret,ack_version:store.policy.snapshot()?.version||0,events});if(error)throw error;
  let applyError:string|null=null;try{if(data){const state=store.read();if(data.restaurantId!==restaurantId||data.branchId!==branchId)throw Error('Wrong or missing branch identity. DineDesk must apply migration 202611200004.');store.policy.apply(data);}}catch(e){applyError=e instanceof z.ZodError?'Invalid branch configuration. Review supported settings and permission fields.':e instanceof Error?e.message:'Configuration rejected';}
  for(const [session,actor] of sessions)if(!owner.valid(actor))sessions.delete(session);
  const state=store.read();await cloud.rpc('hub_branch_configuration_status',{device_secret:deviceSecret,attempt_version:data?.version||0,apply_error:applyError,configuration:reportingBody({settings:reportingSettings(state.settings),menu:state.menu,tables:state.tables,availability:state.availability?.map(a=>({menuId:a.menu_item_id,channel:a.channel,enabled:a.is_enabled}))})});
  for(const event of events)store.db.prepare('INSERT OR IGNORE INTO staff_delivery VALUES(?)').run(event.id);
 }catch{/* Offline: retain applied policy and retry; never log credentials. */}finally{busy=false;}};
 const timer=setInterval(()=>{void tick();},10000);(timer as unknown as NodeJS.Timeout).unref();app.addHook('onReady',async()=>{void tick();});app.addHook('onClose',async()=>{clearInterval(timer);while(busy)await new Promise(resolve=>setTimeout(resolve,20));});
 return {tick,owner};
}



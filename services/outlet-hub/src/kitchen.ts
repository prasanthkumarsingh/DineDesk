import type {FastifyInstance} from 'fastify';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {z} from 'zod';
import type {SQLiteStore} from '../../../packages/db-sqlite/src/index';
import type {LocalHTTPS} from './local-https';
import {kitchenHTML} from './kitchen-page';

const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
export function registerKitchen(app:FastifyInstance,store:SQLiteStore,hardware:(session:unknown)=>boolean,https?:LocalHTTPS,branchIdentity?:()=>{restaurantName:string;branchName:string}|undefined){
 const enrollments=new Map<string,{expires:number;session:unknown}>();
 app.get('/kitchen',async(_req,reply)=>reply.header('cache-control','no-store').header('referrer-policy','no-referrer').header('content-security-policy',"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'").type('text/html; charset=utf-8').send(kitchenHTML));
 app.post('/v1/kitchen-devices',async(req,reply)=>{
  if(!hardware(req.headers['x-staff-session']))return reply.code(403).send({error:'Hardware permission required'});
  await https?.prepare();const address=https?.status().address;
  if(!address)return reply.code(409).send({error:'Persistent local HTTPS required. Set up Connect waiter first.'});
  for(const [k,v] of enrollments)if(v.expires<Date.now())enrollments.delete(k);
  const token=randomBytes(32).toString('hex');enrollments.set(hash(token),{expires:Date.now()+120000,session:req.headers['x-staff-session']});
  return {url:address+'/kitchen#'+token,expiresIn:120,certificate:https?.status().certificate};
 });
 app.get('/v1/kitchen-devices',async(req,reply)=>{
  if(!hardware(req.headers['x-staff-session']))return reply.code(403).send({error:'Hardware permission required'});
  return store.db.prepare('SELECT id,name,active FROM kitchen_devices').all();
 });
 app.post('/v1/kitchen-devices/:id/disable',async(req,reply)=>{
  if(!hardware(req.headers['x-staff-session']))return reply.code(403).send({error:'Hardware permission required'});
  store.db.prepare('UPDATE kitchen_devices SET active=0 WHERE id=?').run((req.params as {id:string}).id);return {ok:true};
 });
 app.post('/v1/kitchen/enroll',async(req,reply)=>{
  const p=z.object({token:z.string().min(24),name:z.string().trim().min(1).max(80)}).parse(req.body),key=hash(p.token),expires=enrollments.get(key);enrollments.delete(key);
  if(!expires||expires.expires<Date.now()||!hardware(expires.session))return reply.code(401).send({error:'Kitchen setup link expired, already used or operator access changed'});
  const s=store.read(),token=randomBytes(32).toString('hex'),id=randomUUID();
  store.db.prepare('INSERT INTO kitchen_devices VALUES (?,?,?,?,?,1)').run(hash(token),id,s.tenantId,s.outletId,p.name);
  return {token,deviceId:id,tenantId:s.tenantId,outletId:s.outletId};
 });
 const device=(req:{headers:Record<string,unknown>})=>{
  const token=String(req.headers.authorization||'').replace(/^Bearer /,''),s=store.read();
  return store.db.prepare('SELECT id FROM kitchen_devices WHERE token_hash=? AND tenant_id=? AND outlet_id=? AND active=1').get(hash(token),s.tenantId,s.outletId) as {id:string}|undefined;
 };
 app.get('/v1/kitchen/state',async(req,reply)=>{if(!device(req))return reply.code(401).send({error:'Kitchen device authorization required for this branch'});reply.header('cache-control','no-store');const s=store.kitchenSnapshot(),binding=branchIdentity?.();return {...s,...(binding?{restaurant:binding.restaurantName,branch:binding.branchName}:{})};});
 app.post('/v1/kitchen/status',async(req,reply)=>{
  const d=device(req);if(!d)return reply.code(401).send({error:'Kitchen device authorization required for this branch'});
  const p=z.object({id:z.uuid(),ticketId:z.string().min(1).max(200),version:z.number().int().nonnegative(),status:z.enum(['Preparing','Ready','Acknowledged'])}).strict().parse(req.body);
  try{return store.updateKitchen(p,d.id);}catch(e){return reply.code(409).send({error:e instanceof Error?e.message:'Refresh ticket'});}
 });
}

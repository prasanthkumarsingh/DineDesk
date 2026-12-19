import {BranchBusinessSync} from './business-sync';
import {registerKitchen} from './kitchen';
import {registerStaffControl} from './staff-control';
import {PrintWorker} from './printing';
import {authenticator,canUseApp,staffDirectory} from './auth';
import {buildReports} from '../../../packages/domain/src/reports';
import {drawerExpected,shiftPaymentTotals} from '../../../packages/domain/src/shift-collections';
import {z} from 'zod';

import {type SyncAdapter} from '../../../packages/db-supabase/src/index';
import type {StaffSession} from '../../../packages/contracts/src/index';
import type {PlatformAvailabilityAdapter} from '../../../packages/domain/src/platform-availability';
import {HubSync} from './sync';
import Fastify from 'fastify';
import {randomBytes,timingSafeEqual} from 'node:crypto';
import {commandSchema} from '../../../packages/contracts/src/index';
import {SQLiteStore} from '../../../packages/db-sqlite/src/index';
import {registerWaiter} from './waiter';
import {setInterval} from 'node:timers';
import {ticketHTML} from '../../../packages/printer-adapters/src/index';
import {LocalHTTPS} from './local-https';
import {dirname,join} from 'node:path';
import {ownDatabase} from './ownership';
import {registerActivation, type ActivationOptions} from './activation';
import {version} from '../../../package.json';
export function createHub(path:string,token=randomBytes(32).toString('hex'),options:{activation?:ActivationOptions;cloud?:SyncAdapter;platforms?:PlatformAvailabilityAdapter[];tls?:{cert:Buffer;key:Buffer};logger?:boolean;empty?:boolean;demoStaff?:boolean;tenantId?:string;outletId?:string;printer?:import('../../../packages/printer-adapters/src/windows').WindowsPrinter}={}){
 const release=ownDatabase(path);
 let store:SQLiteStore;try{store=new SQLiteStore(path,{empty:options.empty,tenantId:options.tenantId,outletId:options.outletId,branchActivation:!!options.activation});}catch(error){release();throw error;}
 const printing=new PrintWorker(store,options.printer);printing.recover();
 const app=Fastify({...(options.tls?{https:options.tls}:{}),logger:options.logger?{redact:['req.headers.authorization','req.headers.x-staff-session']}:false,forceCloseConnections:'idle',bodyLimit:16*1024*1024});
 app.addHook('onRequest',async(req,reply)=>{if(req.url.startsWith('/v1/waiter/')||req.url.startsWith('/v1/kitchen/')||['/kitchen','/health','/v1/enrollment/redeem'].includes(req.url.split('?')[0]))return;const value=String(req.headers.authorization||'').replace('Bearer ','');const a=Buffer.from(value),b=Buffer.from(token);if(a.length!==b.length||!timingSafeEqual(a,b))return reply.code(401).send({error:'Local hub authorization required'});});
 app.get('/health',async()=>({ok:true,service:'outlet-hub',pid:process.pid,version,printing:store.read().settings.printingMode||'simulation'}));
 app.setErrorHandler((error,req,reply)=>{if(error instanceof Error&&error.message.startsWith('Too many login attempts'))return reply.code(429).send({error:error.message});if(error instanceof z.ZodError)return reply.code(400).send({error:'Invalid request',issues:error.issues});app.log.error({err:error,requestId:req.id},'Request failed');return reply.code(500).send({error:'Hub request failed. Check hub logs for details.'});});

 const authenticate=authenticator(store,options.demoStaff??!options.empty);
 const sessions=new Map<string,StaffSession>();
 const activationStatus=registerActivation(app,store,options.activation,()=>sessions.clear());
 const staffControl=registerStaffControl(app,store,sessions,options.activation,activationStatus);
 const resolveSession=(value:unknown)=>{const a=sessions.get(String(value||''));if(!a||!staffControl.owner.valid(a)){sessions.delete(String(value));return undefined;}try{const current=store.policy.identity(a);if(current.permissions.includes('owner-verified')||canUseApp(store,current,'pos'))return current;sessions.delete(String(value));}catch{return undefined;}};
 const localHTTPS=path!==':memory:'?new LocalHTTPS(join(dirname(path),'waiter-https'),app):undefined;
 registerKitchen(app,store,value=>!!resolveSession(value)?.permissions.some(p=>p==='owner-verified'||p==='hardware'),localHTTPS,()=>{const status=activationStatus?.();return status?.state==='activated'?status.binding:undefined;});
 registerWaiter(app,store,authenticate,{publicUrl:process.env.HUB_PUBLIC_URL,localHTTPS,manager:value=>!!resolveSession(value)?.permissions.some(p=>p==='owner-verified'||p==='hardware')});
 app.addHook('onReady',async()=>{try{await localHTTPS?.restore();}catch(error){app.log.error({err:error},'Waiter HTTPS needs setup from Connect waiter');}});
 app.addHook('onClose',async()=>{await localHTTPS?.close();});
 app.post('/v1/import',async(req,reply)=>{try{if(!resolveSession(req.headers['x-staff-session'])?.permissions.includes(store.policy.managed()?'owner-verified':'menu-availability'))return reply.code(403).send({error:'Manager login required'});const body=z.object({envelope:z.unknown(),dryRun:z.boolean().default(true)}).parse(req.body);return store.importBusiness(body.envelope,body.dryRun);}catch(e){return reply.code(400).send({error:e instanceof Error?e.message:'Invalid import'});}});
 const cloud=options.cloud; // Legacy adapters are injected in tests only; devices never need a service-role key.
 const businessSync=new BranchBusinessSync(store,options.activation);
 app.get('/v1/sync/status',async()=>store.delivery.status());
 app.get('/v1/sync/reconcile',async(req,reply)=>{try{const actor=resolveSession(req.headers['x-staff-session']);if(!actor||store.policy.grant(actor,'reports').mode!=='allowed')throw Error('Reports permission required');const date=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).parse((req.query as {date:string}).date);return await businessSync.reconciliation(date);}catch(e){return reply.code(403).send({error:e instanceof Error?e.message:'Reconciliation unavailable'});}});
 const wakePrinter=()=>{void printing.tick().catch(error=>app.log.error(error));};
 const printCommands=new Set(['kot','billPrint','testPrint','print','edit','cancelSent','cancelPaidFood','settings']);
 // Start processing committed jobs after the POS has its response. The timer also picks up retries and recovered jobs.
 app.addHook('onResponse',async(req,reply)=>{
  if(req.method!=='POST'||reply.statusCode>=300)return;
  const route=req.routeOptions.url;
  if(route==='/v1/waiter/commands'||route==='/v1/waiter/approvals/execute'||
     route==='/v1/commands'&&printCommands.has((req.body as {type:string}).type))wakePrinter();
 });
 const sync=new HubSync(store,cloud,options.platforms);const timer=setInterval(()=>{wakePrinter();void businessSync.tick();try{store.resumeDue();}catch(error){app.log.error(error);}void sync.tick().catch(error=>app.log.error(error));},2000);(timer as unknown as NodeJS.Timeout).unref();
 app.get('/v1/staff/directory',async(req,reply)=>{
  const status=activationStatus?.();
  if(status&&['fresh','pending','device_conflict'].includes(status.state))return reply.code(409).send({error:'Finish activating this branch first.'});
  reply.header('Cache-Control','no-store');
  return staffDirectory(store,'pos');
 });
 app.post('/v1/staff/login',async(req,reply)=>{const parsed=z.object({staff:z.string().min(1).max(120),pin:z.string()}).safeParse(req.body);if(!parsed.success)return reply.code(400).send({error:'Invalid login'});const {staff,pin}=parsed.data;const identity=authenticate(staff,pin,req.ip);if(!identity||!canUseApp(store,identity,'pos'))return reply.code(401).send({error:'Incorrect staff PIN'});const session=randomBytes(32).toString('hex');sessions.set(session,identity);return {...identity,session};});
 app.post('/v1/staff/logout',async(req)=>{sessions.delete(String(req.headers['x-staff-session']||''));return {ok:true};});
 app.get('/v1/staff/session',async(req)=>resolveSession(req.headers['x-staff-session'])??null);
 app.post('/v1/reports',async(req,reply)=>{try{const session=resolveSession(req.headers['x-staff-session']);const body=z.object({from:z.string(),to:z.string(),group:z.enum(['day','month']),exporting:z.boolean().optional()}).parse(req.body),state=store.read();return buildReports([{state,name:state.outletId,lastSync:store.lastSync()||undefined}],{...body,tenantId:state.tenantId,outletIds:[state.outletId]},session?.permissions||[],body.exporting);}catch(e){return reply.code(403).send({error:e instanceof Error?e.message:'Reports unavailable'});}});
 app.get('/v1/state',async(req)=>{
  store.resumeDue();
  const state=store.read(),actor=resolveSession(req.headers['x-staff-session']);
  if(!store.policy.snapshot()||actor?.permissions.some(p=>['billing','reports-view','owner-verified'].includes(p)))return state;
  const shifts=actor?.permissions.includes('shift')?state.shifts.filter(shift=>!shift.closed||shift.cashier===actor.actor).map(shift=>{
   if(shift.closed)return shift;
   const {methods,reliable}=shiftPaymentTotals(state,shift);
   return {...shift,expected:drawerExpected(shift,methods.Cash),collections:reliable?methods:undefined};
  }):[];
  return {...state,invoices:[],shifts,audit:[],events:[],outbox:[],commands:{}};
 });
 app.get('/v1/printers',async()=>{try{return await printing.printer.list();}catch(e){return {identity:process.env.USERNAME||'Hub process',printers:[],error:String(e)};}});
 app.get('/v1/print-jobs',async()=>{const s=store.read();return {adapter:s.settings.printingMode||'simulation',physicalHardwareTested:false,jobs:s.jobs,routes:s.settings.printerRoutes||{},defaults:{kitchen:s.settings.kitchenPrinter,counter:s.settings.counterPrinter},deliveries:store.db.prepare('SELECT * FROM printer_deliveries ORDER BY created_at DESC LIMIT 100').all()};});
 app.get('/v1/print-jobs/:id/template',async(req,reply)=>{const id=z.string().parse((req.params as {id:string}).id),s=store.read(),job=s.jobs.find(j=>j.id===id);if(!job)return reply.code(404).send({error:'Print job not found'});const ticket=s.tickets.find(t=>t.id===job.ticketId)!;return reply.type('text/html; charset=utf-8').send(ticketHTML(ticket,job,s.settings.timezone));});
 app.post('/v1/commands',async(req,reply)=>{try{const command=commandSchema.parse(req.body),actor=resolveSession(req.headers['x-staff-session']);if(!actor)throw Error(command.revision!==store.read().revision?'Revision conflict: staff login required':'Staff login required');if(command.type==='print'&&(command.payload.internal||!command.payload.reprint))throw Error('Printer outcomes are recorded only by the hub worker. Use an audited reprint.');return store.execute(command,actor);}catch(e){const message=e instanceof Error?e.message:'Invalid command';return reply.code(message.includes('Revision conflict')?409:message.includes('Permission blocked')?403:400).send({error:message});}});
 app.addHook('onClose',async()=>{clearInterval(timer);await printing.idle();await businessSync.close();try{await sync.tick();}finally{try{store.close();}finally{release();}}});return {app,store,token,sync,businessSync,printing,staffControl};
}




import {createHash} from 'node:crypto';
import type {DatabaseSync} from 'node:sqlite';
import type {State} from '../../contracts/src/index';
import {canonical} from '../../contracts/src/canonical';

export type BusinessRecord={kind:string;id:string;body:any};
const hash=(value:unknown)=>createHash('sha256').update(canonical(value)).digest('hex');
const privateKeys=new Set(['billHeader','credential','credentials','pin','pin_hash','pinHash','password','salt','deviceSecret','device_secret','accessToken','refreshToken','authorizationCode','managerPin','ownerPin','token','authorization','reference','paymentReference','certificate','privateKey','text','printer','kitchenPrinter','counterPrinter','printerRoutes']);
export function reportingBody(value:any):any{if(Array.isArray(value))return value.map(reportingBody);if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).filter(([key])=>!privateKeys.has(key)).map(([key,v])=>[key,reportingBody(v)]));return value;}
export function reportingSettings(settings:State['settings']){
 const {kitchenPrinter,counterPrinter,printerRoutes,printingMode,billPrint,...branchSettings}=settings;
 return branchSettings;
}
// Explicitly omit spool text, hardware addresses and payment reference input.
export function businessRecords(s:State):BusinessRecord[]{
 const records:BusinessRecord[]=[];
 const add=(kind:string,id:string,body:unknown)=>records.push({kind,id,body:reportingBody(body)});
 add('configuration','current',{settings:reportingSettings(s.settings),menu:s.menu,tables:s.tables,availability:s.availability,availabilityAudit:s.availabilityAudit});
 for(const order of s.orders){
  const tickets=s.tickets.filter(t=>t.orderId===order.id).map(({text,...t})=>t);
  const ids=new Set(tickets.map(t=>t.id));
  const jobs=s.jobs.filter(j=>ids.has(j.ticketId)).map(j=>({id:j.id,ticketId:j.ticketId,status:j.status,copy:j.copy,attempts:j.attempts,reprints:j.reprints,submittedAt:j.submittedAt}));
  const invoices=s.invoices.filter(i=>i.orderId===order.id).map(i=>({...i,payments:i.payments.map(({reference,...p})=>p)}));
  add('order',order.id,{order,tickets,jobs,invoices,billRequests:s.billRequests?.filter(r=>r.orderId===order.id),preparation:s.preparation?.filter(r=>ids.has(r.ticketId))});
 }
 for(const shift of s.shifts)add('shift',shift.id,shift);
 const orphanTickets=s.tickets.filter(t=>!s.orders.some(o=>o.id===t.orderId));
 if(orphanTickets.length)add('printing','standalone-tests',{tickets:orphanTickets,jobs:s.jobs.filter(j=>orphanTickets.some(t=>t.id===j.ticketId)).map(j=>({id:j.id,ticketId:j.ticketId,copy:j.copy,status:j.status,attempts:j.attempts,reprints:j.reprints}))});
 for(const [index,audit] of s.audit.entries())add('audit',hash([index,audit]),audit);
 for(const event of s.events)add('event',event.id,{id:event.id,type:event.type,time:event.time,revision:event.revision});
 return records;
}

/** Dirty markers are written by SQLite triggers in the business transaction itself.
 * Materialization is resumable; it never acknowledges or modifies business data. */
export class BusinessDelivery {
 constructor(readonly db:DatabaseSync,readonly read:()=>State){
  db.exec(`CREATE TABLE IF NOT EXISTS business_dirty (source TEXT PRIMARY KEY);
   CREATE TABLE IF NOT EXISTS business_heads (kind TEXT NOT NULL,id TEXT NOT NULL,version INTEGER NOT NULL,hash TEXT NOT NULL,body TEXT NOT NULL,PRIMARY KEY(kind,id));
   CREATE TABLE IF NOT EXISTS business_outbox (seq INTEGER PRIMARY KEY AUTOINCREMENT,event_id TEXT UNIQUE NOT NULL,kind TEXT NOT NULL,entity_id TEXT NOT NULL,version INTEGER NOT NULL,hash TEXT NOT NULL,body TEXT NOT NULL,created_at TEXT NOT NULL,attempts INTEGER NOT NULL DEFAULT 0,next_attempt INTEGER NOT NULL DEFAULT 0,error TEXT,status TEXT NOT NULL DEFAULT 'pending');
   CREATE TABLE IF NOT EXISTS business_sync_meta (key TEXT PRIMARY KEY,value TEXT NOT NULL);
   CREATE TRIGGER IF NOT EXISTS business_state_dirty AFTER UPDATE ON outlet_state BEGIN INSERT INTO business_dirty SELECT 'state' WHERE NOT EXISTS(SELECT 1 FROM business_dirty WHERE source='state'); END;
   INSERT OR IGNORE INTO business_dirty VALUES('state');`);
  db.exec('CREATE INDEX IF NOT EXISTS business_outbox_entity ON business_outbox(kind,entity_id,version)');
  if(!db.prepare('PRAGMA table_info(business_outbox)').all().some(c=>c.name==='previous_hash'))db.exec('ALTER TABLE business_outbox ADD COLUMN previous_hash TEXT');
  for(const table of ['staff_policy','staff_approvals','staff_exceptions'])for(const op of ['INSERT','UPDATE'])db.exec(`CREATE TRIGGER IF NOT EXISTS business_${table}_${op} AFTER ${op} ON ${table} BEGIN INSERT INTO business_dirty SELECT '${table}' WHERE NOT EXISTS(SELECT 1 FROM business_dirty WHERE source='${table}'); END;`);
  db.prepare('INSERT OR IGNORE INTO schema_migrations VALUES(?,?)').run(4,new Date().toISOString());
 }
 get(key:string){return String(this.db.prepare('SELECT value FROM business_sync_meta WHERE key=?').get(key)?.value||'');}
 set(key:string,value:string){this.db.prepare('INSERT INTO business_sync_meta VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key,value);}
 confirm(scope:{restaurantId:string;branchId:string}){const value=canonical({restaurantId:scope.restaurantId,branchId:scope.branchId}),old=this.get('scope');if(old&&old!==value)throw Error('Reporting branch identity mismatch');if(old!==value)this.set('scope',value);}
 private sourceRecords(){
  const records=businessRecords(this.read());
  const policy=this.db.prepare('SELECT body FROM staff_policy LIMIT 1').get();
  if(policy){const p=JSON.parse(String(policy.body));records.push({kind:'staff',id:'directory',body:{version:p.version,staff:p.staff?.map(({credential,...s}:any)=>s)}});}
  for(const table of ['staff_approvals','staff_exceptions'])for(const row of this.db.prepare(`SELECT id,body FROM ${table}`).all())records.push({kind:table==='staff_approvals'?'approval':'exception',id:String(row.id),body:JSON.parse(String(row.body))});
  return records.map(r=>({...r,body:reportingBody(r.body)}));
 }
 currentRecords(){return this.sourceRecords().map(r=>{const digest=hash(r.body),head=this.db.prepare('SELECT hash,version FROM business_heads WHERE kind=? AND id=?').get(r.kind,r.id);return {...r,hash:digest,version:Number(head?.version||0)+(head?.hash===digest?0:1),pendingMaterialization:head?.hash!==digest};});}
 materialize(limit=100){
  if(!this.get('scope'))return;
  this.db.exec('BEGIN IMMEDIATE');
  try{
   const dirty=this.db.prepare('SELECT source FROM business_dirty').all();
   if(dirty.length){
    const records=this.sourceRecords();
    let changed=0;
    for(const record of records){
     record.body=reportingBody(record.body);
     const digest=hash(record.body),old=this.db.prepare('SELECT version,hash FROM business_heads WHERE kind=? AND id=?').get(record.kind,record.id);
     if(old?.hash===digest)continue;
     if(changed++>=limit)break;
     const version=Number(old?.version||0)+1,body=canonical(record.body),event=hash([this.get('scope'),record.kind,record.id,version,digest]);
     this.db.prepare('INSERT INTO business_heads VALUES(?,?,?,?,?) ON CONFLICT(kind,id) DO UPDATE SET version=excluded.version,hash=excluded.hash,body=excluded.body').run(record.kind,record.id,version,digest,body);
     this.db.prepare('INSERT OR IGNORE INTO business_outbox(event_id,kind,entity_id,version,hash,body,created_at,previous_hash) VALUES(?,?,?,?,?,?,?,?)').run(event,record.kind,record.id,version,digest,body,new Date().toISOString(),old?.hash??null);
     if(Buffer.byteLength(body)>6*1024*1024)this.db.prepare("UPDATE business_outbox SET status='invalid',error=? WHERE event_id=?").run('Record exceeds the 6 MiB delivery limit. Retained for support-assisted repair; unrelated records continue.',event);
    }
    if(changed<=limit){this.db.exec('DELETE FROM business_dirty');this.set('backfill_complete','true');}
   }
   this.db.exec('COMMIT');
  }catch(e){this.db.exec('ROLLBACK');throw e;}
 }
 pending(limit=20, ignoreBackoff=false){return this.db.prepare("SELECT o.* FROM business_outbox o WHERE o.status='pending' AND (? OR o.next_attempt<=?) AND NOT EXISTS (SELECT 1 FROM business_outbox p WHERE p.kind=o.kind AND p.entity_id=o.entity_id AND p.version<o.version) ORDER BY o.seq LIMIT ?").all(Number(ignoreBackoff),Date.now(),limit).map(r=>({eventId:r.event_id,kind:r.kind,id:r.entity_id,version:r.version,hash:r.hash,previousHash:r.previous_hash,body:JSON.parse(String(r.body)),schemaVersion:1}));}
 acknowledge(results:{eventId:string;status:string;error?:string}[]){this.db.exec('BEGIN IMMEDIATE');try{for(const result of results){if(result.status==='accepted'||result.status==='duplicate')this.db.prepare('DELETE FROM business_outbox WHERE event_id=?').run(result.eventId);else this.db.prepare("UPDATE business_outbox SET status='invalid',error=? WHERE event_id=?").run(result.error||result.status,result.eventId);}if(results.some(r=>r.status==='accepted'||r.status==='duplicate'))this.set('last_upload',new Date().toISOString());this.set('cloud_reachable','true');this.set('error','');this.db.exec('COMMIT');}catch(e){this.db.exec('ROLLBACK');throw e;}}
 failed(ids:string[],error:string){for(const id of ids)this.db.prepare('UPDATE business_outbox SET attempts=attempts+1,next_attempt=?+min(300000,1000*(1 << min(attempts,8))),error=? WHERE event_id=?').run(Date.now(),error,id);this.set('cloud_reachable','false');this.set('error',error);}
 status(){const row=this.db.prepare("SELECT count(*) AS pending,min(created_at) AS oldest FROM business_outbox WHERE status='pending'").get()!;return {issues:this.db.prepare("SELECT kind,entity_id AS id,version,error FROM business_outbox WHERE status='invalid' ORDER BY seq LIMIT 20").all(),confirmed:!!this.get('scope'),cloudReachable:this.get('cloud_reachable')==='true',pending:Number(row.pending),oldestPending:row.oldest||null,invalid:Number(this.db.prepare("SELECT count(*) AS n FROM business_outbox WHERE status='invalid'").get()!.n),dirty:Number(this.db.prepare('SELECT count(*) AS n FROM business_dirty').get()!.n),backfillComplete:this.get('backfill_complete')==='true',lastSuccessfulUpload:this.get('last_upload')||null,error:this.get('error')||null};}
 records(){return this.db.prepare('SELECT kind,id,version,hash,body FROM business_heads ORDER BY kind,id').all().map(r=>({kind:String(r.kind),id:String(r.id),version:Number(r.version),hash:String(r.hash),body:JSON.parse(String(r.body))}));}
}




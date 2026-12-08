import {roleTemplate} from '../../../packages/contracts/src/branch-config';
import {createHash,randomBytes,scryptSync,pbkdf2Sync,timingSafeEqual} from 'node:crypto';
import type {SQLiteStore} from '../../../packages/db-sqlite/src/index';
import type {StaffSession} from '../../../packages/contracts/src/index';
import {z} from 'zod';
export const staffIdentity=(staff:string):StaffSession=>({actor:staff,permissions:[]});
export function setStaffPin(store:SQLiteStore,staff:string,pin:string){
 z.string().min(1).max(120).parse(staff);z.string().regex(/^\d{4,12}$/,'PIN must have 4–12 digits').parse(pin);
 const salt=randomBytes(16).toString('hex'),hash=scryptSync(pin,salt,32).toString('hex'),s=store.read();
 store.db.exec('CREATE TABLE IF NOT EXISTS staff_credentials(staff TEXT PRIMARY KEY, tenant_id TEXT NOT NULL,outlet_id TEXT NOT NULL,salt TEXT NOT NULL,pin_hash TEXT NOT NULL)');
 store.db.prepare('INSERT INTO staff_credentials VALUES(?,?,?,?,?) ON CONFLICT(staff) DO UPDATE SET tenant_id=excluded.tenant_id,outlet_id=excluded.outlet_id,salt=excluded.salt,pin_hash=excluded.pin_hash').run(staff,s.tenantId,s.outletId,salt,hash);
}
export function canUseApp(store:SQLiteStore, identity:StaffSession, app:'pos'|'waiter'){
 const policy=store.policy.snapshot();
 if(!policy||policy.legacy||!policy.branchId)return true;
 if(app==='pos')return policy.staff.some(person=>person.id===identity.actor&&person.role!=='Waiter')||identity.permissions.some(permission=>['billing','shift','hardware','reports-view'].includes(permission));
 return identity.permissions.some(permission=>['waiter','serve','kot-send','draft-edit'].includes(permission));
}

export function staffDirectory(store:SQLiteStore,app:'pos'|'waiter'){
 const state=store.read();
 const credentials=new Set(store.db.prepare('SELECT staff FROM staff_credentials WHERE tenant_id=? AND outlet_id=?').all(state.tenantId,state.outletId).map(row=>row.staff));
 const used=new Set<string>();
 const people=(store.policy.snapshot()?.staff||[]).filter(person=>!person.id.startsWith('pos-owner:')&&person.active&&person.assigned!==false&&credentials.has(person.id)&&canUseApp(store,store.policy.identity(staffIdentity(person.id)),app));
 return people.sort((a,b)=>a.id.localeCompare(b.id)).map(person=>{
  const digest=createHash('sha256').update(person.id).digest('hex').toUpperCase();
  let code=digest.slice(0,8);
  for(let length=9;used.has(code)&&length<=digest.length;length++)code=digest.slice(0,length);
  if(used.has(code))code=digest+'-'+person.id;
  used.add(code);
  return {id:person.id,name:person.name,role:person.role,code};
 }).sort((a,b)=>a.name.localeCompare(b.name)||a.code.localeCompare(b.code));
}

export function verifyPin(pin:string,salt:string,hash:string){
 const expected=Buffer.from(hash.replace(/^pbkdf2:/,''),'hex');
 const actual=hash.startsWith('pbkdf2:')?pbkdf2Sync(pin,Buffer.from(salt,'hex'),210000,32,'sha256'):scryptSync(pin,salt,32);
 return expected.length===actual.length&&timingSafeEqual(actual,expected);
}

export function pinAttempts(){
 const attempts=new Map<string,{count:number;until:number}>();
 return {
  check(key:string){
   for(const [id,attempt] of attempts)if(attempt.until<=Date.now())attempts.delete(id);
   if((attempts.get(key)?.count??0)>=5)throw Error('Too many login attempts. Retry in one minute.');
  },
  record(key:string,success:boolean){
   if(success)attempts.delete(key);
   else attempts.set(key,{count:(attempts.get(key)?.count??0)+1,until:Date.now()+60000});
  },
 };
}

export function authenticator(store:SQLiteStore, demo=true){
 store.db.exec('CREATE TABLE IF NOT EXISTS staff_credentials(staff TEXT PRIMARY KEY, tenant_id TEXT NOT NULL,outlet_id TEXT NOT NULL,salt TEXT NOT NULL,pin_hash TEXT NOT NULL)');
 if(demo&&!store.db.prepare('SELECT staff FROM staff_credentials LIMIT 1').get()&&!store.db.prepare('SELECT id FROM pos_activation WHERE id=1').get()){
  const pins=z.object({Manager:z.string(),Meera:z.string(),Arjun:z.string()}).parse(process.env.HUB_STAFF_PINS?JSON.parse(process.env.HUB_STAFF_PINS):{Manager:'2468',Meera:'1234',Arjun:'1234'});
  for(const [name,pin] of Object.entries(pins))setStaffPin(store,name,pin);
 }
 // Capture existing unadopted access once, rather than assigning authority at login.
 if(!store.db.prepare('SELECT version FROM schema_migrations WHERE version=3').get()){
  const rows=store.db.prepare('SELECT staff FROM staff_credentials').all();
  if(!store.policy.snapshot()&&rows.length){const staff=rows.map(row=>{const id=String(row.staff),role=id==='Manager'?'Manager' as const:'Cashier' as const,permissions=roleTemplate(role);permissions['cash-movement']={mode:'allowed'};if(role==='Manager')for(const action of ['price','business-settings','reprint','hardware','availability','reports'])permissions[action]={mode:'allowed'};return {id,name:id,role,active:true,permissions};});store.policy.apply({version:0,legacy:true,staff});}
  store.db.prepare('INSERT OR IGNORE INTO schema_migrations VALUES(3,?)').run(new Date().toISOString());
 }
 const attempts=pinAttempts();
 return (staff:string,pin:string,source:string):StaffSession|undefined=>{
  if(staff.startsWith('pos-owner:'))return undefined;
  const key=source+':'+staff;attempts.check(key);
  const row=store.db.prepare('SELECT * FROM staff_credentials WHERE staff=?').get(staff) as {tenant_id:string;outlet_id:string;salt:string;pin_hash:string}|undefined,s=store.read();
  const valid=row&&row.tenant_id===s.tenantId&&row.outlet_id===s.outletId&&verifyPin(pin,row.salt,row.pin_hash);
  attempts.record(key,!!valid);
  if(!valid)return undefined;
  try{return store.policy.identity(staffIdentity(staff));}catch{return undefined;}
 };
}

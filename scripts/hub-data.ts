import {ownDatabase} from '../services/outlet-hub/src/ownership';
import {readFileSync,writeFileSync,existsSync,mkdirSync} from 'node:fs';
import {resolve,dirname} from 'node:path';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {SQLiteStore} from '../packages/db-sqlite/src/index';
import {hubConfig} from '../services/outlet-hub/src/config';
import {setStaffPin} from '../services/outlet-hub/src/auth';

const [action,file,...flags]=process.argv.slice(2);
const sourceIndex=flags.indexOf('--db');
const path=sourceIndex>=0?resolve(flags[sourceIndex+1]):hubConfig().path;
if(!['migrate','import','export','backup','staff-pin'].includes(action))throw Error('Usage: pnpm hub:data migrate | import <json> [--commit] | export <json> [--db <old.db>] | backup <new.db> | staff-pin <Manager|Meera|Arjun> (set HUB_NEW_PIN)');
if(action==='export'){
 if(!file||!existsSync(path))throw Error('Existing source database and export filename required');
 const db=new DatabaseSync(path,{readOnly:true});
 try{const row=db.prepare('SELECT body FROM outlet_state WHERE id=1').get() as {body:string}|undefined;if(!row)throw Error('No compatible outlet state found');writeFileSync(resolve(file),JSON.stringify({format:'dinedesk-business-v1',identity:randomUUID(),exportedAt:new Date().toISOString(),state:JSON.parse(row.body)},null,2),{flag:'wx'});console.log('Read-only export saved. Source database unchanged.');}finally{db.close();}
}else if(action==='backup'){
 if(!file||!existsSync(path))throw Error('Existing database and a new backup filename required');
 const destination=resolve(file);mkdirSync(dirname(destination),{recursive:true});const db=new DatabaseSync(path);try{db.prepare('VACUUM INTO ?').run(destination);console.log(`Consistent SQLite backup saved to ${destination}`);}finally{db.close();}
}else{
 const release=ownDatabase(path);
 let store:SQLiteStore;try{store=new SQLiteStore(path,{empty:true});}catch(error){release();throw error;}
 try{
  if(action==='migrate')console.log(`Migrations applied: ${path}`);
  if(action==='import'){const value=JSON.parse(readFileSync(file,'utf8'));const envelope=value.format==='dinedesk-legacy-backup-v1'?{format:'dinedesk-business-v1',identity:`legacy:${value.exportedAt}`,exportedAt:value.exportedAt,state:value.indexedDB?.state}:value;console.log(JSON.stringify(store.importBusiness(envelope,!flags.includes('--commit')),null,2));}
  if(action==='staff-pin'){if(!process.env.HUB_NEW_PIN)throw Error('Set HUB_NEW_PIN to a 4–12 digit PIN');setStaffPin(store,file,process.env.HUB_NEW_PIN);console.log('PIN stored using salted scrypt. Restart hub to revoke existing sessions.');}
 }finally{try{store.close();}finally{release();}}
}

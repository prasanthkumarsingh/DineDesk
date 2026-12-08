import {DatabaseSync,backup} from 'node:sqlite';
import {existsSync,mkdirSync} from 'node:fs';
import {dirname,resolve} from 'node:path';
import {SQLiteStore} from '../packages/db-sqlite/src/index';
const args=process.argv.slice(2),value=(name:string)=>{const index=args.indexOf(name);return index<0?undefined:args[index+1];};
const targetArg=value('--target');if(!targetArg)throw Error('Use --target <NEW disposable SQLite file> [--source <existing database>]');
const target=resolve(targetArg),sourceArg=value('--source'),source=sourceArg?resolve(sourceArg):undefined;
if(existsSync(target)||source===target)throw Error('Target must be a new disposable file, distinct from source');
mkdirSync(dirname(target),{recursive:true});
if(source){if(!existsSync(source))throw Error('Source does not exist');const db=new DatabaseSync(source,{readOnly:true});try{await backup(db,target);}finally{db.close();}}
const store=new SQLiteStore(target,{empty:true});try{console.log(JSON.stringify({target,source:source||'fresh disposable database',policyTables:store.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'staff_%' ORDER BY name").all(),revision:store.read().revision,policyApplied:!!store.policy.snapshot()},null,2));}finally{store.close();}

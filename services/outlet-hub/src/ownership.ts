import {DatabaseSync} from 'node:sqlite';
import {realpathSync} from 'node:fs';
import {dirname,basename,join} from 'node:path';
export function ownDatabase(path:string){
 if(path===':memory:')return ()=>{};
 const canonical=join(realpathSync(dirname(path)),basename(path));
 const lock=new DatabaseSync(canonical+'.owner.sqlite');
 try{lock.exec('PRAGMA busy_timeout=0; BEGIN EXCLUSIVE;');}
 catch{lock.close();throw Error('Database already owned by another hub: '+canonical);}
 return ()=>{lock.close();};
}

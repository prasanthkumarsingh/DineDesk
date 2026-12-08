// Installer-only consistent adoption. Never overwrites an installed database.
import {DatabaseSync} from 'node:sqlite';
import {existsSync,copyFileSync,mkdirSync,cpSync,renameSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {ownDatabase} from './ownership';
export function adoptStandalone(source:string,destination:string){
if(!source||!destination)throw Error('Source and destination directories required');
if(existsSync(join(destination,'restaurant.db')))return;
if(!existsSync(join(source,'restaurant.db')))return;
const release=ownDatabase(join(source,'restaurant.db'));
try{
 mkdirSync(join(destination,'backups'),{recursive:true});
 const staging=join(destination,'adoption.tmp.db');
 rmSync(staging,{force:true});
 const db=new DatabaseSync(join(source,'restaurant.db'),{readOnly:true});
 try{db.prepare('VACUUM INTO ?').run(staging);}finally{db.close();}
 copyFileSync(staging,join(destination,'backups','before-install-'+Date.now()+'.db'));
 for(const file of ['admin-token','waiter-https'])if(existsSync(join(source,file))&&!existsSync(join(destination,file)))cpSync(join(source,file),join(destination,file),{recursive:true,errorOnExist:true,force:false});
 renameSync(staging,join(destination,'restaurant.db'));
}finally{release();}

}

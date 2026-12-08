import {version} from '../package.json';
import {it,expect} from 'vitest';
import {mkdtempSync,readdirSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {createHub} from '../services/outlet-hub/src/server';
it('rejects duplicate ownership and preserves records plus a consistent backup after restart',async()=>{
 const directory=mkdtempSync(join(tmpdir(),'hub-install-'));const path=join(directory,'restaurant.db');
 let hub=createHub(path,'secret');
 try{
  const before=hub.store.read();const order=before.orders[0];
  const saved=hub.store.execute({id:crypto.randomUUID(),revision:before.revision,type:'kot',payload:{orderId:order.id}});
  expect(()=>createHub(path,'other')).toThrow('already owned');
  await hub.app.close();hub=createHub(path,'secret');
  expect(hub.store.read()).toEqual(saved);
  const files=readdirSync(join(directory,'backups'));expect(files.length).toBeGreaterThan(0);
  const backup=new DatabaseSync(join(directory,'backups',files[0]),{readOnly:true});
  try{const row=backup.prepare('SELECT body FROM outlet_state WHERE id=1').get() as {body:string};expect(JSON.parse(row.body)).toEqual(saved);expect(backup.prepare('PRAGMA integrity_check').get()).toEqual({integrity_check:'ok'});}finally{backup.close();}
  expect((await hub.app.inject('/health')).json()).toMatchObject({ok:true,version,printing:'simulation'});
 }finally{await hub.app.close();rmSync(directory,{recursive:true,force:true});}
});
import {spawn} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {ownDatabase} from '../services/outlet-hub/src/ownership';
it('OS releases hub ownership after a killed process',async()=>{
 const directory=mkdtempSync(join(tmpdir(),'hub-crash-'));const path=join(directory,'restaurant.db');
 const module=pathToFileURL(resolve('services/outlet-hub/src/ownership.ts')).href;
 const child=spawn(process.execPath,['--input-type=module','-e',`import {ownDatabase} from ${JSON.stringify(module)};ownDatabase(${JSON.stringify(path)});console.log('READY');setInterval(()=>{},1000);`],{stdio:['ignore','pipe','pipe'],windowsHide:true});
 try{
  await new Promise<void>((resolve,reject)=>{const timeout=setTimeout(()=>reject(Error('Lock child timed out')),8000);child.stdout.once('data',()=>{clearTimeout(timeout);resolve();});child.once('error',reject);child.once('exit',code=>{clearTimeout(timeout);reject(Error('Lock child exited '+code));});});
  expect(()=>ownDatabase(path)).toThrow('already owned');
  const exited=new Promise<void>(resolve=>child.once('exit',()=>resolve()));child.kill('SIGKILL');await exited;
  const release=ownDatabase(path);release();
 }finally{child.kill();rmSync(directory,{recursive:true,force:true});}
},15000);
import {adoptStandalone} from '../services/outlet-hub/src/adoption';
it('adopts existing standalone records without overwriting either restaurant',async()=>{
 const directory=mkdtempSync(join(tmpdir(),'hub-adoption-'));const source=join(directory,'source'),destination=join(directory,'installed');
 const {mkdirSync,readFileSync}=await import('node:fs');mkdirSync(source);mkdirSync(destination);
 const hub=createHub(join(source,'restaurant.db'),'secret');const records=hub.store.read();
 const adopt=()=>adoptStandalone(source,destination);
 try{
  expect(adopt).toThrow('already owned');await hub.app.close();
  adopt();
  const copied=new DatabaseSync(join(destination,'restaurant.db'),{readOnly:true});
  try{expect(JSON.parse((copied.prepare('SELECT body FROM outlet_state WHERE id=1').get() as {body:string}).body)).toEqual(records);}finally{copied.close();}
  const bytes=readFileSync(join(destination,'restaurant.db'));adopt();expect(readFileSync(join(destination,'restaurant.db'))).toEqual(bytes);
  expect(readdirSync(join(destination,'backups')).length).toBe(1);
 }finally{await hub.app.close();rmSync(directory,{recursive:true,force:true});}
},15000);


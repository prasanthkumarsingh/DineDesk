import {openDB} from 'idb';
import type {Command,State,StorageAdapter} from '../../../packages/contracts/src/index';
import {applyCommand} from '../../../packages/domain/src/index';
import {seed} from '../../../packages/domain/src/seed';
declare global {interface Window {dinedesk?:{read:()=>Promise<State>;execute:(c:Command)=>Promise<State>}}}
const database=()=>openDB('dinedesk-demo',1,{upgrade(db){db.createObjectStore('state');}});
export const storage:StorageAdapter=window.dinedesk?{read:()=>window.dinedesk!.read(),execute:c=>window.dinedesk!.execute(c)}:{
 async read(){const db=await database();const tx=db.transaction('state','readwrite');let s=await tx.store.get('current') as State|undefined;if(!s){s=seed();await tx.store.put(s,'current');}await tx.done;return s;},
 async execute(c){const db=await database();const tx=db.transaction('state','readwrite');try{const next=applyCommand(await tx.store.get('current'),c);await tx.store.put(next,'current');await tx.done;return next;}catch(e){tx.abort();throw e;}}
};

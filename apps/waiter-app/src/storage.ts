import * as SQLite from 'expo-sqlite';
import type {DraftItem,WaiterCommand,WaiterResult,WaiterSnapshot} from '../../../packages/contracts/src/waiter';

export interface QueueEntry {id:string;scope:string;command:WaiterCommand;status:'pending'|'uncertain'|'review'|'accepted'|'cancelled';attempted:boolean;error?:string;result?:WaiterResult}
let opening:Promise<SQLite.SQLiteDatabase>|undefined;
async function db(){return opening??=(async()=>{const d=await SQLite.openDatabaseAsync('waiter-v1.db');await d.execAsync('PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL); CREATE TABLE IF NOT EXISTS queue (id TEXT PRIMARY KEY, scope TEXT NOT NULL, body TEXT NOT NULL);');return d;})();}
export async function get<T>(key:string):Promise<T|undefined>{const row=await (await db()).getFirstAsync<{value:string}>('SELECT value FROM kv WHERE key=?',key);return row?JSON.parse(row.value):undefined;}
export async function put(key:string,value:unknown){await (await db()).runAsync('INSERT OR REPLACE INTO kv VALUES (?,?)',key,JSON.stringify(value));}
export async function draft(scope:string,orderId:string){return await get<DraftItem[]>(`draft:${scope}:${orderId}`)||[];}
export async function saveDraft(scope:string,orderId:string,items:DraftItem[]){await put(`draft:${scope}:${orderId}`,items);}
export async function queue(scope:string){return (await (await db()).getAllAsync<{body:string}>('SELECT body FROM queue WHERE scope=? ORDER BY rowid',scope)).map(r=>JSON.parse(r.body) as QueueEntry);}
export async function update(entry:QueueEntry){await (await db()).runAsync('INSERT OR REPLACE INTO queue VALUES (?,?,?)',entry.id,entry.scope,JSON.stringify(entry));}
export async function enqueue(scope:string,command:WaiterCommand){
 const entry:QueueEntry={id:command.id,scope,command,status:'pending',attempted:false};
 await (await db()).withExclusiveTransactionAsync(async tx=>{
  await tx.runAsync('INSERT INTO queue VALUES (?,?,?)',entry.id,scope,JSON.stringify(entry));
  if(command.type==='waiterSubmit')await tx.runAsync('INSERT OR REPLACE INTO kv VALUES (?,?)',`draft:${scope}:${command.payload.orderId}`,'[]');
 });return entry;
}
export const saveSnapshot=(scope:string,s:WaiterSnapshot)=>put(`snapshot:${scope}`,s);
export async function commitDemo(state:unknown,id:string,result:WaiterResult){await (await db()).withExclusiveTransactionAsync(async tx=>{await tx.runAsync('INSERT OR REPLACE INTO kv VALUES (?,?)','demo-state',JSON.stringify(state));await tx.runAsync('INSERT OR REPLACE INTO kv VALUES (?,?)','demo-result:'+id,JSON.stringify(result));});}
export async function closeStorage(){if(opening){await (await opening).closeAsync();opening=undefined;}}

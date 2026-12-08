import {describe,it,expect} from 'vitest';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {SQLiteStore} from '../packages/db-sqlite/src/index';
import {createHub} from '../services/outlet-hub/src/server';
describe('SQLite outlet hub',()=>{
 it('restart preserves atomic commands, events, outbox and print jobs; retry stays idempotent',()=>{const dir=mkdtempSync(join(tmpdir(),'dinedesk-test-')),path=join(dir,'test.db');let db=new SQLiteStore(path);try{const initial=db.read();const id=randomUUID();const c={id,revision:initial.revision,type:'kot' as const,payload:{orderId:initial.orders[0].id}};const state=db.execute(c);expect(state.jobs).toHaveLength(2);db.close();db=new SQLiteStore(path);expect(db.read()).toEqual(state);expect(db.execute(c)).toEqual(state);expect(db.read().outbox).toEqual([{id,eventId:id,attempts:0,status:'queued'}]);expect(()=>db.execute({id:randomUUID(),revision:state.revision,type:'pay',payload:{invoiceId:'missing',amount:1}})).toThrow();expect(db.read()).toEqual(state);}finally{db.close();rmSync(dir,{recursive:true,force:true});}});
 it('HTTP hub authenticates, validates payloads and returns revision conflicts',{timeout:15000},async()=>{const {app}=createHub(':memory:','test-secret');try{expect((await app.inject({method:'GET',url:'/v1/state'})).statusCode).toBe(401);const headers={authorization:'Bearer test-secret'};const response=await app.inject({method:'GET',url:'/v1/state',headers});expect(response.statusCode).toBe(200);expect((await app.inject({method:'POST',url:'/v1/commands',headers,payload:{type:'unknown'}})).statusCode).toBe(400);expect((await app.inject({method:'POST',url:'/v1/commands',headers,payload:{id:randomUUID(),revision:99,type:'kot',payload:{orderId:'sample-0'}}})).statusCode).toBe(409);}finally{await app.close();}});
});

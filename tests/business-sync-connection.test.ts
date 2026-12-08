import {it,expect,vi} from 'vitest';
import {createServer} from 'node:http';
import {SQLiteStore} from '../packages/db-sqlite/src/index';
import {BranchBusinessSync} from '../services/outlet-hub/src/business-sync';
it('does not launch repeated identity decryption while draining background batches',async()=>{
 const s=new SQLiteStore(':memory:',{empty:true,branchActivation:true}),local=s.read(),binding=JSON.stringify({restaurantId:local.tenantId,branchId:local.outletId,deviceSecret:'a'.repeat(64)});
 s.db.prepare('UPDATE pos_activation SET binding=? WHERE id=1').run(binding);const protect=vi.fn((value:string)=>value);
 const server=createServer(async(req,res)=>{let text='';for await(const c of req)text+=c;const {records}=JSON.parse(text);res.setHeader('content-type','application/json');res.end(JSON.stringify(records.map((r:any)=>({eventId:r.eventId,status:'accepted'}))));});await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));const address=server.address();if(!address||typeof address==='string')throw Error('No fixture address');
 const worker=new BranchBusinessSync(s,{url:'http://127.0.0.1:'+address.port,key:'sb_publishable_fixture',protect});
 try{await worker.tick();await worker.tick();expect(protect).toHaveBeenCalledTimes(1);expect(s.delivery.status().pending).toBe(0);s.db.prepare('UPDATE pos_activation SET binding=? WHERE id=1').run(JSON.stringify({...JSON.parse(binding),branchName:'Fictional Beach Road'}));await worker.tick();expect(protect).toHaveBeenCalledTimes(2);}finally{await worker.close();s.close();await new Promise<void>(resolve=>server.close(()=>resolve()));}
});

import Fastify from 'fastify';
import {randomBytes,timingSafeEqual} from 'node:crypto';
import {commandSchema} from '../../../packages/contracts/src/index';
import {SQLiteStore} from '../../../packages/db-sqlite/src/index';
export function createHub(path:string,token=randomBytes(32).toString('hex')){
 const store=new SQLiteStore(path),app=Fastify({logger:false,bodyLimit:1024*1024});
 app.addHook('onRequest',async(req,reply)=>{const value=String(req.headers.authorization||'').replace('Bearer ','');const a=Buffer.from(value),b=Buffer.from(token);if(a.length!==b.length||!timingSafeEqual(a,b))return reply.code(401).send({error:'Local hub authorization required'});});
 app.get('/v1/state',async()=>store.read());
 app.post('/v1/commands',async(req,reply)=>{try{return store.execute(commandSchema.parse(req.body));}catch(e){const message=e instanceof Error?e.message:'Invalid command';return reply.code(message.includes('Revision conflict')?409:400).send({error:message});}});
 app.addHook('onClose',async()=>store.close());return {app,store,token};
}

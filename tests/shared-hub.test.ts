import {it,expect} from 'vitest';
import {createServer} from 'vite';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createHub} from '../services/outlet-hub/src/server';
import {outletHubPlugin} from '../services/outlet-hub/src/vite-plugin';
import {randomUUID} from 'node:crypto';

it('normal Vite POS proxies the independent hub, and disconnection returns an error without opening a demo database',{timeout:30000},async()=>{
 const directory=mkdtempSync(join(tmpdir(),'shared-hub-')),previous={HUB_DATA_DIR:process.env.HUB_DATA_DIR,HUB_DB_PATH:process.env.HUB_DB_PATH,HUB_TOKEN:process.env.HUB_TOKEN,HUB_ADMIN_URL:process.env.HUB_ADMIN_URL};
 const hub=createHub(join(directory,'restaurant.db'),'shared-secret',{empty:true,demoStaff:true});let closed=false;
 await hub.app.listen({host:'127.0.0.1',port:0});const address=hub.app.server.address();if(!address||typeof address==='string')throw Error('No port');
 Object.assign(process.env,{HUB_DATA_DIR:directory,HUB_DB_PATH:join(directory,'restaurant.db'),HUB_TOKEN:'shared-secret',HUB_ADMIN_URL:`http://127.0.0.1:${address.port}`});
 const vite=await createServer({configFile:false,plugins:[outletHubPlugin(false)],server:{host:'127.0.0.1',port:0},logLevel:'silent'});
 try{
  await vite.listen();const a=vite.httpServer!.address();if(!a||typeof a==='string')throw Error('No Vite port');const base=`http://127.0.0.1:${a.port}/__hub`;
  const login=await (await fetch(base+'/v1/staff/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({staff:'Manager',pin:'2468'})})).json();
  const response=await fetch(base+'/v1/commands',{method:'POST',headers:{'content-type':'application/json','x-staff-session':login.session},body:JSON.stringify({id:randomUUID(),revision:hub.store.read().revision,type:'settings',payload:{restaurant:'One shared restaurant'}})});
  expect(response.status).toBe(200);expect(hub.store.read().settings.restaurant).toBe('One shared restaurant');
  expect((await (await fetch(base+'/v1/state')).json()).settings.restaurant).toBe('One shared restaurant');
  await hub.app.close();closed=true;
  const disconnected=await fetch(base+'/v1/state');expect(disconnected.status).toBe(503);expect((await disconnected.json()).error).toContain('Start pnpm hub');
 }finally{await vite.close();if(!closed)await hub.app.close();for(const [key,value] of Object.entries(previous)){if(value===undefined)delete process.env[key];else process.env[key]=value;}rmSync(directory,{recursive:true,force:true});}
});

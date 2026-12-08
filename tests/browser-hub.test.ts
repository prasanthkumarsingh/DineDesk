import {it,expect} from 'vitest';
import {createServer} from 'vite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {outletHubPlugin} from '../services/outlet-hub/src/vite-plugin';
it('development browser can authenticate, toggle all channels and restore its hub session',{timeout:30000},async()=>{
 const dir=mkdtempSync(join(tmpdir(),'browser-hub-')),previous=process.env.HUB_DB_PATH;process.env.HUB_DB_PATH=join(dir,'browser.db');
 const vite=await createServer({configFile:false,plugins:[outletHubPlugin()],server:{host:'127.0.0.1',port:0},logLevel:'silent'});
 try{await vite.listen();const address=vite.httpServer!.address();if(!address||typeof address==='string')throw Error('Missing server port');const base=`http://127.0.0.1:${address.port}/__hub`;
  const state=await (await fetch(base+'/v1/state')).json();const login=await (await fetch(base+'/v1/staff/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({staff:'Manager',pin:'2468'})})).json();
  const headers={'content-type':'application/json','x-staff-session':login.session};expect(login.permissions).toContain('menu-availability');expect((await (await fetch(base+'/v1/staff/session',{headers})).json()).actor).toBe('Manager');
  const response=await fetch(base+'/v1/commands',{method:'POST',headers,body:JSON.stringify({id:randomUUID(),revision:state.revision,type:'availability',payload:{tenantId:state.tenantId,outletId:state.outletId,menuId:state.menu[0].id,channel:'All',enabled:false,expected:Object.fromEntries(state.availability.filter((r:{menu_item_id:string})=>r.menu_item_id===state.menu[0].id).map((r:{channel:string;revision:number})=>[r.channel,r.revision]))}})});
  expect(response.status).toBe(200);const saved=await response.json();expect(saved.availability.filter((r:{menu_item_id:string})=>r.menu_item_id===state.menu[0].id).every((r:{is_enabled:boolean})=>!r.is_enabled)).toBe(true);
  expect((await fetch(base+'/v1/staff/login',{method:'POST',headers:{...headers,origin:'https://untrusted.example'},body:JSON.stringify({staff:'Manager',pin:'2468'})})).status).toBe(403);
 }finally{await vite.close();if(previous===undefined)delete process.env.HUB_DB_PATH;else process.env.HUB_DB_PATH=previous;rmSync(dir,{recursive:true,force:true});}
});

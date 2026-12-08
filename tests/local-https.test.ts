import {it,expect,vi} from 'vitest';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {createRequire} from 'node:module';
import {request} from 'node:https';
import {createServer} from 'node:net';
import {createHub} from '../services/outlet-hub/src/server';
import {lanAddresses} from '../services/outlet-hub/src/config';

it('one-click setup serves authenticated pinned HTTPS, blocks admin routes and restores identity after restart',async()=>{
 const host=lanAddresses()[0];if(!host)throw Error('LAN adapter required for this integration test');
 const listener=createServer();await new Promise<void>(resolve=>listener.listen(0,host,resolve));const port=(listener.address() as {port:number}).port;await new Promise<void>(resolve=>listener.close(()=>resolve()));
 vi.stubEnv('HUB_PUBLIC_URL','');vi.stubEnv('HUB_PAIRING_PORT',String(port));
 const directory=mkdtempSync(join(process.cwd(),'artifacts','https-test-'));
 const qr=createRequire(import.meta.url)('qrcode') as {toDataURL:(text:string,options:object)=>Promise<string>};
 const original=qr.toDataURL;let enrollment:{address:string;certificate:string;token:string};
 const spy=vi.spyOn(qr,'toDataURL').mockImplementation((text,options)=>{enrollment=JSON.parse(text);return original(text,options);});
 let hub=createHub(join(directory,'hub.db'),'admin');
 const headers={authorization:'Bearer admin','x-staff-session':''};
 const call=async(path:string,body?:Record<string,unknown>)=>hub.app.inject({url:path,method:body===undefined?'GET':'POST',headers,payload:body});
 const https=(path:string,body?:unknown,extra:Record<string,string>={})=>new Promise<{status:number;data:any}>((resolve,reject)=>{
  const req=request(enrollment.address+path,{agent:false,ca:enrollment.certificate,method:body===undefined?'GET':'POST',headers:{'content-type':'application/json',...extra},timeout:5000},res=>{let text='';res.on('data',chunk=>text+=chunk);res.on('end',()=>resolve({status:res.statusCode!,data:text?JSON.parse(text):null}));});req.on('error',error=>reject(Error(path+': '+error.message)));req.on('timeout',()=>req.destroy(Error('TLS request timed out')));if(body!==undefined)req.write(JSON.stringify(body));req.end();
 });
 try{
  expect((await call('/v1/pairing/setup',{})).statusCode).toBe(403);
  headers['x-staff-session']=(await call('/v1/staff/login',{staff:'Manager',pin:'2468'})).json().session;
  const setup=await call('/v1/pairing/setup',{});expect(setup.json(),setup.body).toMatchObject({ready:true});
  expect((await call('/v1/pairing',{})).statusCode).toBe(200);
  expect(enrollment!.certificate).toContain('BEGIN CERTIFICATE');
  expect((await https('/health')).data.service).toBe('outlet-hub');
  expect((await https('/v1/state')).status).toBe(404);
  expect((await https('/v1/waiter/state')).status).toBe(401);
  const kitchenSetup=(await call('/v1/kitchen-devices',{})).json();
  const kitchen=await https('/v1/kitchen/enroll',{token:kitchenSetup.url.split('#')[1],name:'Fictional kitchen tablet'});
  expect(kitchen.status).toBe(200);
  const kitchenHeaders={authorization:'Bearer '+kitchen.data.token};
  expect((await https('/v1/kitchen/state',undefined,kitchenHeaders)).status).toBe(200);
  expect((await https('/v1/waiter/state',undefined,kitchenHeaders)).status).toBe(401);
  const page=await new Promise<{body:string;type:string|undefined}>((resolve,reject)=>{request(enrollment.address+'/kitchen',{ca:enrollment.certificate,agent:false},res=>{let body='';res.on('data',c=>body+=c);res.on('end',()=>resolve({body,type:res.headers['content-type']}));}).on('error',reject).end();});
  expect(page.type).toContain('text/html');expect(page.body).toContain('Disconnected from branch hub');expect(page.body).not.toMatch(/https:\/\/.*cdn/);
  const device=await https('/v1/enrollment/redeem',{token:enrollment!.token});expect(device.status).toBe(200);
  expect((await https('/v1/enrollment/redeem',{token:enrollment!.token})).status).toBe(401);
  const deviceHeaders={authorization:'Bearer '+device.data.token};
  const staff=await https('/v1/waiter/login',{staff:'Meera',pin:'1234'},deviceHeaders);expect(staff.status).toBe(200);
  const snapshot=await https('/v1/waiter/state',undefined,{...deviceHeaders,'x-staff-session':staff.data.session});expect(snapshot.status).toBe(200);expect(snapshot.data.menu.length).toBeGreaterThan(0);
  await expect(new Promise((resolve,reject)=>{const req=request(enrollment!.address+'/health',res=>{res.resume();resolve(res.statusCode);});req.on('error',reject);req.end();})).rejects.toThrow();
  await hub.app.close();hub=createHub(join(directory,'hub.db'),'admin');await hub.app.ready();
  expect((await https('/health')).status).toBe(200);
  expect((await https('/v1/kitchen/state',undefined,kitchenHeaders)).status).toBe(200);
  expect((await https('/v1/waiter/login',{staff:'Meera',pin:'1234'},deviceHeaders)).status).toBe(200);
 }finally{await hub.app.close();spy.mockRestore();vi.unstubAllEnvs();rmSync(directory,{recursive:true,force:true});}
},30000);

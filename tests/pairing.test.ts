import {describe,it,expect,vi} from 'vitest';
import {createRequire} from 'node:module';
import {createHub} from '../services/outlet-hub/src/server';
import {pairingAddress} from '../services/outlet-hub/src/pairing';

describe('POS QR pairing',()=>{
 it('rejects unsafe or unusable phone origins',()=>{
  for(const address of [undefined,'http://192.168.1.2:4310','https://localhost','https://127.0.0.1','https://0.0.0.0','https://user:password@pos.example','https://pos.example/path'])expect(pairingAddress(address)).toBeUndefined();
  expect(pairingAddress('https://pos.example:4310/')).toBe('https://pos.example:4310');
 });
 it('requires Manager, generates a scannable single-use QR, and invalidates the previous QR',async()=>{
  vi.stubEnv('HUB_PUBLIC_URL','https://pos.example');
  const qr=createRequire(import.meta.url)('qrcode') as {toDataURL:(text:string,options:object)=>Promise<string>};
  const original=qr.toDataURL;let payload='';
  const spy=vi.spyOn(qr,'toDataURL').mockImplementation((text:string,options:object)=>{payload=text;return original(text,options);});
  const {app}=createHub(':memory:','admin');
  const headers={authorization:'Bearer admin','x-staff-session':''};
  try{
   expect((await app.inject({method:'POST',url:'/v1/pairing',headers,payload:{}})).statusCode).toBe(403);
   const login=await app.inject({method:'POST',url:'/v1/staff/login',headers,payload:{staff:'Manager',pin:'2468'}});headers['x-staff-session']=login.json().session;
   expect((await app.inject({url:'/v1/pairing',headers})).json().ready).toBe(true);
   const first=await app.inject({method:'POST',url:'/v1/pairing',headers,payload:{}});const old=JSON.parse(payload);
   expect(first.statusCode).toBe(200);expect(first.json().image).toMatch(/^data:image\/png;base64,/);expect(first.headers['cache-control']).toBe('no-store');expect(first.json().expiresAt-Date.now()).toBeGreaterThan(110000);
   await app.inject({method:'POST',url:'/v1/pairing',headers,payload:{}});const current=JSON.parse(payload);expect(current.address).toBe('https://pos.example');
   const redeem=(token:string)=>app.inject({method:'POST',url:'/v1/enrollment/redeem',payload:{token}});
   expect((await redeem(old.token)).statusCode).toBe(401);
   expect((await redeem(current.token)).statusCode).toBe(200);
   expect((await redeem(current.token)).statusCode).toBe(401);
  }finally{await app.close();spy.mockRestore();vi.unstubAllEnvs();}
 });
 it('explains one-time setup instead of producing a broken or insecure QR',async()=>{
  vi.stubEnv('HUB_PUBLIC_URL','http://192.168.1.2:4310');const {app}=createHub(':memory:','admin');
  try{
   const login=await app.inject({method:'POST',url:'/v1/staff/login',headers:{authorization:'Bearer admin'},payload:{staff:'Manager',pin:'2468'}});
   const headers={authorization:'Bearer admin','x-staff-session':login.json().session};
   expect((await app.inject({url:'/v1/pairing',headers})).json().ready).toBe(false);
   expect((await app.inject({method:'POST',url:'/v1/pairing',headers,payload:{}})).statusCode).toBe(409);
  }finally{await app.close();vi.unstubAllEnvs();}
 });
});

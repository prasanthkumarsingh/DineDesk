import type {Plugin} from 'vite';
import {resolve} from 'node:path';
import {createHub} from './server';
import {hubConfig} from './config';

// The development browser uses the same transactional hub as the desktop.
// The device bearer token stays in this server process, never in the browser bundle.
export function outletHubPlugin(embedded=true):Plugin{
 let hub:ReturnType<typeof createHub>|undefined,closing:Promise<void>|undefined;
 const stop=()=>closing??=(hub?.app.close()??Promise.resolve());
 return {name:'dinedesk-local-hub',apply:'serve',closeBundle:stop,async configureServer(server){
 const config=embedded?undefined:hubConfig();
 const local=embedded?(hub=createHub(process.env.HUB_DB_PATH||resolve('dinedesk-dev.db'),process.env.HUB_TOKEN)):undefined;
 if(local&&process.env.HUB_DEVICE_PORT){if(!process.env.HUB_TOKEN)throw new Error('Set HUB_TOKEN before exposing the device API');await local.app.listen({host:'127.0.0.1',port:Number(process.env.HUB_DEVICE_PORT)});}
 server.httpServer?.once('close',()=>{void stop();});
 server.middlewares.use('/__hub',async(req,res)=>{
  const origin=req.headers.origin;
  if(!/^(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/.test(req.headers.host||'')){res.statusCode=403;res.end('Loopback host required');return;}
  if(req.headers['sec-fetch-site']==='cross-site'||origin&&origin!==`http://${req.headers.host}`){res.statusCode=403;res.end('Same-origin hub access required');return;}
  try{
   let body='';for await(const chunk of req){body+=chunk;if(Buffer.byteLength(body)>1024*1024){res.statusCode=413;res.end('Request too large');return;}}
   const headers={authorization:`Bearer ${local?.token||config!.token}`,'x-staff-session':String(req.headers['x-staff-session']||''),...(body?{'content-type':'application/json'}:{})};
   if(local){const response=await local.app.inject({method:req.method as 'GET'|'POST',url:req.url||'/',headers,payload:body||undefined});res.statusCode=response.statusCode;res.setHeader('content-type','application/json');res.end(response.body);}
   else {const response=await fetch((process.env.HUB_ADMIN_URL||`http://127.0.0.1:${config!.port}`)+(req.url||'/'),{method:req.method,headers,body:body||undefined,signal:AbortSignal.timeout(10000)});res.statusCode=response.status;res.setHeader('content-type','application/json');res.end(await response.text());}
  }catch(e){res.statusCode=503;res.setHeader('content-type','application/json');res.end(JSON.stringify({error:'Local hub unavailable. Start pnpm hub in a separate terminal; check HUB_ADMIN_URL and port.'}));}
 });
}};}

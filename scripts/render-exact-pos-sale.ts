import {spawn} from 'node:child_process';
import {existsSync,readFileSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {createRequire} from 'node:module';
import {createServer} from 'vite';
import type {createHub} from '../services/outlet-hub/src/server';

type FloorFixture={restaurantId:string;branchId:string;rpc:(name:string,params:Record<string,unknown>)=>unknown};
export async function renderExactPos(hub:ReturnType<typeof createHub>,root:string,phase:'bill'|'pay',floor?:FloorFixture){
 await hub.app.listen({host:'127.0.0.1',port:0});
 const hubAddress=hub.app.server.address();
 if(!hubAddress||typeof hubAddress==='string')throw Error('Disposable hub address not available');
 const previous={url:process.env.HUB_ADMIN_URL,token:process.env.HUB_TOKEN};
 process.env.HUB_ADMIN_URL='http://127.0.0.1:'+hubAddress.port;process.env.HUB_TOKEN=hub.token;
 const requireAdmin=createRequire(resolve('apps/company-admin/package.json'));
 const modulePath=join(root,'rendered-floor.tsx');
 if(floor)writeFileSync(modulePath,`
 import React from 'react';
 import {createRoot} from 'react-dom/client';
 import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
 import {FloorTables} from '../../../apps/company-admin/src/FloorTables';
 import '../../../apps/company-admin/src/style.css';
 import '../../../apps/company-admin/src/cloud.css';
 const restaurant={id:${JSON.stringify(floor.restaurantId)},name:'Exact sale restaurant',
  branches:[{id:${JSON.stringify(floor.branchId)},name:'Exact sale fixture'}]};
 const db={rpc:async(name,params)=>await (await fetch('/test-floor-rpc',{method:'POST',body:JSON.stringify({name,params})})).json()};
 createRoot(document.getElementById('root')).render(<QueryClientProvider client={new QueryClient()}><main className="owner-main"><FloorTables db={db} restaurant={restaurant}/></main></QueryClientProvider>);
 `);
 const vite=await createServer({configFile:resolve('apps/pos-desktop/vite.config.ts'),cacheDir:join(root,'exact-pos-vite'),
  resolve:{dedupe:['react','react-dom'],alias:{'@tanstack/react-query':requireAdmin.resolve('@tanstack/react-query').replace('.cjs','.js')}},
  plugins:floor?[{name:'rendered-exact-floor-fixture',configureServer(server){
   server.middlewares.use('/test-floor-page',async(_request,response)=>{
    response.setHeader('content-type','text/html');
    const html='<html><head></head><body><div id="root"></div><script type="module" src="/@fs/'+modulePath.replaceAll('\\','/')+'"></script></body></html>';
    response.end(await server.transformIndexHtml('/test-floor-page',html));
   });
   server.middlewares.use('/test-floor-rpc',async(request,response)=>{
    let body='';for await(const chunk of request)body+=chunk;
    response.setHeader('content-type','application/json');
    try{
     const {name,params}=JSON.parse(body);
     if(!['read_branch_floor','save_branch_floor'].includes(name)||params.target_restaurant!==floor.restaurantId||params.target_branch!==floor.branchId)
      throw Error('Wrong disposable fixture scope');
     response.end(JSON.stringify({data:floor.rpc(name,params)}));
    }catch(error){response.end(JSON.stringify({error:{message:error instanceof Error?error.message:String(error)}}));}
   });
  }}]:[], server:{host:'127.0.0.1',port:0},logLevel:'silent'});
 await vite.listen();
 const address=vite.httpServer!.address();
 if(!address||typeof address==='string')throw Error('Disposable POS renderer address not available');
 const profile=join(root,'exact-pos-chrome-'+phase),chrome='C:/Program Files/Google/Chrome/Application/chrome.exe';
 const child=spawn(chrome,['--headless=new','--disable-gpu','--no-first-run','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{windowsHide:true,stdio:'ignore'});
 let socket:WebSocket|undefined,sequence=0;
 const commands=new Map<number,(message:any)=>void>();
 const wait=async(label:string,check:()=>unknown|Promise<unknown>)=>{
  const deadline=Date.now()+45000;
  while(Date.now()<deadline){
   try{if(await check())return;}catch(error){
    if(!(error instanceof Error)||!/navigated|context/.test(error.message))throw error;
   }
   await new Promise(resolve=>setTimeout(resolve,100));
  }
  throw Error('Rendered POS timed out at '+label);
 };
 const cdp=(method:string,params:unknown={})=>new Promise<any>((resolve,reject)=>{
  const id=++sequence;
  const timer=setTimeout(()=>{commands.delete(id);reject(Error('Chrome timed out at '+method));},20000);
  commands.set(id,message=>{clearTimeout(timer);message.error?reject(Error(message.error.message)):resolve(message.result);});
  socket!.send(JSON.stringify({id,method,params}));
 });
 const evaluate=async(expression:string)=>{
  const result=await cdp('Runtime.evaluate',{expression,returnByValue:true});
  if(result.exceptionDetails)throw Error(result.exceptionDetails.exception?.description||result.exceptionDetails.text);
  return result.result.value;
 };
 const tryClick=(label:string)=>evaluate(`(()=>{const button=[...document.querySelectorAll('button')].find(el=>!el.disabled&&el.textContent.trim()===${JSON.stringify(label)});if(!button)return false;button.click();return true})()`);
 const click=(label:string)=>wait(label+' button',()=>tryClick(label));
 const field=(selector:string,value:string)=>evaluate(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});if(!el)return false;const proto=el instanceof HTMLSelectElement?HTMLSelectElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(proto,'value').set.call(el,${JSON.stringify(value)});el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));return true})()`);
 const rendered=(selector:string)=>evaluate('!!document.querySelector('+JSON.stringify(selector)+')');
 const shot=async(name:string)=>writeFileSync(join(root,name),Buffer.from((await cdp('Page.captureScreenshot',{format:'png'})).data,'base64'));
 try{
  const portFile=join(profile,'DevToolsActivePort');
  await wait('Chrome startup',()=>existsSync(portFile));
  const port=readFileSync(portFile,'utf8').split('\n')[0].trim();
  const page=await (await fetch('http://127.0.0.1:'+port+'/json/new?about:blank',{method:'PUT'})).json();
  socket=new WebSocket(page.webSocketDebuggerUrl);
  await new Promise<void>((resolve,reject)=>{socket!.onopen=()=>resolve();socket!.onerror=reject;});
  socket.onmessage=event=>{
   const message=JSON.parse(String(event.data));
   if(message.method==='Runtime.exceptionThrown')console.error(message.params.exceptionDetails.exception?.description||message.params.exceptionDetails.text);
   commands.get(message.id)?.(message);commands.delete(message.id);
  };
  await cdp('Page.enable');
  await cdp('Runtime.enable');
  await cdp('Emulation.setDeviceMetricsOverride',{width:1250,height:850,deviceScaleFactor:1,mobile:false});
  if(floor){
   await cdp('Page.navigate',{url:'http://127.0.0.1:'+address.port+'/test-floor-page'});
   await wait('owner floor loaded',async()=>{
    if(await rendered('input[placeholder="Table 01"]'))return true;
    if(await evaluate("document.querySelector('select')?.value===''"))await field('select',floor.branchId);
    return false;
   });
   if(phase==='bill'){
    await field('input[placeholder="AC Hall"]','Room');
    await field('input[placeholder="Table 01"]','Fixture T01');
    await field('.floor-reason input','Fixture offline floor edit');
    await field('.floor-create input[type=number]','2');
    await click('Create table');
    await wait('owner pending acknowledgement',()=>evaluate("document.body.innerText.includes('Waiting for counter')"));
    await shot('exact-owner-floor-waiting.png');
   }else{
    await wait('acknowledged floor on Owner Portal',()=>evaluate("document.body.innerText.includes('Applied at counter')&&document.body.innerText.includes('Fixture T01')"));
    await shot('exact-owner-floor-applied.png');
   }
  }
  await cdp('Page.navigate',{url:'http://127.0.0.1:'+address.port+'/'});
  await wait('staff sign-in',async()=>{
   if(await rendered('button.staff'))return true;
   if(await rendered('select option[value="fixture-cashier"]')){
    await field('.login select','fixture-cashier');await field('.login input[type=password]','7539');await tryClick('Sign in');
   }
   return false;
  });
  if(phase==='bill'){
   await click('Open shift');await wait('shift form',()=>rendered('input[name=opening]'));
   await field('input[name=opening]','0');await click('Open cash shift');
   await wait('cash shift opened',()=>hub.store.read().shifts.some(row=>!row.closed));
   await wait('order menu',async()=>{
    if(await rendered('#item-search'))return true;
    // The hub can commit the shift before the renderer releases the previous write.
    await evaluate('document.querySelector(\'button[aria-label="Open table Sale table"]\')?.click()');
    return false;
   });
   for(const [name,quantity,index] of [['Tea','2',1],['Dosa','1',2]] as const){
    await field('#item-search',name);
    await evaluate(`[...document.querySelectorAll('button.food-card')].find(el=>el.querySelector('h4')?.textContent===${JSON.stringify(name)}).click()`);
    await wait(name+' quantity',()=>rendered('[role=dialog] input[name=qty]'));
    await field('[role=dialog] input[name=qty]',quantity);await click('Add item');
    await wait(name+' draft saved',()=>hub.store.read().orders[0]?.lines.some(line=>line.name===name));
    await click('Send KOT');await wait('KOT '+index,()=>hub.store.read().tickets.filter(ticket=>!ticket.kind).length===index);
   }
   await click('Bill & pay');await wait('bill form',()=>evaluate("document.body.innerText.includes('Issue locked invoice')"));
   await click('Issue locked invoice');await wait('bill issued',()=>hub.store.read().invoices.length===1);
   await wait('payment dialog',()=>rendered('[role=dialog] input[name=amount]'));
   await click('Print customer bill');await wait('counter bill',()=>hub.store.read().tickets.some(ticket=>ticket.kind==='bill'));
   await click('Print customer bill');
   await shot('exact-pos-unpaid.png');
  }else{
   if(floor)await wait('synced table on POS',()=>rendered('button[aria-label="Open table Fixture T01"]'));
   await evaluate("location.hash='#/orders'");
   await wait('issued invoices',()=>evaluate("document.body.innerText.includes('INV-00001')"));
   const openPayment=()=>evaluate(`[...document.querySelectorAll('tr')].find(row=>row.cells[0]?.textContent==='INV-00001')?.querySelector('button').click()`);
   await wait('payment form',async()=>{
    if(await rendered('[role=dialog] input[name=amount]'))return true;
    await openPayment();return false;
   });
   await field('[role=dialog] input[name=amount]','40');
   await field('[role=dialog] input[name=received]','50');await click('Record Cash payment');
   await wait('cash recorded',()=>hub.store.read().invoices[0]?.payments.length===1);
   await wait('send remaining UPI from the payment form',async()=>{
    if(hub.store.read().invoices[0]?.payments.length===2)return true;
    if(!await rendered('[role=dialog] input[name=amount]')){await openPayment();return false;}
    if(!await rendered('[role=dialog] input[name=reference]')){await tryClick('UPI');return false;}
    await field('[role=dialog] input[name=amount]','60');
    await field('[role=dialog] input[name=reference]','fixture reference');
    return tryClick('Record UPI payment');
   });
   await wait('UPI recorded',()=>hub.store.read().invoices[0]?.payments.length===2);
   await shot('exact-pos-paid.png');
  }
 }catch(error){
  if(socket)console.error(await evaluate('document.body?.innerText.slice(0,1200)').catch(()=>null));
  throw error;
 }finally{
  socket?.close();child.kill();await vite.close();
  if(previous.url===undefined)delete process.env.HUB_ADMIN_URL;else process.env.HUB_ADMIN_URL=previous.url;
  if(previous.token===undefined)delete process.env.HUB_TOKEN;else process.env.HUB_TOKEN=previous.token;
 }
}

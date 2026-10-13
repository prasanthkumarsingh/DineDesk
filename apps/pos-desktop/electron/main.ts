import {app,BrowserWindow,ipcMain} from 'electron';
import {join} from 'node:path';
import {mkdirSync,writeFileSync} from 'node:fs';
import {createHub} from '../../../services/outlet-hub/src/server';
import {commandSchema} from '../../../packages/contracts/src/index';
let hub:ReturnType<typeof createHub>;let win:BrowserWindow;
const smoke=process.argv.includes('--smoke-test');
if(smoke){const dataPath=join(process.cwd(),'artifacts','smoke-data');mkdirSync(dataPath,{recursive:true});app.setPath('userData',dataPath);}
app.whenReady().then(async()=>{
 hub=createHub(join(app.getPath('userData'),'dinedesk.db'));await hub.app.listen({host:'127.0.0.1',port:0});const address=hub.app.server.address();if(!address||typeof address==='string')throw new Error('Hub failed');const base=`http://127.0.0.1:${address.port}`;
 const request=async(path:string,body?:unknown)=>{const response=await fetch(base+path,{method:body?'POST':'GET',headers:{authorization:`Bearer ${hub.token}`,'content-type':'application/json'},body:body?JSON.stringify(body):undefined});const data=await response.json();if(!response.ok)throw new Error(data.error);return data;};
 const validateSender=(event:Electron.IpcMainInvokeEvent)=>{if(event.sender!==win.webContents||event.senderFrame!==win.webContents.mainFrame)throw new Error('Unauthorized IPC sender');};
 ipcMain.handle('state:read',(event)=>{validateSender(event);return request('/v1/state');});ipcMain.handle('command:execute',(event,c)=>{validateSender(event);return request('/v1/commands',commandSchema.parse(c));});
 win=new BrowserWindow({width:1366,height:768,minWidth:1024,minHeight:700,show:!smoke,title:'DineDesk POS',backgroundColor:'#f7f8fa',webPreferences:{preload:join(__dirname,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true}});
 win.webContents.setWindowOpenHandler(()=>({action:'deny'}));win.webContents.on('will-navigate',(event,url)=>{if(url!==win.webContents.getURL())event.preventDefault();});
 if(process.env.DINEDESK_DEV_URL)await win.loadURL('http://127.0.0.1:5173');else await win.loadFile(join(__dirname,'../dist/index.html'));
 if(smoke){try{
  const waitFor=async(selector:string)=>win.webContents.executeJavaScript(`new Promise((resolve,reject)=>{const until=Date.now()+10000;const tick=()=>{if(document.querySelector(${JSON.stringify(selector)}))resolve(true);else if(Date.now()>until)reject(new Error('UI did not render'));else setTimeout(tick,50);};tick();})`);
  await waitFor('.login-panel');const check=await win.webContents.executeJavaScript("(async()=>({node:typeof require,bridge:typeof window.dinedesk,revision:(await window.dinedesk.read()).revision}))()");if(check.node!=='undefined'||check.bridge!=='object')throw new Error('Renderer isolation / bridge failed');
  await win.webContents.executeJavaScript("(async()=>{const s=await window.dinedesk.read();if(!s.shifts.some(x=>!x.closed))await window.dinedesk.execute({id:crypto.randomUUID(),revision:s.revision,type:'shiftOpen',payload:{opening:200000}});})()");
  await win.webContents.executeJavaScript("sessionStorage.setItem('dinedesk-staff','Meera')");win.webContents.reload();await waitFor('.table-grid');
  const dir=join(process.cwd(),'artifacts');await new Promise(resolve=>setTimeout(resolve,400));writeFileSync(join(dir,'tables-desktop.png'),(await win.webContents.capturePage()).toPNG());
  await win.webContents.executeJavaScript("document.querySelector('.table-card.occupied').click()");await waitFor('.order-layout');await new Promise(resolve=>setTimeout(resolve,400));writeFileSync(join(dir,'order-desktop.png'),(await win.webContents.capturePage()).toPNG());
  const checkLayout=async()=>{const metrics=await win.webContents.executeJavaScript("({bottom:document.querySelector('.order-buttons').getBoundingClientRect().bottom,height:innerHeight,width:innerWidth,scroll:document.documentElement.scrollWidth})");if(metrics.bottom>metrics.height||metrics.scroll>metrics.width)throw new Error(`Order controls out of viewport: ${JSON.stringify(metrics)}`);console.log('LAYOUT_PASS',JSON.stringify(metrics));};await checkLayout();
  win.setSize(1024,768);await new Promise(resolve=>setTimeout(resolve,400));await checkLayout();writeFileSync(join(dir,'order-tablet.png'),(await win.webContents.capturePage()).toPNG());
  console.log('ELECTRON_SMOKE_PASS',JSON.stringify(check));await hub.app.close();app.exit(0);
 }catch(e){console.error('ELECTRON_SMOKE_FAIL',e);await hub.app.close();app.exit(1);}}
});
app.on('window-all-closed',()=>app.quit());app.on('before-quit',()=>{void hub?.app.close();});

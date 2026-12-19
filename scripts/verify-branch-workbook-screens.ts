import {strict as assert} from 'node:assert';
import {createRequire} from 'node:module';
import {execFileSync, spawn} from 'node:child_process';
import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {createServer as createHTTP} from 'node:http';
import {join, relative, resolve, sep} from 'node:path';
import {createServer} from 'vite';
import {createHub} from '../services/outlet-hub/src/server';
import {setStaffPin} from '../services/outlet-hub/src/auth';
import {roleTemplate} from '../packages/contracts/src/branch-config';

const database = process.env.DINEDESK_TEST_DATABASE;
const pgPort = process.env.DINEDESK_TEST_PG_PORT;
if (!database?.startsWith('dinedesk_branch_') || !database.endsWith('_test') || !pgPort) {
    throw Error('Select the disposable database populated by verify-historical-sales.ts --branch-workbook');
}
const root = resolve('artifacts', 'branch-workbook-screens-' + Date.now());
mkdirSync(root, {recursive: true});
const path = (name: string) => join(root, name);
const [actor, owner, restaurantId, branchId] = [1, 2, 3, 4].map(n => '47200000-0000-4000-8000-00000000000' + n);
const restaurant = {id: restaurantId, name: 'Harbour disposable fixture', branches: [{id: branchId, name: 'Pilot counter test'}]};
const quote = (value: string) => "'" + value.replaceAll("'", "''") + "'";
const sql = (input: string) => execFileSync(resolve(process.env.DINEDESK_TEST_PSQL ??
    'artifacts/postgres-runtime/pgsql/bin/psql.exe'),
    ['-h','127.0.0.1','-p',pgPort,'-d',database,'-U','postgres','-XqAt','-v','ON_ERROR_STOP=1','-f','-'],
    {input, encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024,
        env: {...process.env, PGCLIENTENCODING:'UTF8'}, stdio: ['pipe','pipe','pipe']}).trim();
const adminRPCs = new Set(['branch_workbook_targets','branch_workbook_status','import_branch_workbook','company_sales_report','read_imported_bill']);
const ownerRPCs = new Set(['owner_sales_report','read_imported_bill','read_branch_floor']);
const hubRPCs = new Set(['hub_floor_exchange','hub_owner_pos_access','hub_staff_exchange','hub_branch_configuration_status',
    'hub_business_exchange','hub_business_read']);
const allowed = {admin:adminRPCs, owner:ownerRPCs, hub:hubRPCs};
let counterOnline = false;
const argument = (v: unknown) => v === null ? 'null' : typeof v === 'number' ? String(v) :
    typeof v === 'string' ? quote(v) : quote(JSON.stringify(v));
const cloud = createHTTP(async (req, res) => {
    const url = new URL(req.url!, 'http://127.0.0.1');
    const [scope, , , , fn] = url.pathname.split('/').filter(Boolean);
    if (scope === 'hub' && !counterOnline) {
        res.writeHead(503, {'content-type':'application/json'}).end('{"message":"Disposable counter is offline"}');
        return;
    }
    try {
        res.setHeader('content-type','application/json');
        const user = scope === 'admin' ? actor : owner;
        let query: string;
        if (url.pathname === '/owner/policy') {
            query = `select to_jsonb(p) from public.owner_branch_policy p where branch_id='${branchId}'`;
        } else {
            if (!allowed[scope as keyof typeof allowed]?.has(fn)) throw Error('Unknown fixture RPC');
            let body = '';
            for await (const chunk of req) body += chunk;
            const args = Object.entries(JSON.parse(body)).map(([name,v]) => {
                if (!/^[a-z_]+$/.test(name)) throw Error('Invalid argument');
                return name + '=>' + argument(v);
            }).join(',');
            query = fn === 'hub_branch_configuration_status'
                ? `select public.${fn}(${args}); select 'null'`
                : `select coalesce(to_jsonb(public.${fn}(${args})),'null')`;
        }
        const role = scope === 'hub' ? 'anon' : 'authenticated';
        const result = sql(`begin; set local role ${role}; set local "request.jwt.claim.sub"='${user}'; ${query}; commit;`);
        res.end(fn === 'hub_branch_configuration_status' ? 'null' : result || 'null');
    } catch (e) {
        const message = e && typeof e === 'object' && 'stderr' in e ? String(e.stderr) : String(e);
        console.error('Fixture request failed', url.pathname, message);
        res.writeHead(400).end(JSON.stringify({message}));
    }
});
const address = (server: {address: () => string | {port: number} | null}) => {
    const result = server.address();
    assert(result && typeof result !== 'string');
    return 'http://127.0.0.1:' + result.port;
};
await new Promise<void>(done => cloud.listen(0,'127.0.0.1',done));

assert.equal(sql('select count(*) from public.historical_sales_imports'), '0');
const staff = [{id:'workbook-manager',name:'Workbook Manager',role:'Manager',active:true,permissions:roleTemplate('Manager')},
    {id:'workbook-waiter',name:'Workbook Waiter',role:'Waiter',active:true,permissions:roleTemplate('Waiter')}];
sql(`update public.owner_branch_policy set policy=jsonb_set(policy,'{staff}',${quote(JSON.stringify(staff))})
 where branch_id='${branchId}'`);
const hub = createHub(path('branch.db'),'workbook-fixture',{empty:true,tenantId:restaurantId,outletId:branchId,
    activation:{url:address(cloud)+'/hub',key:'fixture',protect:v=>v}});
hub.store.bindActivatedBranch({restaurantId,branchId},JSON.stringify({restaurantId,branchId,restaurantName:restaurant.name,
    branchName:restaurant.branches[0].name,deviceSecret:'b'.repeat(64)}));
setStaffPin(hub.store,staff[0].id,'7461');
setStaffPin(hub.store,staff[1].id,'7462');
await hub.app.listen({host:'127.0.0.1',port:0});
Object.assign(process.env,{HUB_ADMIN_URL:address(hub.app.server),HUB_TOKEN:hub.token,HUB_DB_PATH:path('unused.db')});

writeFileSync(path('index.html'),'<meta charset="utf-8"><div id="root"></div><script type="module" src="./screen.tsx"></script>');
writeFileSync(path('screen.tsx'),`
import {createRoot} from 'react-dom/client';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {BranchWorkbook} from '/apps/company-admin/src/BranchWorkbook';
import {FloorTables} from '/apps/company-admin/src/FloorTables';
import {StaffPermissions} from '/apps/company-admin/src/StaffPermissions';
import {OwnerSales} from '/apps/company-admin/src/OwnerSales';
import '/apps/company-admin/src/style.css';
import '/apps/company-admin/src/cloud.css';
import '/apps/company-admin/src/historical-sales.css';
const page=new URLSearchParams(location.search).get('screen');
const scope=page==='import'||page==='company-report'?'admin':'owner';
async function request(path,params) {
  const response=await fetch('/fixture/'+scope+path,params&&{method:'POST',body:JSON.stringify(params)});
  const data=await response.json();
  if(!response.ok)throw Error(data.message);
  return data;
}
const rpc=(name,params)=>request('/rest/v1/rpc/'+name,params??{});
const db={rpc:async(name,params)=>{try{return {data:await rpc(name,params)};}catch(error){return {error};}},
 from:()=>{const query={select:()=>query,eq:()=>query,abortSignal:()=>query,
 maybeSingle:async()=>({data:await request('/policy')})};return query;}};
const restaurant=${JSON.stringify(restaurant)};
const userId=scope==='admin'?'${actor}':'${owner}';
const screen=page==='import'?<BranchWorkbook rpc={rpc} userId={userId}/>:
 page==='floor'?<FloorTables db={db} restaurant={restaurant}/>:
 page==='menu'?<StaffPermissions db={db} restaurant={restaurant} section="settings"/>:
 <OwnerSales db={db} restaurant={restaurant} userId={userId} company={scope==='admin'}/>;
createRoot(document.querySelector('#root')).render(<QueryClientProvider client={new QueryClient()}><main className="owner-main">{screen}</main></QueryClientProvider>);
`);
const appRequire = createRequire(resolve('apps/company-admin/package.json'));
const portal = await createServer({configFile:false,cacheDir:path('portal-cache'),optimizeDeps:{entries:[path('index.html')]},
    esbuild:{jsx:'automatic'},resolve:{dedupe:['react','react-dom'],
        alias:{'@tanstack/react-query':appRequire.resolve('@tanstack/react-query').replace('.cjs','.js')}},
    server:{host:'127.0.0.1',port:0,watch:{ignored:['**/artifacts/**']},
        proxy:{'/fixture':{target:address(cloud),rewrite:url=>url.replace(/^\/fixture/,'')}}},logLevel:'silent'});
const pos = await createServer({configFile:resolve('apps/pos-desktop/vite.config.ts'),cacheDir:path('pos-cache'),
    server:{host:'127.0.0.1',port:0},logLevel:'silent'});
await portal.listen();
await pos.listen();
const chrome = process.env.DINEDESK_TEST_BROWSER ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const profile = path('chrome');
const browser = spawn(chrome,['--headless=new','--disable-gpu','--no-first-run','--remote-debugging-port=0',
    '--user-data-dir='+profile,'about:blank'],{windowsHide:true,stdio:'ignore'});
let socket: WebSocket | undefined;
let sequence = 0;
const pending = new Map<number, (message:any)=>void>();
async function wait(label: string, condition:()=>unknown|Promise<unknown>) {
    const end = Date.now()+90000;
    while (Date.now()<end) {
        if (await condition()) return;
        await new Promise(resolve=>setTimeout(resolve,150));
    }
    throw Error('Timed out waiting for '+label);
}
const send = (method:string, params:unknown={}) => new Promise<any>((done,reject)=>{
    const id=++sequence;
    const timeout=setTimeout(()=>{pending.delete(id);reject(Error('Browser command timed out '+method));},10000);
    pending.set(id,message=>{clearTimeout(timeout);message.error?reject(Error(message.error.message)):done(message.result);});
    socket!.send(JSON.stringify({id,method,params}));
});
async function evaluate(expression:string) {
    const reply=await send('Runtime.evaluate',{expression,returnByValue:true});
    if(reply.exceptionDetails)throw Error(reply.exceptionDetails.exception?.description ?? reply.exceptionDetails.text);
    return reply.result.value;
}
const contains = (value:string) => evaluate('document.body?.innerText.includes('+JSON.stringify(value)+')');
const screen = (name:string) => send('Page.navigate',{url:address(portal.httpServer!)+'/'+
    relative(resolve('.'),path('index.html')).split(sep).join('/')+'?screen='+name});
const shot = async (name:string) => writeFileSync(path(name+'.png'),
    Buffer.from((await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false})).data,'base64'));
const click = (label:string,selector='button') => evaluate(`[...document.querySelectorAll(${JSON.stringify(selector)})]
   .find(el=>el.textContent.trim()===${JSON.stringify(label)})?.click()`);
const field = (selector:string,value:string) => evaluate(`(()=>{
 const e=document.querySelector(${JSON.stringify(selector)});
 const prototype=e instanceof HTMLSelectElement?HTMLSelectElement.prototype:HTMLInputElement.prototype;
 Object.getOwnPropertyDescriptor(prototype,'value').set.call(e,${JSON.stringify(value)});
 e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));
})()`);
const hubCall = (method:'GET'|'POST',url:string,headers:Record<string,string>,payload?:object) =>
    hub.app.inject({method,url,headers,payload});
async function uploadWorkbook() {
    await screen('import');
    await wait('workbook targets',()=>evaluate('document.querySelector("select option[value] + option")?.value'));
    await field('label:first-of-type select',restaurantId);
    await field('label:nth-of-type(2) select',branchId);
    await wait('workbook scope',()=>evaluate('!!document.querySelector("[name=workbook-scope]")'));
    await field('[name=workbook-scope]','full');
    const document=await send('DOM.getDocument');
    const input=await send('DOM.querySelector',{nodeId:document.root.nodeId,selector:'input[type=file]'});
    await send('DOM.setFileInputFiles',{nodeId:input.nodeId,files:[resolve('apps/company-admin/public/workbooks/DineDesk_Branch_Six_Months.xlsx')]});
    await wait('preview button enabled',()=>evaluate(`[...document.querySelectorAll('button')].some(el=>el.textContent==='Preview workbook'&&!el.disabled)`));
    await click('Preview workbook');
}
try {
    await wait('browser',()=>existsSync(join(profile,'DevToolsActivePort')));
    const chromePort=readFileSync(join(profile,'DevToolsActivePort'),'utf8').split('\n')[0];
    const target=await (await fetch('http://127.0.0.1:'+chromePort+'/json/new?about:blank',{method:'PUT'})).json();
    socket=new WebSocket(target.webSocketDebuggerUrl);
    await new Promise<void>((done,reject)=>{socket!.onopen=()=>done();socket!.onerror=reject;});
    socket.onmessage=event=>{const message=JSON.parse(String(event.data));pending.get(message.id)?.(message);pending.delete(message.id);};
    await send('Page.enable');
    await send('Emulation.setDeviceMetricsOverride',{width:1440,height:1050,deviceScaleFactor:1,mobile:false});
    await uploadWorkbook();
    await wait('setup and sales preview',async()=>await contains('Branch setup')&&await contains('4,37,886.75'));
    await shot('company-admin-preview');
    await click('Confirm import into Pilot counter test');
    await wait('waiting for counter',()=>contains('Waiting for counter'));
    await shot('company-admin-waiting');
    counterOnline=true;
    await hub.staffControl.tick();
    await hub.staffControl.tick();
    await wait('menu and floor on counter',()=>hub.store.read().menu.some(item=>item.id==='SKU-1')&&hub.store.read().tables.some(t=>t.id==='T01'));
    await wait('acknowledgement displayed',()=>contains('Applied at counter'));
    await shot('company-admin-applied');
    const before = hub.store.read();
    assert.deepEqual([before.orders.length,before.invoices.length,before.tickets.length,before.jobs.length,before.shifts.length],[0,0,0,0,0]);
    for(const name of ['owner-report','company-report']){
        await screen(name);
        await wait('report filters',()=>evaluate(`!!document.querySelector('[name="sales-branch"]')`));
        await field('[name="sales-branch"]',branchId);
        await field('[name="sales-dates"]','Custom dates');
        await wait('custom dates',()=>evaluate('document.querySelectorAll("input[type=date]").length===2'));
        await field('[name="sales-from"]','2026-05-01');
        await field('[name="sales-to"]','2026-10-31');
        await wait('report totals',()=>evaluate(`[...document.querySelectorAll('.sales-headlines > div')].some(el=>el.textContent.includes('Recorded collections')&&el.textContent.includes('4,37,886.75'))`));
        for(const [label,value] of [['Business days with sales','184'],['Bills issued','1,102']]){
            assert(await evaluate(`[...document.querySelectorAll('.sales-headlines > div,.sales-period-note')].some(el=>el.textContent.includes('${label}')&&el.querySelector('dd,strong').textContent==='${value}')`));
        }
        await shot(name);
        if(name==='owner-report'){
            await evaluate(`document.querySelector('.sales-details summary').click();document.querySelector('.sales-entry details summary').click();document.querySelector('.sales-details summary').scrollIntoView()`);
            await wait('imported bill lines and payments',async()=>await contains('Items as sold')&&await contains('Payments'));
            await shot('imported-bill');
        }
    }
    await screen('floor');
    await wait('floor branch',()=>evaluate('!!document.querySelector("select")'));
    await field('select',branchId);
    await wait('owner floor',()=>contains('Harbour T01'));
    await shot('owner-floor');
    await screen('menu');
    await wait('settings branch',()=>evaluate('!!document.querySelector("select")'));
    await field('select',branchId);
    await wait('owner menu',()=>contains('Last received counter settings and menu'));
    await click('Last received counter settings and menu','summary');
    await wait('owner menu item',()=>contains('Harbour Filter Coffee'));
    await shot('owner-menu');

    const admin={authorization:'Bearer '+hub.token};
    const manager=await hubCall('POST','/v1/staff/login',admin,{staff:staff[0].id,pin:'7461'});
    assert.equal(manager.statusCode,200,manager.body);
    const enrollment=await hubCall('POST','/v1/device-enrollments',{...admin,'x-staff-session':manager.json().session},{});
    assert.equal(enrollment.statusCode,200,enrollment.body);
    const paired=await hubCall('POST','/v1/enrollment/redeem',{}, {token:enrollment.json().token});
    assert.equal(paired.statusCode,200,paired.body);
    const device={authorization:'Bearer '+paired.json().token};
    const waiter=await hubCall('POST','/v1/waiter/login',device,{staff:staff[1].id,pin:'7462'});
    assert.equal(waiter.statusCode,200,waiter.body);
    const state=(await hubCall('GET','/v1/waiter/state',{...device,'x-staff-session':waiter.json().session})).json();
    assert(state.menu.some((item:{id:string;name:string})=>item.id==='SKU-1'&&item.name==='Harbour Filter Coffee'));
    assert(state.tables.some((table:{id:string;name:string})=>table.id==='T01'&&table.name==='Harbour T01'));

    await send('Page.navigate',{url:address(pos.httpServer!)});
    await wait('POS sign-in',()=>evaluate(`[...document.querySelectorAll('option')].some(el=>el.value==='workbook-manager')`));
    await field('select',staff[0].id);
    await field('input[type=password]','7461');
    await click('Sign in');
    await wait('imported POS table',()=>contains('Harbour T01'));
    await shot('pos-floor');
    await click('Open shift');
    await wait('cash shift dialog',()=>contains('Open cash shift'));
    await field('input[name=opening]','0');
    await click('Open cash shift');
    await wait('open shift saved',()=>hub.store.read().shifts.length===1);
    await evaluate(`document.querySelector('[aria-label="Open table Harbour T01"]').click()`);
    await wait('imported POS item',()=>contains('Harbour Filter Coffee'));
    await shot('pos-menu');
    await evaluate(`[...document.querySelectorAll('.food-card')].find(el=>el.textContent.includes('Harbour Filter Coffee')).click()`);
    await wait('item added',()=>contains('Unsent changes'));
    await click('Send KOT');
    await wait('KOT saved',async()=>await contains('KOT saved') && hub.store.read().tickets.length===1);
    await shot('pos-kot');
    await click('Bill & pay');
    await wait('bill preview dialog',()=>contains('Split bill preview'));
    await evaluate(`[...document.querySelectorAll('[role=dialog] button')].find(el=>/issue/i.test(el.textContent)).click()`);
    await wait('payment dialog',()=>contains('Record Cash payment'));
    await click('Exact amount');
    await wait('cash payment enabled',()=>evaluate(`[...document.querySelectorAll('.payment-entry button')].some(el=>el.textContent.trim().startsWith('Record Cash payment')&&!el.disabled)`));
    await evaluate(`[...document.querySelectorAll('.payment-entry button')].find(el=>el.textContent.trim().startsWith('Record Cash payment')).click()`);
    await wait('paid',()=>hub.store.read().orders[0]?.status==='completed');
    await shot('pos-paid');
    const after=hub.store.read();
    assert.equal(after.orders.length,1);
    assert.equal(after.orders[0].table,'T01');
    assert.equal(after.orders[0].lines[0].menuId,'SKU-1');
    assert.equal(after.invoices.length,1);
    assert.equal(after.invoices[0].payments.length,1);
    assert.equal(after.tickets.length,1);
    assert.equal(after.jobs.length,2);
    await uploadWorkbook();
    await wait('unchanged workbook receipt',async()=>await contains('Applied at counter')&&await contains('4,37,886.75'));
    await shot('company-admin-repeat');
    assert.equal(sql('select count(*) from public.historical_sales_imports'),'1');
    console.log('Verified actual Company Admin, Owner Portal and POS components in Chromium, plus paired waiter API. Evidence '+root);
} catch(error) {
    if(socket){
        writeFileSync(path('failure.txt'),String(await evaluate('document.body?.innerText').catch(()=>'')));
        await shot('failure').catch(()=>{});
    }
    throw error;
} finally {
    socket?.close();
    browser.kill();
    for (const server of [portal.httpServer, pos.httpServer]) {
        if (server && 'closeAllConnections' in server) server.closeAllConnections();
    }
    await Promise.all([portal.close(),pos.close(),hub.app.close()]);
    cloud.closeAllConnections();
    cloud.close();
}

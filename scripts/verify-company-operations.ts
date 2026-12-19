// Renders the actual web app with fixture transport backed by an isolated PostgreSQL database.
import {strict as assert} from 'node:assert';
import {execFileSync,spawn} from 'node:child_process';
import {existsSync,mkdirSync,readFileSync,readdirSync,writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {join,resolve} from 'node:path';
import {build} from 'vite';

const postgres=resolve('artifacts/postgres-runtime/pgsql/bin/psql.exe');
const port=process.env.DINEDESK_TEST_PG_PORT ?? '55549';
const database='dinedesk_dashboard_'+Date.now()+'_test';
const output=resolve(process.env.DINEDESK_TEST_OUTPUT ?? 'artifacts/company-operations');
const web=join(output,'web');
mkdirSync(output,{recursive:true});
const run=(db:string,args:string[],input?:string)=>execFileSync(postgres,
    ['-h','127.0.0.1','-p',port,'-U','postgres','-d',db,'-X','-qAt','-v','ON_ERROR_STOP=1',...args],
    {input,encoding:'utf8',env:{...process.env,PGCLIENTENCODING:'UTF8'},windowsHide:true}).trim();
const sql=(statement:string)=>run(database,['-f','-'],statement);
const file=(path:string)=>run(database,['-f',path]);
const admin='41000000-0000-0000-0000-000000000001';
const owner='41000000-0000-0000-0000-000000000002';
const cafe='42000000-0000-0000-0000-000000000001';
const amogham='42000000-0000-0000-0000-000000000002';
const harbour='42000000-0000-0000-0000-000000000004';
const literal=(value:unknown):string=>value==null?'null':typeof value==='boolean'||typeof value==='number'?String(value):
    Array.isArray(value)?'array['+value.map(literal).join(',')+']':"'"+String(value).replaceAll("'","''")+"'";
run('postgres',['-c','create database '+database]);
file('scripts/postgres-test-bootstrap.sql');
for(const migration of readdirSync('supabase/migrations').filter(name=>name.endsWith('.sql')).sort()) file(join('supabase/migrations',migration));
for(const regression of readdirSync('supabase/tests').filter(name=>name.endsWith('.sql')).sort()) file(join('supabase/tests',regression));
file('tests/fixtures/company-operations.sql');
file('tests/fixtures/company-operations-assert.sql');
console.log('Migrations, SQL regressions and operations assertions passed');

const checks:string[]=[];
const rpcNames=new Set(['company_directory','company_dashboard_activity','company_owner_access','company_save_subscription',
    'company_set_subscription_stop','company_set_workspace_block','company_pos_status','company_pos_code','company_create_restaurant','company_invite_owner',
    'company_sales_report','owner_sales_report','owner_subscription_status','owner_restaurant_workspace','owner_invitation_status','accept_owner_invitation','read_branch_floor',
    'company_add_branch']);
let failOverview=false;
let delayOverview=false;
function authenticated(user:string,statement:string) {
    return sql('begin; set local role authenticated; set local "request.jwt.claim.sub"='+literal(user)+'; '+statement+'; commit;');
}
const transport=createServer(async(req,res)=>{
    res.setHeader('access-control-allow-origin','*');
    res.setHeader('access-control-allow-headers',req.headers['access-control-request-headers'] ?? '*');
    res.setHeader('access-control-allow-methods','GET, POST, OPTIONS');
    res.setHeader('content-type','application/json');
    if(req.method==='OPTIONS'){res.writeHead(204).end();return;}
    try {
        const url=new URL(req.url!,'http://fixture');
        if(req.method==='GET'&&(url.pathname==='/'||/^\/assets\/[\w.-]+\.(js|css)$/.test(url.pathname))){
            const asset=url.pathname==='/'?'index.html':url.pathname.slice(1);
            const type=asset.endsWith('.js')?'text/javascript':asset.endsWith('.css')?'text/css':'text/html';
            res.setHeader('content-type',type+'; charset=utf-8');
            res.end(readFileSync(join(web,asset)));return;
        }
        let body=''; for await(const chunk of req) body+=chunk;
        const fields=body?JSON.parse(body):{};
        if(url.pathname==='/auth/v1/token'){
            const user=fields.email==='ops-owner@example.test'?owner:admin;
            const exp=Math.floor(Date.now()/1000)+3600;
            const part=(data:unknown)=>Buffer.from(JSON.stringify(data)).toString('base64url');
            res.end(JSON.stringify({access_token:part({alg:'HS256'})+'.'+part({sub:user,exp})+'.fixture',refresh_token:'fixture',
                expires_in:3600,expires_at:exp,token_type:'bearer',user:{id:user,email:fields.email,aud:'authenticated',role:'authenticated',
                    app_metadata:{},user_metadata:{},created_at:new Date().toISOString()}}));return;
        }
        if(url.pathname==='/auth/v1/logout'){res.writeHead(204).end();return;}
        const user=JSON.parse(Buffer.from((req.headers.authorization ?? '').split('.')[1] ?? '', 'base64url').toString()).sub;
        assert([admin,owner].includes(user));
        if(url.pathname==='/rest/v1/company_staff'){
            const result=authenticated(user,"select coalesce(json_agg(role_row),'[]') from (select role from public.company_staff) role_row");
            res.end(result);return;
        }
        const name=url.pathname.split('/').at(-1)!;
        assert(rpcNames.has(name),'Unexpected test RPC '+name);
        if(name==='company_directory' && fields.include_overview){
            if(delayOverview) await new Promise(r=>setTimeout(r,1500));
            if(failOverview){res.writeHead(500).end('{"message":"Fixture connection interrupted"}');return;}
        }
        const args=Object.entries(fields).map(([key,value])=>{
            assert(/^[a-z_]+$/.test(key));return key+' => '+literal(value);
        }).join(',');
        const call='public.'+name+'('+args+')';
        const rows=['company_owner_access','company_pos_status'].includes(name);
        const statement=rows ? "select coalesce(json_agg(x),'[]') from "+call+" x" : "select coalesce(to_jsonb("+call+"),'null')";
        res.end(authenticated(user,statement));
    } catch (error) {
        res.writeHead(403).end(JSON.stringify({message:String((error as {stderr?:unknown}).stderr ?? error).trim()}));
    }
});
await new Promise<void>(resolve=>transport.listen(0,'127.0.0.1',resolve));
const transportAddress=transport.address() as {port:number};
process.env.VITE_SUPABASE_URL='http://127.0.0.1:'+transportAddress.port;
process.env.VITE_SUPABASE_PUBLISHABLE_KEY='sb_publishable_fixture';

await build({root:resolve('apps/company-admin'),configLoader:'runner',
    build:{outDir:web,emptyOutDir:true},logLevel:'error'});
const base='http://127.0.0.1:'+transportAddress.port+'/#';
const chrome='C:/Program Files/Google/Chrome/Application/chrome.exe';
const profile=join(output,'chrome-'+Date.now());
const browser=spawn(chrome,['--headless=new','--disable-gpu','--no-first-run','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],
    {windowsHide:true,stdio:'ignore'});
let socket:WebSocket|undefined;
let sequence=0;
const pending=new Map<number,{resolve:(value:any)=>void;reject:(error:Error)=>void}>();
function send(method:string,params:unknown={}) {
    return new Promise<any>((resolve,reject)=>{
        const id=++sequence;
        const timer=setTimeout(()=>{pending.delete(id);reject(Error('CDP timeout '+method));},10000);
        pending.set(id,{resolve:value=>{clearTimeout(timer);resolve(value);},reject:error=>{clearTimeout(timer);reject(error);}});
        socket!.send(JSON.stringify({id,method,params}));
    });
}
async function evaluate(expression:string) {
    const result=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
    if(result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return result.result.value;
}
async function wait(check:()=>unknown|Promise<unknown>,label:string) {
    const deadline=Date.now()+16000;
    while(Date.now()<deadline){
        if(await check())return;
        await new Promise(resolve=>setTimeout(resolve,80));
    }
    throw Error('Timed out waiting for '+label);
}
const visible=(value:string)=>evaluate('document.body.innerText.includes('+JSON.stringify(value)+')');
const see=(value:string)=>wait(()=>visible(value),value);
const click=(label:string,selector='button,a')=>wait(()=>evaluate(`(()=>{const node=[...document.querySelectorAll(${JSON.stringify(selector)})]
    .find(node=>(node.textContent.trim()===${JSON.stringify(label)} || node.getAttribute('aria-label')===${JSON.stringify(label)})
        && !node.disabled && node.getClientRects().length);
    if(!node)return false;node.click();return true})()`),label+' action');
const set=(selector:string,value:string)=>evaluate(`(()=>{const node=document.querySelector(${JSON.stringify(selector)});
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(node),'value').set.call(node,${JSON.stringify(value)});
    node.dispatchEvent(new Event(node.tagName==='SELECT'?'change':'input',{bubbles:true}));})()`);
const go=async(path:string)=>{await send('Page.navigate',{url:base+path});};
const screenshot=async(name:string)=>{await send('Runtime.evaluate',{expression:'window.scrollTo(0,0)'});await new Promise(r=>setTimeout(r,150));
    const png=await send('Page.captureScreenshot',{format:'png'});writeFileSync(join(output,name+'.png'),Buffer.from(png.data,'base64'));};
const selectRestaurant=async (name:string)=>{await click('View details for '+name); await wait(()=>evaluate('document.querySelector("h1")?.textContent==='+JSON.stringify(name)),name+' details');};
const mark=(check:string)=>{checks.push(check);console.log(check);};
try {
    await wait(()=>existsSync(join(profile,'DevToolsActivePort')),'browser startup');
    const debugPort=readFileSync(join(profile,'DevToolsActivePort'),'utf8').split('\n')[0].trim();
    const target=await (await fetch('http://127.0.0.1:'+debugPort+'/json/new?about:blank',{method:'PUT'})).json() as {webSocketDebuggerUrl:string};
    socket=new WebSocket(target.webSocketDebuggerUrl);
    await new Promise<void>((resolve,reject)=>{socket!.onopen=()=>resolve();socket!.onerror=reject;});
    socket.onmessage=event=>{const message=JSON.parse(String(event.data));const request=pending.get(message.id);
        if(request){pending.delete(message.id);message.error?request.reject(Error(message.error.message)):request.resolve(message.result);}};
    await send('Page.enable'); await send('Runtime.enable');
    await send('Emulation.setDeviceMetricsOverride',{width:1440,height:1100,deviceScaleFactor:1,mobile:false});
    delayOverview=true;
    await go('/');await see('Forgot password');
    await set('input[type=email]','ops-admin@example.test');await set('input[type=password]','fixture-password');
    await click('Sign in');await see('Loading overview');await see('Needs attention');delayOverview=false;
    await screenshot('overview');mark('Company sign-in, overview loading and populated dashboard');

    for(const [key,count] of [['total',5],['recent',1],['expiring',2],['blocked',1]] as const){
        assert.equal(await evaluate(`document.querySelector('.ops-metric.${key} strong').textContent`),String(count));
        await evaluate(`document.querySelector('.ops-metric.${key}').click()`);
        await wait(()=>evaluate("(location.hash.startsWith('#/restaurants') && document.querySelectorAll('.ops-directory tbody tr').length === "+count+")"),key+' drill-down');
        await click('Overview','nav a');await see('Needs attention');
    }
    mark('All four rendered metric counts match their drill-down rows');

    await set('.ops-search input','Beach Road');await click('Search all restaurants','button');await wait(()=>evaluate("location.hash.includes('q=Beach+Road') && document.querySelectorAll('.ops-directory tbody tr').length===2"),'two branch matches');
    await screenshot('restaurants');await selectRestaurant('Amogham');await see('Restaurant summary');
    assert((await evaluate('location.hash')).includes(amogham));
    await click('← Back to restaurants');await see('2 restaurants');
    assert.equal(await evaluate('document.querySelector(".ops-filters input").value'),'Beach Road');
    await selectRestaurant('Demo Café');await screenshot('restaurant-details');
    mark('Duplicate branch names resolve to their parent restaurant and back preserves the search');

    await click('Branches & Devices');await see('Floor & Tables');await see('View activation');
    await go('/restaurants?restaurant='+harbour+'&tab=branches');await see('Set up POS');
    await click('Set up POS');await click('Generate setup code');await see('Copy');await see('Revoke setup code');
    await click('Revoke setup code');await see('Generate setup code');
    mark('Branch setup code issued and revoked through the rendered branch screen');

    await go('/restaurants?restaurant='+amogham+'&tab=owner');await see('Generate invitation link');
    await set('input[name=email]','invited@example.test');await click('Generate invitation link');await see('Owner invitation link');await see('Invitation pending');
    mark('Owner invitation generated and pending status refreshed');

    await click('Subscriptions','nav a');await see('5 restaurants');await screenshot('subscriptions');
    await selectRestaurant('Harbour Bistro');await see('Renew subscription');await click('Renew subscription');
    await click('Save subscription');await see('Stop subscription');await screenshot('subscription-detail');
    await click('Stop subscription');await set('textarea','Test stop');
    await click('Stop subscription','[role=dialog] button');await see('Resume subscription');
    await click('Resume subscription');await set('textarea','Test resume');
    await click('Resume subscription','[role=dialog] button');await see('Stop subscription');
    await click('Overview','nav a');await see('Needs attention');
    await wait(()=>evaluate('document.querySelector(".ops-metric.expiring strong")?.textContent==="2"'),'renewed expiry count');
    await go('/subscriptions?restaurant='+harbour+'&tab=subscription');await see('Unblock owner workspace');await click('Unblock owner workspace');
    await set('textarea','Reviewed');await click('Unblock owner workspace','[role=dialog] button');await see('Unblocked');
    await click('Activity & Audit','nav a');await see('Reviewed');
    mark('Renewal refreshes the expiring count and unblock records the required reason');

    await click('Reports','nav a');await see('DineDesk operations');await screenshot('reports');
    await click('Select restaurant','a');await see('1 restaurant');await click('Select Demo Café');
    await see('Partial');await see('Net sales after credits');
    assert.equal(await evaluate(`document.querySelector('[name="sales-branch"]').value`),'');
    assert.equal(await evaluate(`document.querySelector('[name="sales-dates"]').value`),'Today');
    await screenshot('restaurant-sales');
    assert(await visible('1,250.00'));
    await evaluate(`(()=>{const create=URL.createObjectURL;URL.createObjectURL=function(blob){blob.text().then(text=>window.dashboardCsv=text);return create.call(URL,blob)}})()`);
    await send('Browser.setDownloadBehavior',{behavior:'deny'});
    await click('Export CSV');await wait(()=>evaluate('typeof window.dashboardCsv==="string"'),'authorized sales export');
    assert((await evaluate('window.dashboardCsv')).includes('125000'));
    await set('[name="sales-branch"]','43000000-0000-0000-0000-000000000002');
    await wait(()=>evaluate("document.querySelector('.sales-headlines dd')?.textContent==='Unknown'"),'unsynced branch totals');
    await set('[name="sales-branch"]','');
    await set('.sales-filters label:nth-child(3) select','month');await see('Monthly sales');
    await set('.sales-filters label:nth-child(3) select','year');await see('Yearly sales');
    await set('[name="sales-dates"]','Custom dates');
    const businessDate=sql("select (now() at time zone 'Asia/Kolkata')::date");
    await set('.sales-filters input[type=date]',businessDate);await set('.sales-filters label:nth-child(5) input',businessDate);
    await see('1,250.00');
    await go('/reports/sales?restaurant='+amogham);await see('Sales report unavailable');
    assert(await evaluate('[...document.querySelectorAll("button")].find(x=>x.textContent==="Export CSV").disabled'));
    mark('Sales grants, Today and All branches defaults, branch coverage, grouping, custom dates and authorized versus denied export');

    failOverview=true;await go('/');await wait(()=>evaluate("document.querySelector('h1')?.textContent==='Overview'"),'overview navigation');
    if (!(await visible('Unable to load overview'))) {await click('Refresh');await see('Unable to load overview');}
    assert.equal(await evaluate('document.querySelector(".ops-metric.total strong").textContent'),'Unavailable');
    failOverview=false;await click('Retry');await see('Needs attention');
    mark('Failed metrics are unavailable and retry recovers');

    await send('Emulation.setDeviceMetricsOverride',{width:390,height:900,deviceScaleFactor:1,mobile:true});
    await screenshot('overview-mobile');await click('Open company navigation');await see('Company navigation');await screenshot('navigation-mobile');
    await click('Restaurants','[role=dialog] nav a');await see('Restaurant directory');
    assert(await evaluate('document.documentElement.scrollWidth<=innerWidth'));
    await screenshot('restaurants-mobile');mark('390px dashboard, navigation drawer and restaurant directory');

    await click('Create restaurant');await set('input[name=name]','New Fixture Restaurant');await set('input[name=branch]','First Branch');
    await click('Create restaurant','[role=dialog] button');await see('Restaurant summary');await see('First Branch');
    await click('Branches & Devices');await click('Add branch');await set('input[name=branch]','Second Branch');
    await click('Save branch');await see('Second Branch');
    mark('Created a restaurant with one branch and added a second branch');
    await click('Open company navigation');await click('Sign out','[role=dialog] button');await see('Sign in');
    await go('/owner');await see('Owner Portal');await set('input[type=email]','ops-owner@example.test');
    await set('input[type=password]','fixture-password');await click('Sign in');
    await see('Harbour Bistro');await see('Subscription expires');assert.equal(await evaluate(`document.querySelectorAll('nav[aria-label="Company navigation"]').length`),0);
    assert(!(await visible('Demo Café')));
    await click('Sales reports','nav a');await see('Sales report');await see('Bills issued');
    assert(await evaluate("document.documentElement.scrollWidth<=innerWidth"));
    mark('Owner Sales route renders the shared report and fits a 390px viewport');
    await go('/');await see('Company admin access required');mark('Owner remains isolated from Company Admin and other restaurants');
    writeFileSync(join(output,'results.json'),JSON.stringify({database,checks},null,2));
} catch(error) {
    if(socket){writeFileSync(join(output,'failure.txt'),String(await evaluate('document.body.innerText').catch(()=>'')));await screenshot('failure').catch(()=>{});}
    throw error;
} finally {
    socket?.close();browser.kill();
    transport.closeAllConnections();transport.close();
}

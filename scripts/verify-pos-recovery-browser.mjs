import {createRequire} from 'node:module';
const {chromium}=createRequire(new URL('../artifacts/recovery-tools/test.js',import.meta.url))('playwright-core');
import {randomUUID as id} from 'node:crypto';
import {parseEnv} from 'node:util';
import {readFileSync} from 'node:fs';
const root='apps/company-admin/', key='sb-'+new URL(parseEnv(readFileSync(root+'.env.local','utf8')).VITE_SUPABASE_URL).hostname.split('.')[0]+'-auth-token';
const pages=process.argv.includes('--pages');
const browser=await chromium.launch({channel:'chrome',headless:true});
try{
const page=await browser.newPage({viewport:{width:1440,height:1080}});
page.setDefaultTimeout(6000);
const r=id(),b=id(),device=id(),user={id:id(),email:'admin@example.test'},now=new Date().toISOString();
let active=true;
await page.addInitScript(({key,user})=>localStorage.setItem(key,JSON.stringify({access_token:'fixture',refresh_token:'fixture',expires_at:Date.now()/1000+3600,user})),{key,user});
page.on('pageerror',e=>console.log(e.message));
await page.route('**/*',async route=>{
 const url=new URL(route.request().url());
 if(url.hostname==='fixture.test')return route.fulfill({path:root+(pages?'/dist/admin':'dist')+(url.pathname==='/'?'/index.html':url.pathname)});
 const rpc=url.pathname.split('/').pop();
 if(rpc==='company_pos_release' && route.request().method()==='POST')active=false;
 const json={user,company_staff:[{role:'admin'}],company_directory:{rows:[{name:'Juniper Kitchen (Test)',restaurant_code:'TEST',id:r,branches:[{id:b,name:'Courtyard',last_contact:now}]}]},company_pos_status:[{branch_id:b,status:active?'Activated':'Not activated'}],company_pos_details:{device:active?device:null,activated:now,contact:now,synced:now,pending:0,invalid:0,complete:true,history:[{id:id(),action:active?'activated':'released',occurred_at:now,device_id:device,actor_id:user.id,reason:active?'One-time setup code redeemed':'Replacement after disk failure'}]},company_pos_release:{released:true},read_branch_floor:{tables:[],sections:[],version:1}}[rpc]??[];
 return route.fulfill({json,headers:{'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,OPTIONS'}});
});
try{
await page.goto('https://fixture.test/#/restaurants?restaurant='+r+'&tab=branches');
const click=t=>page.getByText(t,{exact:true}).click();
const shot=async name=>{await page.waitForTimeout(250);await page.locator('.cloud-setup').evaluate(e=>e.scrollIntoView({block:'center'}));await page.screenshot({path:(pages?'docs/pages/pos-':'docs/pos-')+name+'.png'})};
await click('View activation');await click('Replace primary PC');await shot('available');
await click('Lost, damaged or unavailable');await page.locator('[name=reason]').fill('Replacement after disk failure');
await page.locator('[name=risk]').check();await page.locator('[name=confirm]').check();await shot('recovery');
await click('Revoke access and release');await page.getByText('Set up POS',{exact:true}).waitFor();await click('View activation history');await shot('released');
console.log('Screens passed');
}catch(e){console.log((await page.locator('body').innerText()).slice(-700));throw e}
}finally{await browser.close()}
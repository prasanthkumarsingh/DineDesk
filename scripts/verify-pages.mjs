import {createRequire} from 'node:module';
import {readFileSync,readdirSync,mkdirSync} from 'node:fs';
import {parseEnv} from 'node:util';
import assert from 'node:assert/strict';
const {chromium}=createRequire(new URL('../artifacts/recovery-tools/test.js',import.meta.url))('playwright-core');
const root='apps/company-admin/', env=parseEnv(readFileSync(root+'.env.local','utf8'));
const key='sb-'+new URL(env.VITE_SUPABASE_URL).hostname.split('.')[0]+'-auth-token';
const user={id:crypto.randomUUID(),email:'owner@example.test'};
mkdirSync('docs/pages',{recursive:true});
const browser=await chromium.launch({channel:'chrome',headless:true});
try {
for(const mode of ['admin','owner']){
 const dir=root+'dist/'+mode, origin='https://'+mode+'.test';
 const csp=readFileSync(dir+'/_headers','utf8').match(/Content-Security-Policy: (.*)/)[1];
 for(const f of readdirSync(dir+'/assets')){
  const js=readFileSync(dir+'/assets/'+f,'utf8');
  assert(!/sb_secret_|service_role|postgres(?:ql)?:\/\/|SUPABASE_DB_PASSWORD|BEGIN PRIVATE KEY|eyJ[\w-]+\.eyJ[\w-]+\.[\w-]+/.test(js),f);
  if(mode==='owner')assert(!/company_invite_owner|company_pos_release|company_directory/.test(js));
  console.log(mode,f,'loopback literals',js.match(/.{0,25}(?:localhost|127\.0\.0\.1).{0,25}/g)?.slice(0,4));
 }
 for(const width of [1440,390]){
  const page=await browser.newPage({viewport:{width,height:width===390?844:960}});
  page.setDefaultTimeout(4500);
  const errors=[], redirects={};
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>{
   const u=new URL(route.request().url());
   if(u.origin===origin)return route.fulfill({path:dir+(u.pathname.startsWith('/assets/')?u.pathname:'/index.html'),headers:{'Content-Security-Policy':csp}});
   const rpc=u.pathname.split('/').pop();
   if(u.origin!==env.VITE_SUPABASE_URL)errors.push('Unexpected request origin '+u.origin);
   if(route.request().method()==='POST')redirects[rpc]=u.searchParams.get('redirect_to');
   const json=rpc==='user'?user:rpc==='owner_restaurant_workspace'?[{id:crypto.randomUUID(),name:'Juniper Kitchen'},{id:crypto.randomUUID(),name:'Garden Cafe'}]:[];
   return route.fulfill({json,headers:{'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,OPTIONS'}});
  });
  const visible=t=>page.getByText(t,{exact:false}).first().waitFor();
  const shot=async label=>{
   await page.waitForTimeout(200);
   await page.screenshot({path:'docs/pages/'+mode+'-'+label+'-'+width+'.png',fullPage:true});
   assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),mode+label+width);
  };
  try{
   await page.goto(origin+(mode==='owner'?'/owner/reports/sales':'/restaurants'));
   await visible('Forgot password');await page.reload();await visible('Forgot password');await shot('login');
   await page.getByText('Forgot password').click();await visible('Send reset link');
   await page.fill('input[type=email]',user.email);
   await page.getByText('Send reset link').click();
   await visible('If an account exists');
   assert.equal(redirects.recover,origin+'/reset-password');
   await page.goto(origin+'/reset-password?error=expired');await visible('This recovery link');await shot('recovery');
   if(mode==='owner'){
    await page.goto(origin+'/#/owner?invite=fixture');
    await page.getByText('Create an owner account').click();
    await page.fill('input[type=email]',user.email);
    await page.fill('input[type=password]','fixture-only');
    await page.getByText('Create account',{exact:true}).click();
    await visible('Open the confirmation email');
    assert.equal(redirects.signup,origin+'/owner');
   }
   await page.evaluate(({key,user})=>localStorage.setItem(key,JSON.stringify({access_token:'fixture',refresh_token:'fixture',expires_at:Date.now()/1000+3600,user})),{key,user});
   await page.goto(origin+'/#/restaurants');await page.reload();
   await visible(mode==='admin'?'Company admin access required':'Choose a restaurant');
   await shot('owner-session');assert.deepEqual(errors,[]);
  }catch(e){console.log(await page.locator('body').innerText(),errors);throw e}
  await page.close();
 }
}
}finally{await browser.close()}

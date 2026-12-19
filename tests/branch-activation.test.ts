import {roleTemplate} from '../packages/contracts/src/branch-config';
import {setStaffPin} from '../services/outlet-hub/src/auth';
import {expect, it, vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHub} from '../services/outlet-hub/src/server';
import {seed} from '../packages/domain/src/seed';
import {windowsActivationProtector} from '../services/outlet-hub/src/activation';

const code = 'a'.repeat(64);
const binding = {restaurantId: randomUUID(), branchId: randomUUID(), restaurantName: 'Restaurant B', branchName: 'Beach Road'};
const confirm = {action: 'confirm', code, restaurantId: binding.restaurantId, branchId: binding.branchId};
const headers = {authorization: 'Bearer local-admin'};
const localProtection = (machine: string) => (value: string, decrypt?: boolean) => {
 if (!decrypt) return machine + ':' + Buffer.from(value).toString('base64');
 if (!value.startsWith(machine + ':')) throw Error('Wrong machine');
 return Buffer.from(value.slice(machine.length + 1), 'base64').toString();
};
const options = (machine: string) => ({
 empty: true,
 activation: {url: 'https://fixture.example.test', key: 'sb_publishable_fixture', protect: localProtection(machine)},
});
type Hub = ReturnType<typeof createHub>;
const activation = (hub: Hub, payload?: object) => hub.app.inject({
 url: '/v1/activation', method: payload ? 'POST' : 'GET', headers, payload,
});
const login = (hub: Hub, staff = 'Meera', pin = '1234') => {if(!hub.store.db.prepare('SELECT staff FROM staff_credentials WHERE staff=?').get(staff))setStaffPin(hub.store,staff,pin);if(!hub.store.policy.snapshot()?.staff.some(p=>p.id===staff)){const old=hub.store.policy.snapshot();const role=staff==='Manager'?'Manager':'Cashier';hub.store.policy.apply({version:(old?.version||0)+1,staff:[...(old?.staff||[]),{id:staff,name:staff,role,active:true,permissions:{...roleTemplate(role),...(role==='Manager'?{price:{mode:'allowed'},'business-settings':{mode:'allowed'}}:{})}}]});}return hub.app.inject({
 url: '/v1/staff/login', method: 'POST', headers, payload: {staff, pin},
});};
const completion = () => {
 let resolve!: () => void;
 const promise = new Promise<void>(done => {resolve = done;});
 return {promise, resolve};
};

it('previews without consuming, recovers a lost response after restart, and bills with cloud access disabled', {timeout: 20000}, async () => {
 const directory = mkdtempSync(join(tmpdir(), 'branch-activation-'));
 const path = join(directory, 'hub.db');
 let hub = createHub(path, 'local-admin', options('first'));
 const other = createHub(':memory:', 'local-admin', options('second'));
 let activatedBy: string | undefined;
 const started = completion();
 const drop = completion();
 const fetcher = vi.fn<typeof fetch>(async (_url, request) => {
  const body = JSON.parse(String(request?.body));
  if(String(_url).endsWith('/pos_subscription_status'))return Response.json({restaurantId:binding.restaurantId,status:'active',checkedAt:new Date().toISOString(),expiresAt:new Date(Date.now()+86400000).toISOString()});
  expect(body.setup_code).toBe(code);
  if (!body.device_secret) return Response.json({...binding, expiresAt: '2026-11-20T12:00:00Z'});
  expect(body.expected_restaurant).toBe(binding.restaurantId);
  expect(body.expected_branch).toBe(binding.branchId);
  if (!activatedBy) {
   activatedBy = body.device_secret;
   started.resolve();
   await drop.promise;
   throw Error('Connection dropped after commit');
  }
  return Response.json(activatedBy === body.device_secret ? {...binding,heads:[{kind:'configuration',id:'current',version:5,hash:'a'.repeat(64),body:{}}]} : {error: 'branch_active'});
 });
 vi.stubGlobal('fetch', fetcher);
 try {
  expect((await activation(hub)).json()).toEqual({state: 'fresh'});
  expect((await login(hub)).statusCode).toBe(409);
  expect((await hub.app.inject('/v1/activation')).statusCode).toBe(401);
  for (let index = 0; index < 2; index++) {
   expect((await activation(hub, {action: 'preview', code})).json()).toMatchObject(binding);
   expect((await activation(hub)).json()).toEqual({state: 'fresh'});
  }
  expect(activatedBy).toBeUndefined();
  const first = activation(hub, confirm);
  await started.promise;
  const [duplicate, otherPC] = await Promise.all([activation(hub, confirm), activation(other, confirm)]);
  drop.resolve();
  expect(duplicate.statusCode).toBe(409);
  expect(otherPC.json().error).toContain('already has a primary POS');
  expect((await first).statusCode).toBe(503);
  expect((await activation(hub)).json()).toEqual({state: 'pending'});
  expect((await activation(hub, {...confirm, code: 'b'.repeat(64)})).statusCode).toBe(409);
  await hub.app.close();
  hub = createHub(path, 'local-admin', options('first'));
  expect((await activation(hub, {action: 'resume'})).json()).toEqual({state: 'activated', binding});
  expect(hub.store.read().settings.restaurant).toBe(binding.restaurantName);
  expect(hub.store.delivery.currentRecords().find(r=>r.kind==='configuration')?.version).toBe(6);
  expect(hub.store.read().tables).toEqual([]);
  hub.store.applyFloor(1,[{id:'T01',name:'Table 01',section:'AC Hall'}]);
  const calls = fetcher.mock.calls.filter(([url])=>String(url).includes('pos_setup_exchange')).length;
  expect((await activation(hub, confirm)).json()).toEqual({state: 'activated', binding});
  expect((await activation(hub, {...confirm, branchId: randomUUID()})).statusCode).toBe(409);
  await hub.app.close();

  const copy = join(directory, 'copy.db');
  const original = createHub(path, 'local-admin', options('first'));
  // Simulate a counter originally activated before the restaurant name was saved.
  original.store.db.prepare("UPDATE outlet_state SET body=json_set(body,'$.settings.restaurant',?) WHERE id=1").run('Restaurant (awaiting activation)');
  original.store.db.prepare('VACUUM INTO ?').run(copy);
  await original.app.close();
  const copied = createHub(copy, 'local-admin', options('second'));
  try {
   expect((await activation(copied)).json()).toEqual({state: 'device_conflict'});
  } finally { await copied.app.close(); }

  fetcher.mockImplementation(async () => {throw Error('Fixture network disabled');});
  hub = createHub(path, 'local-admin', options('first'));
  expect((await activation(hub)).json()).toEqual({state: 'activated', binding,subscriptionEndsOn:expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/)});
  expect(hub.store.read().settings.restaurant).toBe(binding.restaurantName);
  let session = (await login(hub, 'Manager', '2468')).json().session;
  const command = async (type: string, payload: object) => {
   const response = await hub.app.inject({method: 'POST', url: '/v1/commands',
    headers: {...headers, 'x-staff-session': session},
    payload: {id: randomUUID(), revision: hub.store.read().revision, type, payload},
   });
   expect(response.statusCode, response.body).toBe(200);
  };
  const food = seed().menu[0];
  await command('menu', {create: {...food, id: 'tea', name: 'Tea', station: 'Drinks'}});
  await command('menu', {create: {...food, id: 'dosa', name: 'Dosa', station: 'Kitchen'}});
  const cashier = await login(hub);
  expect(cashier.statusCode).toBe(200);
  session = cashier.json().session;
  await command('shiftOpen', {opening: 0});
  await command('open', {table: 'T01', guests: 2});
  const orderId = hub.store.read().orders[0].id;
  await command('add', {orderId, menuId: 'tea', qty: 2});
  await command('kot', {orderId});
  await command('add', {orderId, menuId: 'dosa', qty: 1});
  await command('kot', {orderId});
  await command('invoice', {orderId, mode: 'whole'});
  const invoice = hub.store.read().invoices[0];
  await command('billPrint', {invoiceId: invoice.id});
  await command('pay', {invoiceId: invoice.id, method: 'Cash', amount: invoice.total});
  const {tickets, jobs, invoices} = hub.store.read();
  expect(tickets.find(t=>t.kind==='bill')?.receiptRows?.[0].cells[0].text).toBe(binding.restaurantName.toUpperCase());
  expect(tickets.map(ticket => ({
   items: ticket.changes.map(change => [change.name, change.qty]),
   copies: jobs.filter(job => job.ticketId === ticket.id).map(job => job.copy),
  }))).toEqual([
   {items: [['Tea', 2]], copies: ['KITCHEN', 'COUNTER']},
   {items: [['Dosa', 1]], copies: ['KITCHEN', 'COUNTER']},
   {items: [], copies: ['COUNTER']},
  ]);
  expect(invoices[0].payments).toHaveLength(1);
  expect(fetcher.mock.calls.filter(([url])=>String(url).includes('pos_setup_exchange'))).toHaveLength(calls);
 } finally {
  drop.resolve();
  vi.unstubAllGlobals();
  await Promise.all([hub.app.close(), other.app.close()]);
  rmSync(directory, {recursive: true, force: true});
 }
});

it('leaves populated legacy data and cashier access intact after upgrade', async () => {
 const directory = mkdtempSync(join(tmpdir(), 'legacy-branch-'));
 const path = join(directory, 'hub.db');
 let hub = createHub(path, 'local-admin');
 try {
  const before = hub.store.read();
  expect(before.menu.length).toBeGreaterThan(0);
  expect(before.tables).toHaveLength(20);
  await hub.app.close();
  hub = createHub(path, 'local-admin', options('legacy'));
  expect((await activation(hub)).json()).toEqual({state: 'review'});
  expect((await activation(hub, confirm)).statusCode).toBe(409);
  expect((await login(hub)).statusCode).toBe(200);
  expect(hub.store.read()).toEqual(before);
 } finally {
  await hub.app.close();
  rmSync(directory, {recursive: true, force: true});
 }
});

it.skipIf(process.platform !== 'win32')('uses Windows DPAPI to seal recoverable activation state', {timeout: 30000}, () => {
 const value = randomUUID();
 const encrypted = windowsActivationProtector(value);
 expect(encrypted).not.toContain(value);
 expect(windowsActivationProtector(encrypted, true)).toBe(value);
});

it('locks both POS logins and existing sessions offline, and requires online renewal and a fresh PIN',async()=>{
 const directory=mkdtempSync(join(tmpdir(),'subscription-'));
 const path=join(directory,'hub.db');
 vi.useFakeTimers({toFake:['Date','setInterval','clearInterval']});
 const start=Date.now();
 const end=start+60000;
 let expiresAt=end,online=true,stopped=false;
 vi.stubGlobal('fetch',async(url:URL,init:RequestInit)=>{
  if(!online)throw Error('offline');
  if(String(url).endsWith('/pos_setup_exchange'))return Response.json(binding);
  if(!String(url).endsWith('/pos_subscription_status'))return Response.json({});
  const payload=JSON.parse(String(init.body));
  if(!payload.device_secret)throw Error('No device');
  return Response.json({restaurantId:binding.restaurantId,status:stopped?'stopped':'active',checkedAt:new Date().toISOString(),expiresAt:new Date(expiresAt).toISOString()});
 });
 let hub=createHub(path,'local-admin',options('pc'));
 try{
  expect((await activation(hub,confirm)).statusCode).toBe(200);
  const session=(await login(hub)).json().session;
  expect(session).toBeTruthy();
  const current=async()=> (await hub.app.inject({url:'/v1/staff/session',headers:{...headers,'x-staff-session':session}})).json();
  online=false;
  vi.setSystemTime(end-1);
  expect(await current()).toBeTruthy();
  vi.setSystemTime(end);
  expect(await current()).toBeNull();
  expect((await login(hub)).statusCode).toBe(403);
  for(const url of ['/v1/commands','/v1/owner/login']){
   const result=await hub.app.inject({method:'POST',url,headers,payload:{}});
   expect(result.statusCode).toBe(403);
   expect(result.json().error).toContain('customer care');
  }
  await hub.app.close();
  vi.setSystemTime(start);
  hub=createHub(path,'local-admin',options('pc'));
  expect((await login(hub)).statusCode).toBe(403);
  vi.setSystemTime(end+1000);
  online=true;expiresAt=end+86400000;
  await vi.advanceTimersByTimeAsync(30000);
  expect(await current()).toBeNull();
  const renewed=await login(hub);
  expect(renewed.statusCode).toBe(200);
  const date=(await activation(hub)).json().subscriptionEndsOn;
  stopped=true;
  await vi.advanceTimersByTimeAsync(30000);
  expect((await activation(hub)).json()).toMatchObject({subscriptionEndsOn:date,subscriptionError:expect.stringContaining('stopped')});
  expect((await hub.app.inject({url:'/v1/staff/session',headers:{...headers,'x-staff-session':renewed.json().session}})).json()).toBeNull();
  online=false;
  await hub.app.close();
  hub=createHub(path,'local-admin',options('pc'));
  expect((await login(hub)).statusCode).toBe(403);
  stopped=false;online=true;
  await vi.advanceTimersByTimeAsync(30000);
  expect((await login(hub)).statusCode).toBe(200);
 }finally{
  await hub.app.close();vi.useRealTimers();vi.unstubAllGlobals();
  rmSync(directory,{recursive:true,force:true});
 }
});

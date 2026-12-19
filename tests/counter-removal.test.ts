import {randomUUID} from 'node:crypto';
import {cpSync, existsSync, mkdirSync, mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {expect, it, vi} from 'vitest';
import type {State} from '../packages/contracts/src/index';
import {SQLiteStore} from '../packages/db-sqlite/src/index';
import {checkCounterRemoval, removalFence} from '../services/outlet-hub/src/counter-removal';
import {createHub} from '../services/outlet-hub/src/server';
import {setStaffPin} from '../services/outlet-hub/src/auth';

const binding = {restaurantId: randomUUID(), branchId: randomUUID(), restaurantName: 'Disposable Restaurant', branchName: 'Test Branch'};
const deviceSecret = 'a'.repeat(64);
const activation = {url: 'https://fixture.example.test', key: 'sb_publishable_fixture', protect: (value: string) => value};

it('shows an open shift to shift-only staff after reload and permits removal only after the close is synced', async () => {
 const directory = mkdtempSync(join(tmpdir(), 'dinedesk-shift-removal-'));
 const hub = createHub(join(directory, 'restaurant.db'), 'test-token', {empty: true, activation: {protect: activation.protect}});
 const headers = {authorization: 'Bearer test-token', 'x-staff-session': ''};
 try {
  hub.store.bindActivatedBranch(binding, JSON.stringify({...binding, deviceSecret}));
  hub.store.db.prepare('INSERT INTO pos_subscription VALUES(1,?,?)').run(JSON.stringify({deviceSecret,value:{restaurantId:binding.restaurantId,status:'active',checkedAt:new Date().toISOString(),expiresAt:new Date(Date.now()+86400000).toISOString()}}),Date.now());
  const status = hub.store.db.prepare('SELECT binding FROM pos_activation').get();
  expect(status?.binding).toBeTruthy();
  // Reopen below to load the persisted activation through the real startup path.
 } finally {await hub.app.close();}

 const installed = createHub(join(directory, 'restaurant.db'), 'test-token', {empty: true, activation: {protect: activation.protect}});
 try {
  setStaffPin(installed.store, 'shift-operator', '1234');
  installed.store.policy.apply({version: 1, restaurantId: binding.restaurantId, branchId: binding.branchId,
   staff: [{id: 'shift-operator', name: 'Shift Operator', role: 'Cashier', active: true, permissions: {shift: {mode: 'allowed'}}}]});
  const login = await installed.app.inject({url: '/v1/staff/login', method: 'POST', headers, payload: {staff: 'shift-operator', pin: '1234'}});
  expect(login.statusCode, login.body).toBe(200);
  const staffHeaders = {...headers, 'x-staff-session': login.json().session};
  const state = async () => (await installed.app.inject({url: '/v1/state', headers: staffHeaders})).json<State>();
  const send = async (type: string, payload: object) => {
   const response = await installed.app.inject({url: '/v1/commands', method: 'POST', headers: staffHeaders,
    payload: {id: randomUUID(), revision: (await state()).revision, type, payload}});
   expect(response.statusCode, response.body).toBe(200);
  };
  await send('shiftOpen', {opening: 50000});
  expect((await state()).shifts).toMatchObject([{opening: 50000, expected: 50000}]);
  expect((await installed.app.inject({url: '/v1/state', headers})).json<State>().shifts).toEqual([]);
  await send('shiftClose', {denominations: {500: 1}});
  expect((await state()).shifts).toMatchObject([{closed: expect.any(String), counted: 50000}]);
  await installed.app.close();
  await expect(checkCounterRemoval(directory, activation, false)).rejects.toThrow('unsynced restaurant records');
  const queued = new SQLiteStore(join(directory, 'restaurant.db'), {empty: true, branchActivation: true});
  try {
   queued.delivery.materialize();
   queued.db.prepare('UPDATE business_outbox SET next_attempt=?').run(Date.now()+60_000);
   expect(queued.delivery.pending()).toEqual([]);
   expect(queued.delivery.pending(1,true)).toHaveLength(1);
  } finally {queued.close();}
  const upload = vi.fn(async (url: RequestInfo, init?: RequestInit) => {
   expect(String(url)).toContain('/rpc/hub_business_exchange');
   const body = JSON.parse(String(init?.body));
   expect(body.branch_id).toBe(binding.branchId);
   return Response.json(body.records.map((record: {eventId: string}) => ({eventId: record.eventId, status: 'accepted'})));
  });
  vi.stubGlobal('fetch', upload);
  await expect(checkCounterRemoval(directory, activation, false, true)).resolves.toEqual({binding});
  expect(upload).toHaveBeenCalled();
  await expect(checkCounterRemoval(directory, activation, false)).resolves.toEqual({binding});
  const db = new DatabaseSync(join(directory, 'restaurant.db'));
  try {
   db.prepare(`INSERT INTO business_outbox
    (event_id,kind,entity_id,version,hash,body,created_at,status,error)
    VALUES (?,?,?,?,?,?,?,?,?)`).run(randomUUID(), 'shift', 'rejected-shift', 1, 'fixture-hash', '{}', new Date().toISOString(), 'invalid', 'Fixture rejection');
  } finally {db.close();}
  await expect(checkCounterRemoval(directory, activation, true)).rejects.toThrow('Rejected: 1');
  for (const [url] of upload.mock.calls) expect(String(url)).not.toContain('pos_release_counter');
 } finally {
  vi.unstubAllGlobals();
  await installed.app.close();
  rmSync(directory, {recursive: true, force: true});
 }
});

it('preserves the same counter on keep and starts at setup after verified backup and removal', async () => {
 const root = mkdtempSync(join(tmpdir(), 'dinedesk-removal-'));
 const directory = join(root, 'hub');
 const path = join(directory, 'restaurant.db');
 const backup = join(root, 'backup');
 mkdirSync(directory);
 const request = vi.fn<typeof fetch>().mockRejectedValueOnce(new Error('Response lost')).mockResolvedValueOnce(Response.json({released: true}));
 vi.stubGlobal('fetch', (url: URL | string, init?: RequestInit) => String(url).endsWith('/pos_release_counter')
  ? request(String(url), init) : Promise.resolve(Response.json({})));
 try {
  const store = new SQLiteStore(path, {empty: true, branchActivation: true});
  store.bindActivatedBranch(binding, JSON.stringify({...binding, deviceSecret}));
  store.delivery.confirm(binding);
  store.delivery.materialize();
  store.delivery.acknowledge(store.delivery.pending().map(({eventId}) => ({eventId: String(eventId), status: 'accepted'})));
  store.close();

  const keep = createHub(path, 'test-token', {empty: true, activation});
  const status = (hub: typeof keep) => hub.app.inject({url: '/v1/activation', headers: {authorization: 'Bearer test-token'}});
  try {expect((await status(keep)).json()).toEqual({state: 'activated', binding,subscriptionError:expect.stringContaining('verify')});}
  finally {await keep.app.close();}
  const db = new DatabaseSync(path);
  const original = String(db.prepare('SELECT body FROM outlet_state').get()!.body);
  const update = (fields: Partial<State>) => db.prepare('UPDATE outlet_state SET body=?').run(JSON.stringify({...JSON.parse(original), ...fields}));
  try {
   for (const status of ['pending','unknown']) {
    update({invoices: [{payments:[{status}]} as State['invoices'][number]]});
    await expect(checkCounterRemoval(directory, activation, true)).rejects.toThrow('payments');
   }
   update({orders: [{status: 'open'} as State['orders'][number]]});
   await expect(checkCounterRemoval(directory, activation, true)).rejects.toThrow('open orders');
   update({shifts: [{} as State['shifts'][number]]});
   await expect(checkCounterRemoval(directory, activation, true)).rejects.toThrow('open shifts');
   update({});
   await expect(checkCounterRemoval(directory, activation, true)).rejects.toThrow('unsynced restaurant records');
   expect(request).not.toHaveBeenCalled();
   db.exec('DELETE FROM business_dirty');
  } finally {db.close();}

  expect(await checkCounterRemoval(directory, activation, false)).toEqual({binding});
  const denied = vi.fn().mockResolvedValue(Response.json({error:'approval_required'}));
  vi.stubGlobal('fetch',denied);
  await expect(checkCounterRemoval(directory,activation,true)).rejects.toThrow('Company Admin approval');
  expect(existsSync(join(directory,removalFence))).toBe(false);
  vi.stubGlobal('fetch',request);
  cpSync(directory, backup, {recursive: true});
  await expect(checkCounterRemoval(directory, activation, true)).rejects.toThrow('Unable to reach');
  expect(existsSync(path)).toBe(true);
  expect(existsSync(join(directory, removalFence))).toBe(true);
  expect(await checkCounterRemoval(directory, activation, true)).toEqual({binding});
  for (const [url, init] of request.mock.calls) {
   expect(String(url)).toMatch(/\/rest\/v1\/rpc\/pos_release_counter$/);
   expect(JSON.parse(String(init?.body))).toEqual({device_secret: deviceSecret, expected_restaurant: binding.restaurantId, expected_branch: binding.branchId});
  }
  rmSync(directory, {recursive: true});
  mkdirSync(directory);
  const fresh = createHub(path, 'test-token', {empty: true, activation});
  try {
   expect((await status(fresh)).json()).toEqual({state: 'fresh'});
   expect(existsSync(join(backup, 'restaurant.db'))).toBe(true);
  } finally {await fresh.app.close();}
 } finally {
  vi.unstubAllGlobals();
  rmSync(root, {recursive: true, force: true});
 }
});

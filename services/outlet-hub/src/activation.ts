import {execFileSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {join} from 'node:path';
import type {FastifyInstance} from 'fastify';
import {z} from 'zod';
import type {PosActivationStatus} from '../../../packages/contracts/src/pos-activation';
import type {SQLiteStore} from '../../../packages/db-sqlite/src/index';
import {subscriptionGate} from './subscription';
import {posSetupRpc} from './pos-setup-rpc';

type Protector = (value: string, decrypt?: boolean) => string;
export type ActivationOptions = {url?: string; key?: string; protect: Protector};

export const windowsActivationProtector: Protector = (value, decrypt) => {
 const executable = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
 const command = [
  "$ErrorActionPreference = 'Stop'",
  'Add-Type -AssemblyName System.Security',
  '$bytes = [Convert]::FromBase64String([Console]::In.ReadToEnd())',
  '$scope = [Security.Cryptography.DataProtectionScope]::CurrentUser',
  `$result = [Security.Cryptography.ProtectedData]::${decrypt ? 'Unprotect' : 'Protect'}($bytes, $null, $scope)`,
  '[Console]::Write([Convert]::ToBase64String($result))',
 ].join('; ');
 try {
  const result = execFileSync(executable, ['-NoProfile', '-NonInteractive', '-Command', command], {
   input: decrypt ? value : Buffer.from(value).toString('base64'),
   encoding: 'utf8', windowsHide: true, timeout: 12000, stdio: ['pipe', 'pipe', 'pipe'],
  });
  return decrypt ? Buffer.from(result, 'base64').toString('utf8') : result;
 } catch {
  throw new Error('Windows could not access the local POS identity.');
 }
};

const hex = z.string().regex(/^[0-9a-f]{64}$/);
const ids = z.object({restaurantId: z.uuid(), branchId: z.uuid()});
const bindingSchema = ids.extend({restaurantName: z.string(), branchName: z.string()});
export const sealedBindingSchema = bindingSchema.extend({deviceSecret: hex});
const previewSchema = bindingSchema.extend({expiresAt: z.iso.datetime({offset: true})});
const confirmation = ids.extend({code: hex, deviceSecret: hex});
const setupRequest = z.discriminatedUnion('action', [
 z.object({action: z.literal('preview'), code: hex}),
 z.object({action: z.literal('confirm'), code: hex, ...ids.shape}),
 z.object({action: z.literal('resume')}),
]);
const failures: Record<string, string> = {
 invalid_code: 'This setup code is invalid, expired, revoked or replaced. Ask DineDesk for a new code.',
 branch_mismatch: 'This code does not match the previewed restaurant and branch.',
 branch_active: 'This branch already has a primary POS. Contact DineDesk for assisted replacement.',
 device_active: 'This PC already belongs to a branch. Contact DineDesk for assisted replacement.',
 rate_limit: 'Too many setup attempts. Wait a minute and retry.',
};

export function registerActivation(app: FastifyInstance, store: SQLiteStore, options?: ActivationOptions, logout=()=>{}) {
 if (!options && store.db.prepare('select 1 from pos_activation where binding is not null').get()){
  // A missing configuration must never turn an installed counter into a demo.
  options={protect:windowsActivationProtector};
 }
 if (!options) {
  app.get('/v1/activation', async () => ({state: 'unavailable'}));
  return;
 }

 const subscription=subscriptionGate(app,store,options,logout);
 const db = store.db;
 const load = () => db.prepare('select pending, binding from pos_activation where id = 1').get() as
  {pending: string | null; binding: string | null} | undefined;
 const save = db.prepare('update pos_activation set pending = ?, binding = ? where id = 1');
 let trustedBinding: z.infer<typeof bindingSchema> | undefined;
 let deviceConflict = false;
 let busy = false;
 const existing = load();
 try {
  if (existing?.binding) {
   const verified = sealedBindingSchema
    .parse(JSON.parse(options.protect(existing.binding, true)));
   trustedBinding = bindingSchema.parse(verified);store.policy.bindScope(trustedBinding);store.delivery.confirm(trustedBinding);store.restoreRestaurantName(trustedBinding);
   void subscription.bind(verified.restaurantId,verified.deviceSecret);
  } else if (existing?.pending) {
   confirmation.parse(JSON.parse(options.protect(existing.pending, true)));
  }
 } catch {
  deviceConflict = true;
 }

 function status(): PosActivationStatus {
  if (deviceConflict) return {state: 'device_conflict'};
  if (trustedBinding) return {state: 'activated', binding: trustedBinding};
  const local = load();
  if (!local) return {state: 'review'};
  if (local.pending) return {state: 'pending'};
  const state = store.read();
  if (state.revision || state.menu.length || state.orders.length || state.invoices.length
    || state.tickets.length || state.jobs.length || state.shifts.length || state.events.length
    || db.prepare('select 1 from imports limit 1').get()
    || db.prepare('select 1 from waiter_devices limit 1').get()) return {state: 'review'};
  return {state: 'fresh'};
 }

 async function exchange(code: string, device?: z.infer<typeof confirmation>) {
  const response = await posSetupRpc(options, 'pos_setup_exchange', {setup_code: code, ...(device && {
    device_secret: device.deviceSecret, expected_restaurant: device.restaurantId, expected_branch: device.branchId,
   })});
  if (!response.ok) throw new Error('POS setup service is unavailable. Retry or contact DineDesk.');
  const result: unknown = await response.json();
  const rejected = z.object({error: z.string()}).safeParse(result);
  if (rejected.success && Object.hasOwn(failures, rejected.data.error)) {
   return {error: rejected.data.error} as const;
  }
  return {data: result} as const;
 }

 app.get('/v1/activation', async () => {
  const current=status();
  const subscriptionError=subscription.check();
  return current.state==='activated' ? {...current,subscriptionError,subscriptionEndsOn:subscription.endsOn()} : current;
 });
 app.addHook('preHandler', async (request, reply) => {
  const route = request.url.split('?')[0];
  const error=subscription.check();
  if(error && /^\/v1\/(staff\/(login|reset)|owner\/(login|authorize)|approvals|commands|import|reports)(\/|$)/.test(request.routeOptions.url??route)){
   return reply.code(403).send({error});
  }
  if (request.method === 'GET' || route === '/v1/activation' || route === '/v1/staff/logout') return;
  const state = status().state;
  if (state === 'fresh' || state === 'pending' || state === 'device_conflict') {
   return reply.code(409).send({error: state === 'device_conflict'
    ? 'This POS identity belongs to another Windows installation. Contact DineDesk for assisted recovery.'
    : 'Finish activating this branch before starting a shift.'});
  }
 });
 app.post('/v1/activation', {bodyLimit: 1024}, async (request, reply) => {
  const parsed = setupRequest.safeParse(request.body);
  if (!parsed.success) return reply.code(400).send({error: 'Enter a valid POS setup code.'});
  if (busy) return reply.code(409).send({error: 'POS setup is already in progress.'});
  const current = status();
  const input = parsed.data;
  if (current.state === 'activated') {
   if (input.action === 'resume' || input.action === 'confirm' &&
    input.restaurantId === current.binding.restaurantId && input.branchId === current.binding.branchId) return current;
   return reply.code(409).send({error: 'This PC is already assigned to a branch. Contact DineDesk for assisted replacement.'});
  }
  if (current.state !== 'fresh' && current.state !== 'pending') {
   return reply.code(409).send({error: 'Existing local data or device identity requires assisted setup.'});
  }
  busy = true;
  try {
   if (input.action === 'preview') {
    if (current.state !== 'fresh') return reply.code(409).send({error: 'Resume the pending activation first.'});
    const result = await exchange(input.code);
    if (result.error) return reply.code(409).send({error: failures[result.error]});
    const preview = previewSchema.safeParse(result.data);
    if (!preview.success) throw new Error('POS setup service returned an unexpected response.');
    return preview.data;
   }
   const previous = load()?.pending;
   if (input.action === 'resume' && !previous) return reply.code(409).send({error: 'There is no pending activation.'});
   const attempt = previous
    ? confirmation.parse(JSON.parse(options.protect(previous, true)))
    : confirmation.parse({...input, deviceSecret: randomBytes(32).toString('hex')});
   if (input.action === 'confirm' && (input.code !== attempt.code || input.branchId !== attempt.branchId
    || input.restaurantId !== attempt.restaurantId)) {
    return reply.code(409).send({error: 'Resume the pending activation before using a different code.'});
   }
   // Persist the machine-bound request before sending it. Replaying it is safe even after code expiry.
   if (!previous) save.run(options.protect(JSON.stringify(attempt)), null);
   const result = await exchange(attempt.code, attempt);
   if (result.error) {
    if (result.error !== 'rate_limit') save.run(null, null);
    return reply.code(409).send({error: failures[result.error]});
   }
   const binding = bindingSchema.safeParse(result.data);
   if (!binding.success || binding.data.branchId !== attempt.branchId || binding.data.restaurantId !== attempt.restaurantId) {
    throw new Error('POS setup service returned an unexpected binding. Contact DineDesk.');
   }
   // Continue branch-wide reporting versions without importing cloud sales into the operational database.
   const {heads} = z.object({heads: z.array(z.object({
    kind: z.enum(['configuration','staff','printing']), id: z.string(), version: z.number().int().positive(),
    hash: hex, body: z.record(z.string(), z.unknown()),
   })).max(3).default([])}).parse(result.data);
   store.bindActivatedBranch(binding.data, options.protect(JSON.stringify({...binding.data, deviceSecret: attempt.deviceSecret})), heads);
   store.delivery.confirm(binding.data);
   trustedBinding = binding.data;
   await subscription.bind(binding.data.restaurantId,attempt.deviceSecret);
   return status();
  } catch (error) {
   // Avoid serializing transport, validation or database errors that could contain credentials.
   const message = error instanceof Error && /^(POS setup|Unable to reach the POS|Windows could not)/.test(error.message)
    ? error.message : 'Unable to finish POS setup. Retry or contact DineDesk.';
   return reply.code(503).send({error: message});
  } finally {
   busy = false;
  }
 });
 return status;
}


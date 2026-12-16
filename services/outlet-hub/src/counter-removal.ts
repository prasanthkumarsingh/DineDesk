import {existsSync, renameSync, unlinkSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {z} from 'zod';
import type {State} from '../../../packages/contracts/src/index';
import {sealedBindingSchema, type ActivationOptions} from './activation';
import {ownDatabase} from './ownership';
import {posSetupRpc} from './pos-setup-rpc';
import {BranchBusinessSync} from './business-sync';
import {BusinessDelivery} from '../../../packages/db-sqlite/src/business-sync';

export const removalFence = 'counter-release-pending';
export const removalResult = 'counter-removal-result.json';

export async function checkCounterRemoval(directory: string, activation: ActivationOptions, releaseCounter: boolean, syncPending = false) {
 const path = join(directory, 'restaurant.db');
 const fence = join(directory, removalFence);
 if (!existsSync(path)) throw new Error('The restaurant database is missing. Contact DineDesk to verify the counter assignment.');
 const unlock = ownDatabase(path);
 try {
  const db = new DatabaseSync(path, {readOnly: !syncPending || releaseCounter});
  try {
   if (db.prepare('PRAGMA quick_check').get()?.quick_check !== 'ok') throw new Error('The restaurant database failed its integrity check.');
   const state = JSON.parse(String(db.prepare('SELECT body FROM outlet_state WHERE id=1').get()?.body)) as State;
   const identity = db.prepare('SELECT pending, binding FROM pos_activation WHERE id=1').get();
   const assigned = identity?.binding
    ? sealedBindingSchema.parse(JSON.parse(activation.protect(String(identity.binding), true)))
    : undefined;
   const scope = assigned ? `\n\nRestaurant: ${assigned.restaurantName}\nBranch: ${assigned.branchName}` : '';
   if (state.orders.some(order => order.status === 'open')) throw new Error('Close all open orders before removing local data.' + scope);
   if (state.invoices.some(invoice => invoice.payments.some(payment => ['pending','unknown'].includes(payment.status)))) {
    throw new Error('Resolve pending or unknown payments before removing local data.' + scope);
   }
   const openShifts = state.shifts.filter(shift => !shift.closed);
   if (openShifts.length) {
    const details = openShifts.map(shift => [shift.cashierName || shift.cashier, shift.opened].filter(Boolean).join(' | ')).filter(Boolean);
    throw new Error('Close all open shifts before removing local data. Open Cash & shifts, select Close & declare cash, then Close & save declaration.'
     + (details.length ? '\n\nOpen shift (cashier | opened):\n' + details.join('\n') : '') + scope);
   }
   if (!identity || identity.pending) throw new Error('The counter assignment needs review. Resolve any pending setup or contact DineDesk before removing local data.');
   if (!assigned) {
    if (existsSync(fence) || state.revision || state.orders.length || state.invoices.length || state.shifts.length || state.outbox.length) {
     throw new Error('This unassigned counter contains local records. Contact DineDesk to verify their cloud delivery.');
    }
    return {};
   }

   const {deviceSecret, ...binding} = assigned;
   if (binding.restaurantId !== state.tenantId || binding.branchId !== state.outletId) {
    throw new Error('The local records and counter assignment identify different branches. Contact DineDesk.');
   }
   // The legacy outbox is unused by installed, activated hubs. Business delivery
   // tracks pending, invalid and not-yet-materialized cloud records independently.
   const deliveryStatus = () => ({
    pending: Number(db.prepare("SELECT count(*) AS n FROM business_outbox WHERE status='pending'").get()?.n),
    invalid: Number(db.prepare("SELECT count(*) AS n FROM business_outbox WHERE status!='pending'").get()?.n),
    dirty: Number(db.prepare('SELECT count(*) AS n FROM business_dirty').get()?.n),
    complete: db.prepare("SELECT value FROM business_sync_meta WHERE key='backfill_complete'").get()?.value === 'true',
   });
   const outstanding = (status: ReturnType<typeof deliveryStatus>) => status.pending || status.invalid || status.dirty || !status.complete;
   let status = deliveryStatus();
   if (outstanding(status) && syncPending && !releaseCounter && activation.url && activation.key && !existsSync(fence)) {
    const delivery = new BusinessDelivery(db, () => state);
    const worker = new BranchBusinessSync({db, delivery}, activation);
    // The normal service is stopped. Allow a bounded flush before taking the backup.
    for (let batch = 0; batch < 8; batch++) {
     await worker.tick(true);
     const next = deliveryStatus();
     if (!outstanding(next) || worker.failures || (next.pending === status.pending && next.dirty === status.dirty && next.complete === status.complete && !delivery.pending(1,true).length)) break;
     status = next;
    }
    status = deliveryStatus();
   }
   if (outstanding(status)) {
    const reason = !activation.url || !activation.key ? 'This hub has no cloud project configured.'
     : status.invalid ? 'The cloud rejected some records. Review the rejected items in Cloud Delivery.'
     : 'Leave the hub running and check connectivity and progress in Cloud Delivery before retrying.';
    throw new Error(`There are unsynced restaurant records. Pending: ${status.pending}. Rejected: ${status.invalid}. Local changes awaiting processing: ${status.dirty}. Backfill: ${status.complete ? 'complete' : 'incomplete'}. ${reason}` + scope);
   }
   if (releaseCounter) {
    const alreadyPaused = existsSync(fence);
    const response = await posSetupRpc(activation, 'pos_release_counter', {
     device_secret: deviceSecret, expected_restaurant: binding.restaurantId, expected_branch: binding.branchId,
    }, () => {
     // An interrupted request may have committed. Prevent this identity from
     // resuming operations until an administrator retries removal.
     if (!alreadyPaused) writeFileSync(fence, '', {flag: 'wx'});
    });
    if (response.status === 404) {
     if (!alreadyPaused) unlinkSync(fence);
     throw new Error('Cloud counter release is unavailable. Ask DineDesk to enable it and retry removal.');
    }
    const result: unknown = response.ok ? await response.json() : undefined;
    if (z.object({error: z.literal('approval_required')}).safeParse(result).success) {
     if (existsSync(fence)) unlinkSync(fence);
     throw new Error('Cloud counter release requires current Company Admin approval. Open View activation, authorize release and retry.');
    }
    if (z.object({error: z.literal('assignment_mismatch')}).safeParse(result).success) {
     if (!alreadyPaused) unlinkSync(fence);
     throw new Error('Cloud counter release was refused because this PC’s assignment could not be matched. Contact DineDesk.');
    }
    if (!z.object({released: z.literal(true)}).safeParse(result).success) {
     throw new Error('Cloud counter release could not be verified. Check connectivity or contact DineDesk, then retry removal.');
    }
   }
   return {binding};
  } finally {db.close();}
 } finally {unlock();}
}

export async function runCounterRemoval(directory: string, activation: ActivationOptions, releaseCounter: boolean) {
 let result;
 try {
  result = {ok: true, ...await checkCounterRemoval(directory, activation, releaseCounter, !releaseCounter)};
 } catch (error) {
  const message = error instanceof Error ? error.message : '';
  result = {ok: false, error: /^(The restaurant database|Resolve pending|Close all|The counter assignment|This unassigned|The local records|There are unsynced|Windows could not|Cloud counter release|POS setup|Unable to reach)/.test(message)
   ? message : 'DineDesk could not verify the local database or counter identity. Contact DineDesk.'};
 }
 const path = join(directory, removalResult);
 writeFileSync(path + '.tmp', JSON.stringify(result));
 renameSync(path + '.tmp', path);
}

import {paymentMethods, type Shift, type ShiftCollections, type State} from '../../contracts/src/index';

export const cashDenominations = [500, 200, 100, 50, 20, 10, 5, 2, 1] as const;

export function shiftPaymentTotals(state: State, shift: Shift) {
 const methods = Object.fromEntries(paymentMethods.map(method => [method, {collected: 0, refunds: 0}])) as ShiftCollections;
 const opened = Date.parse(shift.opened);
 const closed = shift.closed ? Date.parse(shift.closed) : Infinity;
 let reliable = Number.isFinite(opened) && closed >= opened;
 function includes(record: {shiftId?: string | null; time: string}) {
  if (record.shiftId !== undefined) return record.shiftId === shift.id;
  const time = Date.parse(record.time);
  if (!Number.isFinite(time)) reliable = false;
  return time >= opened && time <= closed;
 }
 for (const invoice of state.invoices) {
  for (const payment of invoice.payments) {
   if (payment.status !== 'succeeded' || !includes(payment)) continue;
   const method = methods[payment.method];
   if (method) method.collected += payment.amount + (payment.tip ?? 0);
   else reliable = false;
  }
  for (const refund of invoice.refunds) {
   if (!includes(refund)) continue;
   const payment = invoice.payments.find(payment => payment.id === refund.paymentId);
   const method = payment && methods[payment.method];
   if (method) method.refunds += refund.amount;
   else reliable = false;
  }
 }
 return {methods, reliable};
}

export function drawerExpected(shift: Shift, cash: ShiftCollections['Cash']) {
 return shift.opening + cash.collected - cash.refunds
  + shift.movements.reduce((total, movement) => total + (movement.kind === 'paid-in' ? movement.amount : -movement.amount), 0);
}

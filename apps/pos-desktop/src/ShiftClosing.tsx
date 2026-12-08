import {useState} from 'react';
import {Button} from '../../../packages/ui/src/index';
import {paymentMethods, type Shift, type ShiftCollections, type State} from '../../../packages/contracts/src/index';
import {money} from '../../../packages/domain/src/index';
import {cashDenominations, drawerExpected, shiftPaymentTotals} from '../../../packages/domain/src/shift-collections';

export function ShiftPaymentSummary({collections}: {collections?: ShiftCollections}) {
 if (!collections) return <p>Breakdown unavailable</p>;
 const totals = paymentMethods.reduce((sum, method) => ({
  collected: sum.collected + collections[method].collected,
  refunds: sum.refunds + collections[method].refunds,
 }), {collected: 0, refunds: 0});
 return <table className="shift-payment-summary">
  <thead><tr><th>Payment method</th><th>Collected</th><th>Refunds</th></tr></thead>
  <tbody>{paymentMethods.map(method => <tr key={method}>
   <td>{method}</td><td>{money(collections[method].collected)}</td><td>{money(collections[method].refunds)}</td>
  </tr>)}</tbody>
  <tfoot><tr><th>Total</th><td>{money(totals.collected)}</td><td>{money(totals.refunds)}</td></tr></tfoot>
 </table>;
}

export function drawerVariance(value?: number) {
 if (value === undefined) return '—';
 if (value === 0) return 'Balanced';
 return (value < 0 ? 'Shortage ' : 'Excess ') + money(Math.abs(value));
}

function ShiftFigures({shift, collections, expected, counted, variance}: {
 shift: Shift; collections?: ShiftCollections; expected?: number; counted?: number; variance?: number;
}) {
 return <div className="shift-figures">
  <section aria-label="Shift collections">
   <h3>Shift collections</h3>
   <ShiftPaymentSummary collections={collections}/>
  </section>
  <section aria-label="Cash drawer">
   <h3>Cash drawer</h3>
   <dl aria-live="polite">
    <dt>Opening float</dt><dd>{money(shift.opening)}</dd>
    <dt>Expected cash</dt><dd>{expected === undefined ? '—' : money(expected)}</dd>
    <dt>Counted cash</dt><dd>{counted === undefined ? '—' : money(counted)}</dd>
    <dt>Drawer difference</dt><dd>{drawerVariance(variance)}</dd>
   </dl>
  </section>
 </div>;
}

export function ClosedShiftFigures({shift}: {shift: Shift}) {
 return <ShiftFigures shift={shift} collections={shift.collections} expected={shift.expected} counted={shift.counted} variance={shift.variance}/>;
}

export function ShiftDeclaration({state, shift, busy, close}: {
 state: State; shift: Shift; busy: boolean; close: (denominations: Record<string, number>) => Promise<void>;
}) {
 const [counts, setCounts] = useState<Record<string, string>>({});
 const denominations = Object.fromEntries(cashDenominations.map(denomination => [denomination, Number(counts[denomination] || 0)]));
 const counted = cashDenominations.reduce((sum, denomination) => sum + denomination * 100 * denominations[denomination], 0);
 const valid = Number.isSafeInteger(counted) && Object.values(denominations).every(count => Number.isSafeInteger(count) && count >= 0 && count <= 10_000_000_000);
 const {methods, reliable} = shiftPaymentTotals(state, shift);
 const expected = shift.expected ?? drawerExpected(shift, methods.Cash);
 const collections = shift.expected !== undefined ? shift.collections : reliable ? methods : undefined;
 return <form className="form-stack" onSubmit={async event => { event.preventDefault(); if (valid) await close(denominations); }}>
  <ShiftFigures shift={shift} collections={collections} expected={expected}
   counted={valid ? counted : undefined} variance={valid ? counted - expected : undefined}/>
  <div className="denominations">{cashDenominations.map(denomination => <label key={denomination} className="field">
   <span>₹{denomination} × count</span>
   <input name={String(denomination)} type="number" min="0" step="1" value={counts[denomination] ?? '0'}
    onChange={event => setCounts({...counts, [denomination]: event.target.value})}/>
  </label>)}</div>
  <p className="muted">Open and unpaid orders stay open for the next shift. Differences require manager review.</p>
  <Button disabled={busy || !valid}>Close &amp; save declaration</Button>
 </form>;
}

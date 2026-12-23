import {paymentMethods, type Shift, type ShiftCollections} from '../../contracts/src/index';
import {money} from '../../domain/src/index';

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

export function ShiftFigures({shift, collections, expected, counted, variance}: {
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
    {(['paid-in','paid-out','drop'] as const).map((kind,i)=><div key={kind}><dt>{['Cash added','Cash expenses','Withdrawals'][i]}</dt><dd>{money(shift.movements.filter(m=>m.kind===kind).reduce((n,m)=>n+m.amount,0))}</dd></div>)}
    {shift.split&&<><dt>Split bills ({shift.split.bills}, included above)</dt><dd>{money(shift.split.collected)}</dd></>}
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

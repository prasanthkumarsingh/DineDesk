import {useState} from 'react';
import {useQuery} from '@tanstack/react-query';
import type {SupabaseClient} from '@supabase/supabase-js';

type Bill = {
    bill: {order_id: string};
    lines: {line_id: string; item_name_at_sale: string; qty: string; unit_price_inr: string; line_total_inr: string}[];
    payments: {payment_id: string; paid_at_local: string; method: string; amount_inr: string}[];
};
const currency = new Intl.NumberFormat('en-IN', {style: 'currency', currency: 'INR'});
const rupees = (value: string) => currency.format(Number(value));

export function ImportedBill({db, userId, restaurant, branch, bill}: {
    db: SupabaseClient; userId: string; restaurant: string; branch: string; bill: string;
}) {
    const [open, setOpen] = useState(false);
    const query = useQuery({
        queryKey: ['imported-bill', userId, restaurant, branch, bill],
        enabled: open,
        queryFn: async () => {
            const {data, error} = await db.rpc('read_imported_bill', {
                target_restaurant: restaurant, target_branch: branch, bill_code: bill,
            });
            if (error) throw Error(error.message);
            return data as Bill;
        },
    });
    return <details onToggle={event => setOpen(event.currentTarget.open)}>
        <summary>Open imported bill {bill}</summary>
        {open && query.isPending && <p role="status">Loading bill…</p>}
        {open && query.isError && <p role="alert">{query.error.message}</p>}
        {open && query.data && <>
            <h4>Items as sold on order {query.data.bill.order_id}</h4>
            <div className="cloud-table-wrap" tabIndex={0} role="region" aria-label="Imported bill items"><table className="cloud-table"><thead><tr><th>Item</th><th>Quantity</th><th>Unit price</th><th>Total</th></tr></thead>
                <tbody>{query.data.lines.map(line => <tr key={line.line_id}>
                    <td>{line.item_name_at_sale}</td><td>{line.qty}</td>
                    <td>{rupees(line.unit_price_inr)}</td><td>{rupees(line.line_total_inr)}</td>
                </tr>)}</tbody>
            </table></div>
            <h4>Payments</h4>
            <ul>{query.data.payments.map(payment => <li key={payment.payment_id}>
                {payment.payment_id} · {payment.paid_at_local} · {payment.method} · {rupees(payment.amount_inr)}
            </li>)}</ul>
        </>}
    </details>;
}

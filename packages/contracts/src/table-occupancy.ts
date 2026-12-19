import type {Order, State} from './index';

type FloorState = Pick<State,'orders'|'tickets'> & Partial<Pick<State,'invoices'>>;

// Sessions are opened before the first dish so concurrent devices can share an ID.
// A session alone is not evidence that the table is in use.
export function occupiedTables(state: FloorState) {
    const committed = new Set(state.tickets.map(ticket => ticket.orderId));
    for (const bill of state.invoices ?? []) committed.add(bill.orderId);
    const occupied = new Map<string, Order>();
    for (const order of state.orders) {
        if (order.mode !== 'Dine-in' || order.status !== 'open') continue;
        if (committed.has(order.id) || order.lines.some(line => line.qty > 0 || line.sent > 0)) {
            occupied.set(order.table, order);
        }
    }
    return occupied;
}

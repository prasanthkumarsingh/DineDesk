import type {Invoice, State} from '../../contracts/src/index';

export const printColumns = 32;
export const printRule = '-'.repeat(printColumns);
const currency = new Intl.NumberFormat('en-IN', {minimumFractionDigits: 2, maximumFractionDigits: 2});
const quantity = new Intl.NumberFormat('en-IN', {maximumFractionDigits: 6, useGrouping: false});
const amount = (paise: number) => currency.format(paise / 100);

export function wrapPrint(value: string, width = printColumns): string[] {
    const words = value.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').trim().split(/\s+/u);
    const lines: string[] = [];
    let line = '';
    for (let word of words) {
        if (line && line.length + 1 + word.length > width) {
            lines.push(line);
            line = '';
        }
        while (word.length > width) {
            lines.push(word.slice(0, width));
            word = word.slice(width);
        }
        line += (line ? ' ' : '') + word;
    }
    if (line) lines.push(line);
    return lines;
}

export function centerPrint(value: string) {
    return wrapPrint(value).map(line => line.padStart(Math.floor((printColumns + line.length) / 2)));
}

export function printDate(value: string, timezone = 'Asia/Kolkata') {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '' : new Intl.DateTimeFormat('en-IN', {
        day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
        timeZone: timezone,
    }).format(date);
}

function totalRow(label: string, paise: number) {
    const value = amount(paise);
    const width = printColumns - value.length - 1;
    const lines = wrapPrint(label, width);
    return [...lines.slice(0, -1), (lines.at(-1) ?? '').padEnd(width) + ' ' + value];
}

export function customerBillText(invoice: Invoice, state: Pick<State, 'settings' | 'orders' | 'tables' | 'tickets'>) {
    const {settings} = state;
    const order = state.orders.find(item => item.id === invoice.orderId);
    const table = invoice.reference || order?.table;
    const tableName = state.tables.find(item => item.id === table)?.name || table;
    const channel = invoice.channel || order?.mode;
    const tokens = state.tickets.filter(ticket => !ticket.kind && ticket.orderId === invoice.orderId &&
        Date.parse(ticket.time) <= Date.parse(invoice.time) && ticket.changes.some(change => change.action === 'ADD'));
    const receipt = settings.billPrint;
    const header = [
        ...centerPrint(settings.restaurant.toLocaleUpperCase('en-IN')),
        ...(receipt?.address || '').split(/\r?\n/).flatMap(line => centerPrint(line)),
        ...(receipt?.gstin ? centerPrint('GSTIN: ' + receipt.gstin) : []),
        ...centerPrint(invoice.status === 'void' ? 'VOID CUSTOMER BILL' : 'CUSTOMER BILL'),
        printRule,
        ...wrapPrint('Bill No.: ' + invoice.id),
        ...wrapPrint(printDate(invoice.time, settings.timezone)),
        ...wrapPrint([channel === 'Dine-in' && tableName ? 'Dine-in: ' + tableName :
            channel || tableName, invoice.guest && invoice.guest !== 'Table' ? invoice.guest : ''].filter(Boolean).join(' / ')),
        ...(invoice.issuedBy ? wrapPrint('Cashier: ' + invoice.issuedBy) : []),
        ...(tokens.length ? wrapPrint('KOT No.: ' + tokens.map(ticket => ticket.number).join(', ')) : []),
        printRule,
    ];

    const rows = invoice.lines.map(line => ({
        label: line.name,
        quantity: quantity.format(line.qty),
        modifier: line.modifier,
        price: amount(line.rate),
        lineAmount: amount(line.gross ?? line.net + (line.discount ?? 0)),
    }));
    const qtyWidth = Math.max(4, ...rows.map(row => row.quantity.length));
    const priceWidth = Math.max(5, ...rows.map(row => row.price.length));
    const amountWidth = Math.max(6, ...rows.map(row => row.lineAmount.length));
    const itemWidth = printColumns - qtyWidth - priceWidth - amountWidth - 3;
    const itemRow = (item: string, qty: string, price: string, total: string) =>
        [item.padEnd(itemWidth), qty.padStart(qtyWidth), price.padStart(priceWidth), total.padStart(amountWidth)].join(' ');
    if (itemWidth >= 8) {
        header.push(itemRow('Item', 'Qty', 'Price', 'Amount'), printRule);
        for (const row of rows) {
            const [first = '', ...rest] = wrapPrint(row.label, itemWidth);
            header.push(itemRow(first, row.quantity, row.price, row.lineAmount), ...rest);
            if (row.modifier) header.push(...wrapPrint(row.modifier, printColumns - 2).map(line => '  ' + line));
        }
    } else {
        header.push('Items', printRule);
        for (const row of rows) {
            header.push(...wrapPrint(row.label), ...wrapPrint('Qty ' + row.quantity + ' x ' + row.price),
                ...wrapPrint('Amount ' + row.lineAmount));
            if (row.modifier) header.push(...wrapPrint(row.modifier, printColumns - 2).map(line => '  ' + line));
        }
    }

    const gross = invoice.gross ?? invoice.lines.reduce((sum, line) => sum + (line.gross ?? line.net + (line.discount ?? 0)), 0);
    const discount = invoice.discount ?? gross - invoice.subtotal;
    const charges = invoice.charges ?? [];
    const taxLabel = (rate: number) => rate > 0 ? ' ' + rate + '%' : '';
    const tax = receipt?.splitGst && invoice.taxBps > 0
        ? [...totalRow('CGST' + taxLabel(invoice.taxBps / 200), Math.ceil(invoice.tax / 2)),
            ...totalRow('SGST' + taxLabel(invoice.taxBps / 200), Math.floor(invoice.tax / 2))]
        : invoice.tax || invoice.taxBps ? totalRow('Tax' + taxLabel(invoice.taxBps / 100), invoice.tax) : [];
    const recorded = invoice.payments.filter(payment => payment.status === 'succeeded' &&
        payment.verification !== 'mock' && payment.settlement !== 'simulated');
    const simulated = invoice.payments.some(payment => payment.verification === 'mock' || payment.settlement === 'simulated');
    const paid = recorded.reduce((sum, payment) => sum + payment.amount, 0);
    const cash = recorded.filter(payment => payment.method === 'Cash');
    const credits = (invoice.credits ?? []).reduce((sum, credit) => sum + credit.net + credit.tax + credit.charges, 0);
    const balance = Math.max(0, invoice.total - paid - credits);
    return [
        ...header, printRule,
        ...wrapPrint('Total qty: ' + quantity.format(invoice.lines.reduce((sum, line) => sum + line.qty, 0))),
        ...totalRow('Subtotal', gross),
        ...(discount ? [...totalRow('Discount', -discount), ...totalRow('Net subtotal', invoice.subtotal)] : []),
        ...charges.filter(charge => charge.amount !== 0).flatMap(charge => totalRow(charge.name, charge.amount)),
        ...tax, printRule, ...totalRow('GRAND TOTAL (INR)', invoice.total), printRule,
        ...recorded.flatMap(payment => totalRow('Paid via ' + payment.method, payment.amount)),
        ...(recorded.length ? totalRow('Recorded paid', paid) : []),
        ...(cash.length ? [...totalRow('Cash received', cash.reduce((sum, payment) => sum + payment.received, 0)),
            ...totalRow('Change returned', cash.reduce((sum, payment) => sum + payment.change, 0))] : []),
        ...(credits ? totalRow('Credits applied', credits) : []),
        ...(invoice.refunds.length ? totalRow('Refunds recorded', invoice.refunds.reduce((sum, refund) => sum + refund.amount, 0)) : []),
        ...(invoice.status !== 'void' && balance ? totalRow('Balance due', balance) : []),
        ...(simulated ? wrapPrint('Simulated payment excluded') : []),
        printRule, ...centerPrint('Thank you. Visit again!'),
    ].join('\n');
}

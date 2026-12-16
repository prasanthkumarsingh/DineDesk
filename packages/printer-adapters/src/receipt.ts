import type {Invoice, State} from '../../contracts/src/index';
import {receiptColumns, receiptLine, receiptPair, receiptRule, type ReceiptRow} from './layout';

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

export function customerBill(invoice: Invoice, state: Pick<State, 'settings' | 'orders' | 'tables' | 'tickets'>) {
    const {settings} = state;
    const order = state.orders.find(item => item.id === invoice.orderId);
    const table = invoice.reference || order?.table;
    const tableName = state.tables.find(item => item.id === table)?.name || table;
    const channel = invoice.channel || order?.mode;
    const tokens = state.tickets.filter(ticket => !ticket.kind && ticket.orderId === invoice.orderId &&
        Date.parse(ticket.time) <= Date.parse(invoice.time) && ticket.changes.some(change => change.action === 'ADD'));
    // Updated kitchen tickets refer back to the original customer token.
    const tokenNumbers = new Set(tokens.map(ticket => {
        const number = ticket.originalKot?.number ?? ticket.number;
        return number.match(/(?:^|\bKOT[- ]*)0*(\d+)$/i)?.[1];
    }).filter(Boolean));
    const tokenLine = tokenNumbers.size ? 'Token No.: ' + [...tokenNumbers].join(', ') : '';
    const receipt = invoice.billHeader ?? settings.billPrint;
    const savedName = invoice.billHeader?.restaurant?.trim();
    const restaurant = savedName && savedName !== 'Restaurant (awaiting activation)' ? savedName : settings.restaurant;
    const cashier = invoice.billHeader?.cashier ?? invoice.issuedBy;
    const manager = receipt?.manager || '—';
    const header = [
        ...centerPrint(restaurant.toLocaleUpperCase('en-IN')),
        ...(receipt?.address || '').split(/\r?\n/).flatMap(line => centerPrint(line)),
        ...(receipt?.gstin ? centerPrint('GSTIN: ' + receipt.gstin) : []),
        ...centerPrint(invoice.status === 'void' ? 'VOID CUSTOMER BILL' : 'CUSTOMER BILL'),
        printRule,
        ...wrapPrint('Bill No.: ' + invoice.id),
        ...wrapPrint(printDate(invoice.time, settings.timezone)),
        ...wrapPrint([channel === 'Dine-in' && tableName ? 'Dine-in: ' + tableName :
            channel || tableName, invoice.guest && invoice.guest !== 'Table' ? invoice.guest : ''].filter(Boolean).join(' / ')),
        ...wrapPrint('Name: ' + manager),
        ...(cashier ? wrapPrint('Cashier: ' + cashier) : []),
        ...(tokenLine ? wrapPrint(tokenLine) : []),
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
        [item.padEnd(itemWidth), qty.padStart(Math.floor((qtyWidth + qty.length) / 2)).padEnd(qtyWidth), price.padStart(priceWidth), total.padStart(amountWidth)].join(' ');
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
    const adjustments: [string, number][] = [];
    if (discount) adjustments.push(['Discount', -discount], ['Net subtotal', invoice.subtotal]);
    for (const charge of charges) {
        if (charge.amount) adjustments.push([charge.name, charge.amount]);
    }
    // Allocate the recorded tax so split invoices and odd paise always reconcile.
    const extraRate = invoice.billHeader?.extraBps || 0;
    const extra = extraRate ? Math.round(invoice.tax * extraRate / invoice.taxBps) : 0;
    const base = invoice.tax - extra;
    const rate = invoice.taxBps - extraRate;
    if (receipt?.splitGst && rate > 0) {
        adjustments.push(['CGST' + taxLabel(rate / 200), Math.ceil(base / 2)],
            ['SGST' + taxLabel(rate / 200), Math.floor(base / 2)]);
    } else if (base || rate) {
        adjustments.push(['Tax' + taxLabel(rate / 100), base]);
    }
    if (extraRate) adjustments.push([(receipt?.extraName || 'Additional tax') + taxLabel(extraRate / 100), extra]);
    const recorded = invoice.payments.filter(payment => payment.status === 'succeeded' &&
        payment.verification !== 'mock' && payment.settlement !== 'simulated');
    const simulated = invoice.payments.some(payment => payment.verification === 'mock' || payment.settlement === 'simulated');
    const paid = recorded.reduce((sum, payment) => sum + payment.amount, 0);
    const cash = recorded.filter(payment => payment.method === 'Cash');
    const credits = (invoice.credits ?? []).reduce((sum, credit) => sum + credit.net + credit.tax + credit.charges, 0);
    const balance = Math.max(0, invoice.total - paid - credits);
    const corrections: [string, number][] = [];
    const settlement = (invoice.credits ?? []).reduce((sum,c)=>sum+(c.settlementDiscount?c.net:0),0);
    if (settlement) corrections.push(['Settlement discount', -settlement], ['Final bill', invoice.total-settlement]);
    if (credits>settlement) corrections.push(['Credits applied', credits-settlement]);
    if (invoice.refunds.length) corrections.push(['Refunds recorded', invoice.refunds.reduce((sum, refund) => sum + refund.amount, 0)]);
    if (invoice.status !== 'void' && balance) corrections.push(['Balance due', balance]);
    const totalQty = quantity.format(invoice.lines.reduce((sum, line) => sum + line.qty, 0));
    const tips = recorded.reduce((sum, payment) => sum + (payment.tip ?? 0), 0);
    const change = cash.reduce((sum, payment) => sum + payment.change, 0);
    const text = [
        ...header, printRule,
        ...wrapPrint('Total qty: ' + totalQty),
        ...totalRow('Subtotal', gross),
        ...adjustments.flatMap(([label, value]) => totalRow(label, value)),
        printRule, ...totalRow('GRAND TOTAL (INR)', invoice.total), printRule,
        ...recorded.flatMap(payment => totalRow('Paid via ' + payment.method, payment.amount)),
        ...(recorded.length ? totalRow('Recorded paid', paid) : []),
        ...(tips ? [...totalRow('Tip', tips), ...totalRow('Paid including tip', paid + tips)] : []),
        ...(cash.length ? [...totalRow('Cash received', cash.reduce((sum, payment) => sum + payment.received, 0)),
            ...totalRow('Change returned', change)] : []),
        ...corrections.flatMap(([label, value]) => totalRow(label, value)),
        ...(simulated ? wrapPrint('Simulated payment excluded') : []),
        printRule, ...centerPrint('Thank you. Visit again!'),
    ].join('\n');
    const [date, time] = printDate(invoice.time, settings.timezone)
        .replace(/(\d{2}\/\d{2}\/)\d{2}(\d{2})/, '$1$2').split(/,?\s+/);
    const totalLine = (label: string, value: string, bold = false): ReceiptRow => ({
        cells: [{text: label, width: 61, align: 'right', bold},
            {text: value, width: 39, align: 'right', bold}],
    });
    const summary = ([label, value]: [string, number]) => totalLine(label, amount(value));
    const itemColumns = (values: string[]) => {
        const price = Math.min(28, 20 + Math.max(0, priceWidth - 6) * 3);
        const total = Math.min(30, 22 + Math.max(0, amountWidth - 6) * 3);
        const qty = Math.min(20, 12 + Math.max(0, qtyWidth - 4) * 3);
        const row = receiptColumns(values, [100 - price - total - qty, qty, price, total]);
        row.cells[1].align = 'center';
        return row;
    };
    const receiptRows: ReceiptRow[] = [
        receiptLine(restaurant.toLocaleUpperCase('en-IN'), 'center', true),
        ...(receipt?.address || '').split(/\r?\n/).filter(Boolean).map(line => receiptLine(line, 'center')),
        ...(receipt?.gstin ? [receiptLine('GSTNO: ' + receipt.gstin, 'center')] : []),
        ...(invoice.status === 'void' ? [receiptLine('VOID CUSTOMER BILL', 'center', true)] : []),
        receiptRule,
        receiptLine('Name: ' + manager),
        receiptRule,
        {cells: [{text: date ? 'Date: ' + date : '', width: 50},
            {text: channel === 'Dine-in' && tableName ? 'Dine In: ' + tableName : channel || tableName || '', width: 50, bold: true}]},
        ...(time ? [receiptLine(time)] : []),
        receiptPair(cashier ? 'Cashier: ' + cashier : '', 'Bill No.: ' + invoice.id),
        ...(tokenLine ? [receiptLine(tokenLine, 'left', true)] : []),
        receiptRule,
        itemColumns(['Item', 'Qty.', 'Price', 'Amount']),
        receiptRule,
        ...rows.flatMap(row => [
            {...itemColumns([row.label, row.quantity, row.price, row.lineAmount]), gap: 0.34},
            ...(row.modifier ? [receiptLine('  ' + row.modifier)] : []),
        ]),
        receiptRule,
        receiptColumns(['Total Qty: ' + totalQty, 'Sub Total', amount(gross)], [36, 25, 39]),
        ...adjustments.map(summary),
        receiptRule,
        totalLine('Grand Total', '₹ ' + amount(invoice.total), true),
        ...(tips ? [summary(['Tip', tips])] : []),
        ...(recorded.length ? [summary(['Customer Paid', paid + tips + change]), summary(['Return to Customer', change])] : []),
        ...recorded.map(payment => receiptLine('Paid via ' + payment.method +
            (recorded.length > 1 ? ' ' + amount(payment.amount) : ''))),
        ...corrections.map(summary),
        ...(simulated ? [receiptLine('Simulated payment excluded')] : []),
        receiptRule, receiptLine('Thank You Visit Again', 'center'),
    ];
    return {text, receiptRows};
}

export function customerBillText(invoice: Invoice, state: Parameters<typeof customerBill>[1]) {
    return customerBill(invoice, state).text;
}

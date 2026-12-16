import {salesChannels, type Ticket, type PrintJob} from '../../contracts/src/index';
import {centerPrint, printDate, printRule, wrapPrint} from './receipt';
import {receiptColumns, receiptLine, receiptPair, receiptRule, type ReceiptRow} from './layout';
export {customerBill, customerBillText} from './receipt';
export interface PrinterAdapter {print(ticket:Ticket,job:PrintJob):Promise<'printed'|'failed'|'delivery-unknown'>}
export interface PrinterRoute {station:string;destination:'KITCHEN'|'COUNTER';adapter:'simulated'|'hardware';address:string}
// Hardware implementations must return delivery-unknown after an ambiguous write.
// A successful socket write alone is not evidence of paper delivery.
export interface HardwarePrinterAdapter extends PrinterAdapter {readonly model:string;readonly connection:string}
export class SimulatedPrinter implements PrinterAdapter {constructor(private result:'printed'|'failed'|'delivery-unknown'='printed'){}async print(_ticket:Ticket,_job:PrintJob){return this.result;}}
export function ticketText(ticket: Ticket, job: PrintJob, timezone?: string) {
    const copy = job.reprints ? centerPrint(ticket.kind === 'bill' ? 'DUPLICATE' : 'REPRINT') : [];
    const simulation = job.printingMode === 'physical' ? [] : ['', ...centerPrint('SIMULATION - NO PAPER OUTPUT')];
    if (ticket.kind && ticket.text) return [...copy, ticket.text, ...simulation].join('\n');
    const service = salesChannels.some(channel => channel !== 'Dine-in' && channel === ticket.table);
    return [
        ...copy, ...centerPrint(ticket.originalKot ? 'MODIFIED / UPDATED KOT' : 'KITCHEN ORDER TICKET'), ...centerPrint(job.copy + ' COPY'),
        ...(ticket.originalKot ? [
            ...wrapPrint('Updated: ' + printDate(ticket.time, timezone)),
            ...wrapPrint('Original: ' + ticket.originalKot.number),
            ...wrapPrint(printDate(ticket.originalKot.time, timezone)),
        ] : []),
        printRule,
        ...wrapPrint(ticket.number),
        ...wrapPrint(service ? 'Service: ' + ticket.table : 'Table: ' + (ticket.tableName || ticket.table)),
        ...wrapPrint('Station: ' + ticket.station),
        ...wrapPrint('Waiter: ' + ticket.waiter),
        ...(ticket.originalKot ? [] : wrapPrint(printDate(ticket.time, timezone))),
        printRule,
        ...ticket.changes.flatMap((line, index) => [
            ...(index > 0 ? [''] : []),
            ...(line.oldQty !== undefined ? [
                ...wrapPrint((line.newQty === 0 ? '[Cancelled] ' : '[Modified] ') + line.name),
                'Change          Old       New',
                'Quantity       ' + String(line.oldQty).padStart(4) + '      ' + String(line.newQty).padStart(4),
                line.action + ' ' + line.qty,
            ] : wrapPrint(line.action + ' ' + line.qty + ' x ' + line.name)),
            ...(line.modifier ? wrapPrint('Modifier: ' + line.modifier, 30).map(text => '  ' + text) : []),
            ...(line.note ? wrapPrint('Note: ' + line.note, 30).map(text => '  ' + text) : []),
        ]),
        printRule, ...simulation,
    ].join('\n');
}
export function ticketReceiptRows(ticket: Ticket, job: PrintJob, timezone?: string): ReceiptRow[] | undefined {
    const copy = job.reprints ? [receiptLine(ticket.kind === 'bill' ? 'Duplicate' : 'Reprint', 'center')] : [];
    const simulation = job.printingMode === 'physical' ? [] : [receiptLine('SIMULATION - NO PAPER OUTPUT', 'center', true)];
    if (ticket.kind) return ticket.receiptRows ? [...copy, ...ticket.receiptRows, ...simulation] : undefined;

    const service = salesChannels.some(channel => channel !== 'Dine-in' && channel === ticket.table);
    return [
        ...copy,
        receiptLine(ticket.originalKot ? 'MODIFIED / UPDATED KOT' : 'Kitchen Order Ticket', 'center', true),
        receiptLine(job.copy + ' COPY', 'center'),
        ...(ticket.originalKot ? [
            receiptLine('Updated: ' + printDate(ticket.time, timezone), 'center', true),
            receiptLine('Original: ' + ticket.originalKot.number, 'center'),
            receiptLine(printDate(ticket.originalKot.time, timezone), 'center'),
        ] : []),
        receiptRule,
        ...(ticket.originalKot ? [
            receiptLine(ticket.number, 'center', true),
            receiptLine(service ? ticket.table : 'Dine In', 'center'),
            ...(!service ? [receiptLine('Table No: ' + (ticket.tableName || ticket.table), 'center', true)] : []),
        ] : [receiptPair('Token No.: ' + ticket.number,
            (service ? 'Service: ' : 'Table: ') + (service ? ticket.table : ticket.tableName || ticket.table), true)]),
        receiptPair('Waiter: ' + ticket.waiter, 'Station: ' + ticket.station),
        ...(!ticket.originalKot ? [receiptLine(printDate(ticket.time, timezone))] : []),
        receiptRule,
        receiptColumns(['Item', 'Qty.'], [82, 18]),
        receiptRule,
        ...ticket.changes.flatMap(line => [
            ...(line.oldQty !== undefined ? [
                ...(line.newQty === 0 ? [receiptLine('[Cancelled]', 'left', true)] : []),
                {cells:[{text:line.newQty === 0 ? line.name : '[Modified] ' + line.name,width:82,bold:true,strike:line.newQty === 0},
                    {text:String(line.newQty),width:18,align:'right' as const,bold:true}]},
                receiptColumns(['Change','Old','New'],[50,25,25]),
                receiptColumns(['Quantity',String(line.oldQty),String(line.newQty)],[50,25,25]),
                receiptLine(line.action + ' ' + line.qty, 'right', true),
            ] : [{cells: [{text: (line.action === 'CANCEL' ? 'CANCEL ' : '') + line.name, width: 82, bold: line.action === 'CANCEL'},
                {text: String(line.qty), width: 18, align: 'right' as const, bold: line.action === 'CANCEL'}], gap: 0.23}]),
            ...(line.modifier ? [receiptLine('  Modifier: ' + line.modifier)] : []),
            ...(line.note ? [receiptLine('  Note: ' + line.note)] : []),
        ]),
        receiptRule,
        ...simulation,
    ];
}

const escapeHTML = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

export function ticketHTML(ticket: Ticket, job: PrintJob, timezone?: string) {
    const rows = ticketReceiptRows(ticket, job, timezone);
    return receiptHTML(rows, rows ? undefined : ticketText(ticket, job, timezone));
}

export function receiptHTML(rows?: ReceiptRow[], text = '') {
    const paper = rows ? rows.map(row => row.rule ? '<hr>' :
        `<div class="row" style="margin-bottom:${Number(row.gap ?? 0)}em">${row.cells.map(cell =>
            `<span style="flex-basis:${Number(cell.width ?? 100)}%;${cell.align === 'center' && row.cells.length === 4 ? 'align-self:center;' : ''}text-align:${cell.align === 'center' ? 'center' : cell.align === 'right' ? 'right' : 'left'};font-weight:${cell.bold ? 700 : 400}${cell.strike ? ";text-decoration:line-through;text-decoration-thickness:0.12em" : ""}">${escapeHTML(cell.text)}</span>`
        ).join('')}</div>`).join('') : `<pre>${escapeHTML(text)}</pre>`;
    return `<!doctype html><html><head><meta charset="utf-8"><title>Print preview</title>
<style>@page{margin:3mm}body{box-sizing:border-box;max-width:74mm;margin:0 auto;font:10pt/1.18 "Segoe UI",sans-serif;color:#000;background:#fff}.row{display:flex;break-inside:avoid}.row span{box-sizing:border-box;min-width:0;overflow-wrap:anywhere;padding:0 .5mm;white-space:pre-wrap}hr{border:0;border-top:1.4pt solid;margin:1.6mm .5mm}pre{white-space:pre-wrap;overflow-wrap:anywhere}</style>
</head><body>${paper}</body></html>`;
}

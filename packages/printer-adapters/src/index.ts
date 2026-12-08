import {salesChannels, type Ticket, type PrintJob} from '../../contracts/src/index';
import {centerPrint, printDate, printRule, wrapPrint} from './receipt';
export {customerBillText} from './receipt';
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
        ...copy, ...centerPrint('KITCHEN ORDER TICKET'), ...centerPrint(job.copy + ' COPY'),
        printRule,
        ...wrapPrint(ticket.number),
        ...wrapPrint(service ? 'Service: ' + ticket.table : 'Table: ' + (ticket.tableName || ticket.table)),
        ...wrapPrint('Station: ' + ticket.station),
        ...wrapPrint('Waiter: ' + ticket.waiter),
        ...wrapPrint(printDate(ticket.time, timezone)),
        printRule,
        ...ticket.changes.flatMap((line, index) => [
            ...(index > 0 ? [''] : []),
            ...wrapPrint(line.action + ' ' + line.qty + ' x ' + line.name),
            ...(line.modifier ? wrapPrint('Modifier: ' + line.modifier, 30).map(text => '  ' + text) : []),
            ...(line.note ? wrapPrint('Note: ' + line.note, 30).map(text => '  ' + text) : []),
        ]),
        printRule, ...simulation,
    ].join('\n');
}
export function ticketHTML(ticket:Ticket,job:PrintJob){const escaped=ticketText(ticket,job).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');return `<!doctype html><html><head><meta charset="utf-8"><title>KOT print preview</title><style>@page{size:80mm auto;margin:3mm}body{width:74mm;margin:0;font:12px monospace}pre{white-space:pre-wrap;overflow-wrap:anywhere}</style></head><body><pre>${escaped}</pre></body></html>`;}

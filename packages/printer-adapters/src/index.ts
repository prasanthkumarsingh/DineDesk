import type {Ticket,PrintJob} from '../../contracts/src/index';
export interface PrinterAdapter {print(ticket:Ticket,job:PrintJob):Promise<'printed'|'failed'|'delivery-unknown'>}
export class SimulatedPrinter implements PrinterAdapter {constructor(private result:'printed'|'failed'|'delivery-unknown'='printed'){}async print(_ticket:Ticket,_job:PrintJob){return this.result;}}
export function ticketText(ticket:Ticket,job:PrintJob){return `${job.reprints?'REPRINT\n':''}${job.copy} COPY · ${ticket.station}\n${ticket.number} · ${ticket.table}\nWaiter: ${ticket.waiter}\n${ticket.time}\n--------------------------------\n${ticket.changes.map(l=>`${l.action} ${l.qty} × ${l.name}\n${l.modifier} ${l.note}`).join('\n')}\n--------------------------------\nSIMULATED PRINTER`;
}

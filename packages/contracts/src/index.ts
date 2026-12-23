import type {WaiterData} from './waiter';
import {z} from 'zod';
export const commandSchema=z.object({id:z.string().uuid(),revision:z.number().int().nonnegative(),type:z.enum(['cancelSent','cancelPaidFood','paymentCorrection','complimentary','drawer','priceOverride','discount','billAck','availability','availabilityRetry','open','add','edit','kot','move','invoice','pay','refund','shiftOpen','cash','shiftClose','review','print','billPrint','testPrint','settings','menu']),payload:z.record(z.string(),z.unknown())});
export const salesChannels=['Dine-in','Takeaway','Home Delivery','Swiggy','Zomato'] as const;
export type SalesChannel=typeof salesChannels[number];
export interface StaffSession {policyVersion?:number;name?:string;role?:string;actor:string;permissions:string[]}
export interface Availability {tenant_id:string;outlet_id:string;menu_item_id:string;channel:SalesChannel;is_enabled:boolean;revision:number;updated_at:string;updated_by:string;available_at?:string;resume_command_id?:string;external_status:'Not connected'|'Pending sync'|'Synced'|'Failed';external_error?:string;external_attempts:number;external_next_attempt?:string;external_reference?:string}
export interface AvailabilityAudit {actor:string;tenant_id:string;outlet_id:string;menu_item_id:string;changes:{channel:SalesChannel;previous:boolean;enabled:boolean;previous_available_at?:string;available_at?:string}[];timestamp:string;command_id:string}
export type Command=z.infer<typeof commandSchema>;
export const paymentMethods = ['Cash', 'UPI', 'Card', 'Pluxee'] as const;
export type Tender = typeof paymentMethods[number];
export type ShiftCollections = Record<Tender, {collected: number; refunds: number}>;
export interface MenuItem {id:string;name:string;category:string;price:number;veg:boolean;foodType?:'Veg'|'Non-Veg'|'Egg';eligible:boolean;station:string;icon:string;variants:{name:string;extra:number}[];modifiers:{name:string;extra:number}[];active:boolean;archived?:boolean;archiveReason?:string}
export interface Line {createdBy?:string;createdByName?:string;id:string;menuId:string;name:string;price:number;qty:number;sent:number;guest:string;held:boolean;note:string;modifier:string;sentModifier:string;sentNote:string;station:string;eligible:boolean;cancelReason?:string}
export interface Order {share?:{index:number;last:number};waiterId?:string;complimentary?:Record<string,number>;discountPaise?:number;id:string;table:string;guests:number;waiter:string;mode:SalesChannel;status:'open'|'completed';lines:Line[];created:string}
export interface ReceiptCell {
    text: string;
    width?: number;
    align?: 'left' | 'center' | 'right';
    bold?: boolean;
    strike?: boolean;
}

export interface ReceiptRow {
    cells: ReceiptCell[];
    rule?: boolean;
    gap?: number;
}

export interface Ticket {originalKot?:{number:string;time:string};receiptRows?:ReceiptRow[];tableName?:string;kind?:'bill'|'test';text?:string;id:string;number:string;orderId:string;table:string;waiter:string;time:string;station:string;changes:{menuId?:string;foodType?:import('./menu-diet').DietLabel;oldQty?:number;newQty?:number;name:string;qty:number;action:'ADD'|'CANCEL';modifier:string;note:string}[]}
export interface PrintJob {id:string;ticketId:string;copy:'KITCHEN'|'COUNTER';status:'queued'|'submitting'|'submitted'|'simulated'|'printed'|'failed'|'delivery-unknown';attempts:number;reprints:number;printingMode?:'simulation'|'physical';printer?:string;error?:string;nextAttempt?:string;submittedAt?:string}
export interface Payment {shiftId?:string;businessDate?:string;id:string;method:Tender;amount:number;received:number;change:number;tip?:number;status:'pending'|'failed'|'unknown'|'succeeded';verification:'manual'|'mock';settlement:'unsettled'|'simulated';reference:string;time:string}
export interface Allocation {lineId:string;qty:number}
export interface CreditNote {settlementDiscount?:boolean;id:string;time:string;businessDate?:string;net:number;tax:number;charges:number;reason:string;staff:string;manager?:string;lines:{lineId:string;qty:number;net:number}[]}
export interface BillPrint {address:string;gstin:string;splitGst:boolean;manager?:string;extraName?:string;extraBps?:number}
export interface Invoice {billHeader?:BillPrint & {restaurant:string;cashier:string};issuedBy?:string;approvedBy?:string;businessDate?:string;channel?:SalesChannel;reference?:string;status?:'issued'|'void';gross?:number;discount?:number;charges?:{name:string;amount:number}[];credits?:CreditNote[];id:string;orderId:string;guest:string;time:string;lines:{lineId:string;name:string;qty:number;rate:number;gross?:number;discount?:number;menuId?:string;category?:string;net:number;tax:number;total:number;eligible:boolean;modifier:string}[];subtotal:number;tax:number;total:number;taxBps:number;discountBps:number;payments:Payment[];refunds:{shiftId?:string|null;status?:'recorded';providerStatus?:'not-requested';businessDate?:string;id:string;paymentId:string;amount:number;reason:string;time:string}[]}
export interface Shift {split?:{bills:number;collected:number};cashierName?:string;cashier?:string;businessDate?:string;id:string;opened:string;closed?:string;opening:number;movements:{id:string;kind:'paid-in'|'paid-out'|'drop';amount:number;reason:string}[];expected?:number;counted?:number;variance?:number;denominations?:Record<string,number>;collections?:ShiftCollections;review?:string;reviewedBy?:string;reviewedAt?:string;sync:'queued'|'synced'}
export type StaffDirectoryEntry = {id:string; name:string; role:string; code:string};
export type FloorTable = {id:string; section:string; name?:string; seats?:number; archived?:boolean; disabled?:boolean};
export interface State extends WaiterData {revision:number;tenantId:string;outletId:string;availability?:Availability[];availabilityAudit?:AvailabilityAudit[];menu:MenuItem[];tables:FloorTable[];orders:Order[];tickets:Ticket[];jobs:PrintJob[];invoices:Invoice[];shifts:Shift[];settings:{billPrint?:BillPrint;enabledChannels?:SalesChannel[];enabledTenders?:Tender[];printingMode?:'simulation'|'physical';restaurant:string;timezone?:string;businessDayCutoff?:number;taxBps:number;discountBps:number;kitchenPrinter:string;counterPrinter:string;printerRoutes?:Record<string,{kitchen:string;counter:string}>;hideUnavailable?:boolean};events:{id:string;type:string;time:string;revision:number;payload?:unknown}[];outbox:{id:string;eventId:string;attempts:number;status:'queued';nextAttempt?:string;error?:string}[];commands:Record<string,{revision:number}>;audit:{time:string;action:string;reason:string;shiftId?:string;staff?:string;manager?:string;invoiceId?:string;item?:string;quantity?:number}[]}
export interface StorageAdapter {getSession?():Promise<StaffSession|undefined>;signOut?():Promise<void>;signIn?(staff:string,pin:string):Promise<StaffSession>;read():Promise<State>;execute(command:Command):Promise<State>}


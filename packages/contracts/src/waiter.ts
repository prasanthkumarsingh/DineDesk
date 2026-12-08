import {z} from 'zod';
import type {State, StaffSession} from './index';
export interface PairingDisplay {ready?:boolean;setupSupported?:boolean;address?:string;message?:string;outlet:string;image?:string;expiresAt?:number}

export const enrollmentSchema=z.object({address:z.url().refine(v=>new URL(v).protocol==='https:','HTTPS enrollment address required'),token:z.string().min(24),certificate:z.string().min(100).max(8192).optional()});
export const draftItemSchema=z.object({id:z.uuid(),menuId:z.string(),qty:z.number().int().min(1).max(1000),guest:z.string(),variant:z.string(),modifier:z.string().optional(),note:z.string().max(500)});
export const waiterCommandSchema=z.object({id:z.uuid(),revision:z.number().int().nonnegative(),tenantId:z.string(),outletId:z.string(),type:z.enum(['waiterJoin','waiterGuests','waiterSubmit','waiterBill','waiterServed','waiterSimulate','waiterBillAck']),payload:z.object({table:z.string().optional(),orderId:z.string().optional(),guests:z.number().int().min(1).max(12).optional(),items:z.array(draftItemSchema).max(100).optional(),ticketId:z.string().optional(),status:z.enum(['Accepted','Preparing','Ready','Served']).optional()})});
export type DraftItem=z.infer<typeof draftItemSchema>;
export type WaiterCommand=z.infer<typeof waiterCommandSchema>;
export interface BillRequest {id:string;orderId:string;mode:'guest';status:'pending'|'acknowledged';actor:string;time:string}
export interface Preparation {ticketId:string;status:'Accepted'|'Preparing'|'Ready'|'Served';simulated:boolean;version?:number;updatedAt?:string;deviceId?:string;cancellationAcknowledged?:boolean}
export interface WaiterData {billRequests?:BillRequest[];preparation?:Preparation[]}
export type WaiterSnapshot=Pick<State,'revision'|'tenantId'|'outletId'|'menu'|'tables'|'orders'|'tickets'|'jobs'|'availability'|'settings'> & WaiterData & {effectiveIdentity?:StaffSession;policyVersion?:number;cursor:number;demoAuth:boolean;kdsConnected:boolean};
export interface DeviceCredentials {token:string;deviceId:string;tenantId:string;outletId:string;address:string;certificate?:string}
export interface WaiterLogin extends StaffSession {session:string;demo:boolean}
export interface WaiterResult {id:string;revision:number;orderId?:string;ticketIds:string[];acceptedAt:string}

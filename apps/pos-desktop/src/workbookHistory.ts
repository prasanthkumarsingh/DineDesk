import type {ImportTables} from '../../company-admin/src/historical-office';
import {rollup,type Row,type Sheet} from './reportData';

type Fields=Record<string,string>;
function check(value:unknown,reason:string):asserts value {
 if(!value)throw Error(reason);
}
function paise(text:string){
 const n=Math.round(Number(text)*100);
 check(/^\d+(\.\d{1,2})?$/.test(text)&&Number.isSafeInteger(n),'Check the amounts in the workbook.');
 return n;
}
function date(value:string){
 check(/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().startsWith(value),'Check the business dates in the workbook.');
 return value;
}
function time(value:string){
 check(/^\d{4}-\d{2}-\d{2}[ T]([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(value),'Check the local times in the workbook.');
 date(value.slice(0,10));
 return value.slice(11,16);
}
function groupBy(rows:Fields[],key:string){
 const groups=new Map<string,Fields[]>();
 for(const row of rows){
  const group=groups.get(row[key])??[];
  group.push(row);
  groups.set(row[key],group);
 }
 return groups;
}

// Keep user-selected files entirely outside State, SQLite, sync and the operational ledger.
export function workbookHistory(tables:ImportTables){
 function index(name:keyof ImportTables,key:string){
  const result=new Map<string,Fields>();
  for(const {fields} of tables[name]??[]){
   check(fields[key]&&!result.has(fields[key]),name+' contains a missing or duplicate '+key+'.');
   result.set(fields[key],fields);
  }
  check(result.size,'Missing records in '+name+'.');
  return result;
 }
 const menu=index('Menu','item_id'),orders=index('Orders','order_id'),bills=index('Bills','bill_id');
 const lines=[...index('Lines','line_id').values()],payments=[...index('Payments','payment_id').values()];
 const items=groupBy(lines,'order_id'),receipts=groupBy(payments,'bill_id'),issued=groupBy([...bills.values()],'order_id');
 const sales:Row[]=[],collections:Row[]=[],food:Row[]=[],service:Row[]=[];
 const details=new Map<string,{lines:Fields[];payments:Fields[];split:boolean}>();
 for(const line of lines){
  check(orders.has(line.order_id)&&menu.has(line.item_id),'A line references an unknown order or menu item.');
  check(Number.isSafeInteger(+line.qty)&&+line.qty>0&&+line.qty*paise(line.unit_price_inr)===paise(line.line_total_inr),'Check the quantity and price for '+line.line_id+'.');
 }
 for(const p of payments){
  const bill=bills.get(p.bill_id);
  check(bill&&p.paid_at_local.slice(0,10)>=bill.business_date,'Check payment references and dates.');
  collections.push({Date:date(p.paid_at_local.slice(0,10)),Time:time(p.paid_at_local),Invoice:p.bill_id,Method:p.method,Payments:1,Collected:paise(p.amount_inr)});
 }
 for(const b of bills.values()){
  const o=orders.get(b.order_id),paid=receipts.get(b.bill_id);
  check(o&&o.business_date===b.business_date&&b.status.toLowerCase()==='paid','Check bill status, order and business date for '+b.bill_id+'.');
  const Gross=paise(b.subtotal_inr),Discount=paise(b.discount_inr),Net=paise(b.net_sales_inr),Tax=paise(b.tax_inr),Billed=paise(b.bill_total_inr);
  check(paid&&Gross-Discount===Net&&Net+Tax===Billed&&paid.reduce((n,p)=>n+paise(p.amount_inr),0)===Billed,'Amounts do not reconcile for '+b.bill_id+'.');
  sales.push({Invoice:b.bill_id,Date:date(b.business_date),Time:time(b.issued_at_local),Payment:[...new Set(paid.map(p=>p.method))].join(' + '),Channel:o.channel,Table:o.table_code,Operator:o.operator_code,Bills:1,Gross,Discount,Net,Tax,Billed,Order:b.order_id});
  details.set(b.bill_id,{lines:items.get(o.order_id)??[],payments:paid,split:issued.get(o.order_id)!.length>1});
 }
 for(const o of orders.values()){
  const group=items.get(o.order_id),invoices=issued.get(o.order_id);
  check(group&&invoices&&o.status.toLowerCase()==='closed','Expected a closed order with items and bills for '+o.order_id+'.');
  const gross=group.reduce((n,l)=>n+paise(l.line_total_inr),0);
  check(gross===invoices.reduce((n,b)=>n+paise(b.subtotal_inr),0),'Order and invoice subtotals differ for '+o.order_id+'.');
  const Date=o.business_date,Time=time(o.opened_at_local);
  service.push({Order:o.order_id,Date,Time,Table:o.table_code,Channel:o.channel,Operator:o.operator_code,Orders:1,Items:group.reduce((n,l)=>n+Number(l.qty),0),Billed:invoices.reduce((n,b)=>n+paise(b.bill_total_inr),0)});
  for(const l of group)food.push({Date,Time,Category:menu.get(l.item_id)!.category,Item:l.item_name_at_sale,Code:l.item_id,Qty:Number(l.qty),Gross:paise(l.line_total_inr)});
 }
 const dates=[...sales,...collections].map(r=>String(r.Date)).sort();
 return {sales,collections,food,service,details,from:dates[0],to:dates[dates.length-1]};
}
export type WorkbookHistory=ReturnType<typeof workbookHistory>;
export const historicalReports=new Set(['sales','executive','category','item','order','employee','counter']);
export function historicalSheets(history:WorkbookHistory,id:string,from:string,to:string,start:string,end:string):Sheet[]{
 const inside=(r:Row)=>r.Date>=from&&r.Date<=to&&(start<=end?r.Time>=start&&r.Time<=end:r.Time>=start||r.Time<=end);
 const sales=history.sales.filter(inside),payments=history.collections.filter(inside);
 const tender={name:'Payments by collection date',rows:rollup(payments,['Method'],['Payments','Collected'])};
 const metrics=['Bills','Gross','Discount','Net','Tax','Billed'];
 switch(id){
  case 'sales':return [{name:'Invoices by issue date',rows:sales},tender];
  case 'executive':return [{name:'Daily performance',rows:rollup(sales,['Date'],metrics).sort((a,b)=>String(a.Date).localeCompare(String(b.Date)))},{name:'Service channels',rows:rollup(sales,['Channel'],metrics)},tender];
  case 'counter':return [tender,{name:'Payment details',rows:payments}];
  case 'order':return [{name:'Orders by opening date',rows:history.service.filter(inside)}];
  case 'employee':return [{name:'Sales by order operator',rows:rollup(sales,['Operator'],metrics)}];
  case 'category':case 'item':return [{name:'Gross sales by '+id+' at order time',rows:rollup(history.food.filter(inside),id==='item'?['Category','Item','Code']:['Category'],['Qty','Gross'])}];
  default:return [];
 }
}

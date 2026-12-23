import type {SupabaseClient} from '@supabase/supabase-js';
import {reportCSV} from '../../../packages/domain/src/reports';
export type SalesFilters={restaurant:string;branch:string;preset:string;from:string;to:string;group:'day'|'month'|'year';company?:boolean};
export type DetailKind='all'|'bills'|'collections'|'adjustments';
export type SalesTotals={gross:number|null;discounts:number|null;net:number|null;tax:number|null;charges:number|null;billed:number|null;bill_count:number|null;recorded_collections:number|null;refunds:number|null;unpaid:number|null};
export type SalesBranch=SalesTotals&{id:string;name:string;date_from:string|null;date_to:string|null;timezone:string|null;last_contact:string|null;last_received:string|null;pending:number|null;invalid:number|null;backfill_complete:boolean|null;has_data:boolean;coverage_reasons:string[]};
export type SalesDetail={branch_id:string;branch:string;kind:string;id:string;bill_id:string|null;order_id:string|null;business_date:string;method:string|null;amount:number|null;gross:number;discount:number;net:number;tax:number;charges:number;billed:number;bills:number;reason:string|null;quantity:number|null;status:string|null;unpaid:number;inferred_date:boolean};
export type SalesReport={restaurantId:string;restaurant:string;referenceTime:string;preset:string;group:string;sourceVersion:string;businessDays?:number;partial:boolean;summary:SalesTotals;branches:SalesBranch[];payments:{method:string;recorded:number;refunds:number;unconfirmed:number;simulated:number;settlement:string}[];series:({period:string}&SalesTotals)[];details:SalesDetail[];detailCount:number;page:number;pageSize:number;unusableDates:number;inferredFinancialDates:number};
export async function readSales(db:SupabaseClient,filters:SalesFilters,page=0,size=50,referenceTime?:string,detailKind:DetailKind='all'):Promise<SalesReport>{
 const {data,error}=await db.rpc(filters.company?'company_sales_report':'owner_sales_report',{target_restaurant:filters.restaurant,target_branch:filters.branch||null,date_preset:filters.preset,from_date:filters.preset==='Custom dates'?filters.from:null,to_date:filters.preset==='Custom dates'?filters.to:null,period_group:filters.group,detail_page:page,detail_limit:size,...(referenceTime?{reference_time:referenceTime}:{}),...(detailKind!=='all'?{detail_kind:detailKind}:{})});
 if(error)throw Error(error.message||'Unable to read sales report');if(!data||!Array.isArray(data.branches)||!data.summary)throw Error('Invalid sales report response');return data;
}
export const isCancellation=(item:SalesDetail)=>item.kind==='kot-cancellation'||(item.kind==='audit'&&item.status==='Bill cancelled');
export const netReceived=(summary:SalesTotals)=>summary.recorded_collections==null||summary.refunds==null
 ? null : summary.recorded_collections-summary.refunds;

export async function todayWithCancellations(db:SupabaseClient,restaurant:string){
 const filters:SalesFilters={restaurant,branch:'',preset:'Today',group:'day',from:'',to:''};
 const first=await readSales(db,filters,0,500,undefined,'adjustments');
 const cancellations=first.details.filter(isCancellation);
 let seen=first.details.length;
 for(let page=1;seen<first.detailCount;page++){
  const next=await readSales(db,filters,page,500,first.referenceTime,'adjustments');
  if(next.sourceVersion!==first.sourceVersion||next.detailCount!==first.detailCount||!next.details.length)
   throw Error('Sales changed during refresh');
  cancellations.push(...next.details.filter(isCancellation));
  seen+=next.details.length;
 }
 return {...first,cancellations};
}
const monetary=['gross','discounts','net','tax','charges','billed','recorded_collections','refunds','unpaid'] as const;
export function matchesSalesSnapshot(a:SalesReport,b:SalesReport){const scope=(r:SalesReport)=>r.branches.map(x=>({id:x.id,from:x.date_from,to:x.date_to,coverage:x.coverage_reasons}));return a.sourceVersion===b.sourceVersion&&a.partial===b.partial&&JSON.stringify(a.summary)===JSON.stringify(b.summary)&&JSON.stringify(scope(a))===JSON.stringify(scope(b));}
export function salesCSV(report:SalesReport,details:SalesDetail[]){
 const rows:Record<string,string|number>[]=[];
 const money=(n:number|null)=>n===null?'Unknown':n;
 for(const metric of monetary)rows.push({section:'Summary',metric,paise:money(report.summary[metric]),rupees:report.summary[metric]===null?'Unknown':report.summary[metric]!/100});
 rows.push({section:'Summary',metric:'bill_count',count:report.summary.bill_count??'Unknown'});
 if(report.businessDays!==undefined)rows.push({section:'Summary',metric:'business_days',count:report.businessDays});
 for(const branch of report.branches){const row:Record<string,string|number>={section:'Branch',branch_id:branch.id,branch:branch.name,date_from:branch.date_from??'Unknown',date_to:branch.date_to??'Unknown',timezone:branch.timezone??'Unknown',coverage:branch.coverage_reasons.join('; ')||'Received coverage current',last_received:branch.last_received||'Never',last_delivery_contact:branch.last_contact||'Never',bill_count:branch.bill_count??'Unknown'};for(const k of monetary)row[k+'_paise']=money(branch[k]);rows.push(row);}
 for(const p of report.payments)rows.push({section:'Payment method',method:p.method,recorded_paise:p.recorded,refunds_paise:p.refunds,unconfirmed_paise:p.unconfirmed,simulated_paise:p.simulated,settlement:p.settlement});
 for(const s of report.series)rows.push({section:'Period',period:s.period,gross_paise:s.gross??'Unknown',discounts_paise:s.discounts??'Unknown',net_paise:s.net??'Unknown',tax_paise:s.tax??'Unknown',billed_paise:s.billed??'Unknown',bill_count:s.bill_count??'Unknown',recorded_paise:s.recorded_collections??'Unknown',refunds_paise:s.refunds??'Unknown'});
 for(const d of details)rows.push({section:'Detail',branch_id:d.branch_id,branch:d.branch,kind:d.kind,reference:d.id,bill_id:d.bill_id||'',order_id:d.order_id||'',business_date:d.business_date,method:d.method||'',amount_paise:d.amount??'',gross_paise:d.gross,discounts_paise:d.discount,net_paise:d.net,tax_paise:d.tax,billed_paise:d.billed,bill_count:d.bills,unpaid_paise:d.unpaid,reason:d.reason||'',quantity:d.quantity??'',status:d.status||''});
 return reportCSV(rows,{restaurant:report.restaurant,restaurant_id:report.restaurantId,preset:report.preset,group:report.group,reference_time:report.referenceTime,coverage:report.partial?'Partial received data':'Received coverage current',source_version:report.sourceVersion,units:'Money in paise; summary also includes rupees. Recorded collections do not confirm provider settlement.'});
}
export async function exportSales(db:SupabaseClient,filters:SalesFilters,pageSize=500){
 const initial=await readSales(db,filters,0,pageSize),details=[...initial.details];
 for(let page=1;details.length<initial.detailCount;page++){const next=await readSales(db,filters,page,pageSize,initial.referenceTime);if(next.sourceVersion!==initial.sourceVersion||next.detailCount!==initial.detailCount)throw Error('Business records changed during export. Refresh the report and try again.');if(!next.details.length)throw Error('Incomplete export; refresh and retry');details.push(...next.details);}
 return {report:initial,csv:salesCSV(initial,details)};
}




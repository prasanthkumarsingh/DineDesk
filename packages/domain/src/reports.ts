import type {State,StaffSession} from '../../contracts/src/index';
import {expectedCash,paid} from './index';
import {paymentMethods} from '../../contracts/src/index';
import {shiftPaymentTotals} from './shift-collections';
export type ReportRow=Record<string,string|number>;
export interface ReportSource {state:State;name:string;lastSync?:string;pending?:number}
export interface ReportFilter {tenantId:string;outletIds:string[];from:string;to:string;group:'day'|'month'}
export function businessDate(time:string,settings:State['settings']) {
 const parts=new Intl.DateTimeFormat('en-CA',{timeZone:settings.timezone||'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(time));
 const get=(key:string)=>parts.find(p=>p.type===key)!.value;
 const date=`${get('year')}-${get('month')}-${get('day')}`;
 return Number(get('hour'))*60+Number(get('minute'))<(settings.businessDayCutoff??0)?shiftDate(date,-1):date;
}
export function shiftDate(date:string,days:number){const d=new Date(date+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+days);return d.toISOString().slice(0,10);}
export function period(preset:string,today:string,value?:string):[string,string]{
 const year=today.slice(0,4),month=today.slice(0,7);const endMonth=(m:string)=>shiftDate(`${Number(m.slice(0,4))+(m.endsWith('-12')?1:0)}-${String(Number(m.slice(5))%12+1).padStart(2,'0')}-01`,-1);
 switch(preset){case 'Yesterday':return [shiftDate(today,-1),shiftDate(today,-1)];case 'This week':return [shiftDate(today,-((new Date(today+'T12:00Z').getUTCDay()+6)%7)),today];case 'This month':return [month+'-01',endMonth(month)];case 'Last month':{const m=shiftDate(month+'-01',-1).slice(0,7);return [m+'-01',endMonth(m)];}case 'This year':return [year+'-01-01',year+'-12-31'];case 'Month':return [(value||month)+'-01',endMonth(value||month)];case 'Year':return [(value||year)+'-01-01',(value||year)+'-12-31'];default:return [today,today];}
}
export function previousPeriod(from:string,to:string):[string,string]{if(from.endsWith('-01-01')&&to.endsWith('-12-31'))return [`${+from.slice(0,4)-1}-01-01`,`${+from.slice(0,4)-1}-12-31`];if(from.endsWith('-01')&&shiftDate(to,1).endsWith('-01'))return period('Month',from,shiftDate(from,-1).slice(0,7));const days=Math.round((Date.parse(to)-Date.parse(from))/86400000)+1;return [shiftDate(from,-days),shiftDate(from,-1)];}
export function buildReports(sources:ReportSource[],filter:ReportFilter,permissions:string[],exporting=false){
 if(!permissions.includes('reports-view')||(exporting&&!permissions.includes('reports-export')))throw new Error('Report permission required');
 if(!/^\d{4}-\d{2}-\d{2}$/.test(filter.from)||!/^\d{4}-\d{2}-\d{2}$/.test(filter.to)||filter.from>filter.to||!Number.isFinite(Date.parse(filter.from))||!Number.isFinite(Date.parse(filter.to)))throw new Error('Invalid date range');
 if(Date.parse(filter.to)-Date.parse(filter.from)>3660*86400000)throw new Error('Select a date range of at most ten years');
 if(new Date(filter.from+'T00:00:00Z').toISOString().slice(0,10)!==filter.from||new Date(filter.to+'T00:00:00Z').toISOString().slice(0,10)!==filter.to)throw new Error('Invalid calendar date');
 const allowed=sources.filter(x=>x.state.tenantId===filter.tenantId);if(!filter.outletIds.length||filter.outletIds.some(id=>!allowed.some(x=>x.state.outletId===id)))throw new Error('Outlet permission required');
 const selected=[...new Map(allowed.filter(x=>filter.outletIds.includes(x.state.outletId)).map(x=>[x.state.outletId,x])).values()];
 const within=(d:string)=>d>=filter.from&&d<=filter.to;
 const summary={gross:0,discounts:0,net:0,tax:0,charges:0,credits:0,total:0,refunds:0,outstanding:0,bills:0};
 const namedCharges=new Map<string,number>();
 const invoices:ReportRow[]=[],items=new Map<string,ReportRow>(),channels=new Map<string,ReportRow>(),collections=new Map<string,ReportRow>(),shifts:ReportRow[]=[],adjustments:ReportRow[]=[],series=new Map<string,number>();
 for(let d=filter.from;d<=filter.to;d=shiftDate(d,1)){const key=filter.group==='month'?d.slice(0,7):d;series.set(key,0);if(series.size>3700)throw new Error('Select a shorter date range');}
 const addSeries=(d:string,amount:number)=>{const key=filter.group==='month'?d.slice(0,7):d;series.set(key,(series.get(key)||0)+amount);};
 for(const source of selected){const s=source.state,date=(t:string)=>businessDate(t,s.settings),outlet=source.name;
 for(const i of [...new Map(s.invoices.map(i=>[i.id,i])).values()]){
 const order=s.orders.find(o=>o.id===i.orderId),bd=i.businessDate||date(i.time),valid=i.status!=='void';const credits=i.credits||[];const allCredits=credits.reduce((n,c)=>n+c.net+c.tax+c.charges,0),due=Math.max(0,i.total-allCredits-paid(i));
 const channel=i.channel||order?.mode||'Unknown';let ch=channels.get(channel);if(!ch){ch={channel,bills:0,net:0,discounts:0,average:0};channels.set(channel,ch);}
 const itemRow=(lineId:string,name:string)=>{const original=order?.lines.find(l=>l.id===lineId),snapshot=i.lines.find(l=>l.lineId===lineId),menu=s.menu.find(m=>m.id===(snapshot?.menuId||original?.menuId)),key=`${s.outletId}:${snapshot?.menuId||original?.menuId||name}`;let row=items.get(key);if(!row){row={outlet,item:name,category:snapshot?.category||menu?.category||'Unavailable',sold:0,returned:0,net:0};items.set(key,row);}return row;};
 if(valid&&within(bd)){
 const gross=i.gross??Math.round(i.lines.reduce((n,l)=>n+(l.gross??l.rate*l.qty),0)),discount=i.discount??gross-i.subtotal,charges=(i.charges||[]).reduce((n,c)=>n+c.amount,0);
 for(const charge of i.charges||[])namedCharges.set(charge.name,(namedCharges.get(charge.name)||0)+charge.amount);
 summary.gross+=gross;summary.discounts+=discount;summary.net+=i.subtotal;summary.tax+=i.tax;summary.charges+=charges;summary.total+=i.total;summary.bills++;summary.outstanding+=due;addSeries(bd,i.subtotal);
 ch.bills=Number(ch.bills)+1;ch.net=Number(ch.net)+i.subtotal;ch.discounts=Number(ch.discounts)+discount;
 for(const l of i.lines){const row=itemRow(l.lineId,l.name);row.sold=Number(row.sold)+l.qty;row.net=Number(row.net)+l.net;}
 if(discount)adjustments.push({outlet,date:bd,type:'Discount',reference:i.id,amount:discount,reason:'Invoice discount',staff:i.issuedBy||'Unavailable',manager:i.approvedBy||'Unavailable'});
 }
 if(within(bd))invoices.push({outlet,invoice:i.id,date:bd,reference:i.reference||order?.table||i.orderId,channel,billed:i.total,paid:paid(i),outstanding:valid?due:0,status:valid?(due?'Outstanding':'Paid'):'Void'});
 if(valid)for(const c of credits){const cd=c.businessDate||date(c.time);if(!within(cd))continue;if(c.settlementDiscount){summary.discounts+=c.net;ch.discounts=Number(ch.discounts)+c.net;}else summary.credits+=c.net+c.tax+c.charges;summary.net-=c.net;summary.tax-=c.tax;summary.charges-=c.charges;summary.total-=c.net+c.tax+c.charges;addSeries(cd,-c.net);ch.net=Number(ch.net)-c.net;for(const l of c.lines){const row=itemRow(l.lineId,i.lines.find(x=>x.lineId===l.lineId)?.name||l.lineId);row.returned=Number(row.returned)+l.qty;row.net=Number(row.net)-l.net;}adjustments.push({outlet,date:cd,type:c.settlementDiscount?'Discount':'Credit note',reference:c.id,amount:c.net+c.tax+c.charges,reason:c.reason,staff:c.staff,manager:c.manager||'Unavailable'});}
 for(const method of paymentMethods){let row=collections.get(method);if(!row){row={method,manual:0,mock:0,verified:0,refunds:0,net:0};collections.set(method,row);}for(const p of i.payments.filter(p=>p.method===method&&p.status==='succeeded'&&within(p.businessDate||date(p.time)))){const key=p.verification==='mock'?'mock':'manual';row[key]=Number(row[key])+p.amount+(p.tip??0);row.net=Number(row.net)+p.amount+(p.tip??0);}for(const r of i.refunds.filter(r=>within(r.businessDate||date(r.time))&&i.payments.find(p=>p.id===r.paymentId)?.method===method)){row.refunds=Number(row.refunds)+r.amount;row.net=Number(row.net)-r.amount;summary.refunds+=r.amount;}}
 }
 for(const m of s.menu){const key=`${s.outletId}:${m.id}`;if(!items.has(key))items.set(key,{outlet,item:m.name,category:m.category,sold:0,returned:0,net:0});}
 for(const sh of s.shifts.filter(sh=>within(sh.businessDate||date(sh.opened)))){const {collected:cash,refunds}=(sh.collections??shiftPaymentTotals(s,sh).methods).Cash;const movement=(kind:string)=>sh.movements.filter(m=>m.kind===kind).reduce((n,m)=>n+m.amount,0);shifts.push({outlet,cashier:sh.cashier||'Unavailable',shift:sh.id,date:sh.businessDate||date(sh.opened),opening:sh.opening,collections:cash,refunds,paidIn:movement('paid-in'),paidOut:movement('paid-out'),drops:movement('drop'),expected:sh.expected??expectedCash(s,sh),counted:sh.counted??'Not counted',variance:sh.variance??'Not counted'});}
 for(const a of s.audit.filter(a=>within(date(a.time))))adjustments.push({outlet,date:date(a.time),type:a.action,reference:a.invoiceId||'',item:a.item||'',quantity:a.quantity??'',reason:a.reason,staff:a.staff||'Unavailable',manager:a.manager||'Unavailable'});
 for(const i of s.invoices.filter(i=>i.status==='void'&&within(i.businessDate||date(i.time))))adjustments.push({outlet,date:i.businessDate||date(i.time),type:'Voided invoice',reference:i.id,reason:'See audit',staff:'Unavailable',manager:'Unavailable'});
 }
 for(const channel of ['Dine-in','Takeaway','Home Delivery','Swiggy','Zomato'])if(!channels.has(channel))channels.set(channel,{channel,bills:0,net:0,discounts:0,average:0});
 for(const row of channels.values())row.average=Number(row.bills)?Math.round(Number(row.net)/Number(row.bills)):0;
 const itemRows=[...items.values()].sort((a,b)=>Number(b.sold)-Number(a.sold));
 return {summary,tables:{'Sales Summary':[...Object.entries(summary).map(([metric,value])=>({metric,value})),...[...namedCharges].map(([name,value])=>({metric:'Charge: '+name,value}))] as ReportRow[],'Sales by Period':[...series].map(([date,net])=>({date,net})) as ReportRow[],'Payment Collections':[...collections.values()],'Channel Sales':[...channels.values()],'Item Sales':itemRows,'Cash Shift Report':shifts,'Discounts and Cancellations':adjustments,'Detailed Invoice Report':invoices},series:[...series].map(([date,net])=>({date,net})),sources:selected.map(x=>({outlet:x.name,lastSync:x.lastSync||'Never',pending:x.pending??x.state.outbox.length})),generated:new Date().toISOString()};
}
export function reportCSV(rows:ReportRow[],metadata:ReportRow){const quote=(x:unknown)=>'"'+(typeof x==='number'&&Number.isFinite(x)?String(x):String(x??'').replace(/^\s*[=+@-]/,"'$&")).replaceAll('"','""')+'"';const keys=[...new Set(rows.flatMap(Object.keys))];return '\uFEFF'+[...Object.entries(metadata).map(([k,v])=>[k,v]),[],keys,...rows.map(r=>keys.map(k=>r[k]??''))].map(row=>row.map(quote).join(',')).join('\r\n');}



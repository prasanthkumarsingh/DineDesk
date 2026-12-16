import type {State} from '../../../packages/contracts/src/index';
import {businessDate} from '../../../packages/domain/src/reports';
import {paid,settlementDiscount} from '../../../packages/domain/src/index';

export type Row=Record<string,string|number>;
export type Sheet={name:string;rows:Row[];group?:string};
export const counts=new Set(['Qty','Returned','Orders','Guests','Bills','Payments','Items','Covers','Visits']);
export const additive=(key:string)=>!['Rate','Average','Per guest'].includes(key);
export function rollup(rows:Row[],dimensions:string[],metrics:string[]){
 const groups=new Map<string,Row>();
 for(const r of rows){
  const key=JSON.stringify(dimensions.map(d=>r[d]));
  const row=groups.get(key)??Object.fromEntries(dimensions.map(d=>[d,r[d]]));
  for(const m of metrics)row[m]=Number(row[m]||0)+Number(r[m]||0);
  groups.set(key,row);
 }
 return [...groups.values()];
}

export function reportSheets(s:State,id:string,from:string,to:string,start:string,end:string):Sheet[]{
 const clock=new Intl.DateTimeFormat('en-GB',{timeZone:s.settings.timezone||'Asia/Kolkata',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
 const time=(v:string)=>clock.format(new Date(v));
 const day=(v:string)=>businessDate(v,s.settings);
 const inside=(v:string,d=day(v))=>d>=from&&d<=to&&(start<=end?time(v)>=start&&time(v)<=end:time(v)>=start||time(v)<=end);
 const orders=new Map(s.orders.map(o=>[o.id,o]));
 const tables=new Map(s.tables.map(t=>[t.id,t]));
 const menu=new Map(s.menu.map(m=>[m.id,m]));
 const bills:Row[]=[],items:Row[]=[],payments:Row[]=[],orderRows:Row[]=[],fees:Row[]=[],refunds:Row[]=[];
 const billed=new Map<string,typeof s.invoices>();
 for(const i of s.invoices){
  if(i.status==='void')continue;
  const o=orders.get(i.orderId),table=tables.get(o?.table||'');
  const channel=i.channel||o?.mode||'Unknown',Table=table?.name||o?.table||'—',Captain=o?.waiter||'Unassigned';
  const group=billed.get(i.orderId)||[];group.push(i);billed.set(i.orderId,group);
  const successful=i.payments.filter(p=>p.status==='succeeded');
  for(const p of successful){
   if(!inside(p.time,p.businessDate))continue;
   payments.push({Date:p.businessDate||day(p.time),Time:time(p.time),Invoice:i.id,Table,Captain,'Issued by':i.issuedBy||'Unknown',Method:p.method,Workflow:p.verification,Payments:1,Applied:p.amount,Tip:p.tip||0,Collected:p.amount+(p.tip||0),Change:p.change,Reference:p.reference||'—'});
  }
  for(const r of i.refunds)if(inside(r.time,r.businessDate)){
   refunds.push({Invoice:i.id,Date:r.businessDate||day(r.time),Time:time(r.time),Method:i.payments.find(p=>p.id===r.paymentId)?.method||'Unknown',Refunds:r.amount,Reason:r.reason});
  }
  if(!inside(i.time,i.businessDate))continue;
  for(const charge of i.charges||[])fees.push({Invoice:i.id,Charge:charge.name,Amount:charge.amount});
  const credits=(i.credits||[]).reduce((n,c)=>n+c.net+c.tax+c.charges,0);
  const discount=settlementDiscount(i);
  const charges=(i.charges||[]).reduce((n,c)=>n+c.amount,0);
  const total=i.total-credits;
  bills.push({Invoice:i.id,Date:i.businessDate||day(i.time),Time:time(i.time),Payment:[...new Set(successful.map(p=>p.method))].join(' + ')||'Unpaid',
   Channel:channel,Table,Area:table?.section||'—',Captain,'Issued by':i.issuedBy||'Unknown',Bills:1,
   Gross:i.gross??i.subtotal+(i.discount||0),Discount:(i.discount||0)+discount,Charges:charges,Tax:i.tax,'Other credits':credits-discount,
   Billed:total,Applied:paid(i),Tip:successful.reduce((n,p)=>n+(p.tip||0),0),Refunds:i.refunds.reduce((n,r)=>n+r.amount,0),Due:Math.max(0,total-paid(i)),Order:i.orderId});
  for(const l of i.lines){
   const line=o?.lines.find(x=>x.id===l.lineId),code=l.menuId||line?.menuId||'—';
   const returns=(i.credits||[]).flatMap(c=>c.lines).filter(x=>x.lineId===l.lineId);
   items.push({Category:l.category||menu.get(code)?.category||'Uncategorized',Item:l.name,Code:code,Variation:l.modifier||'Regular',
    Station:line?.station||menu.get(code)?.station||'Unknown','Taken by':line?.createdByName||line?.createdBy||'Unassigned',
    Qty:l.qty,Returned:returns.reduce((n,r)=>n+r.qty,0),Discount:l.discount||0,Net:l.net-returns.reduce((n,r)=>n+r.net,0),Tax:l.tax,'Line total':l.total});
  }
 }
 for(const o of s.orders){
  if(!inside(o.created))continue;
  const invoices=billed.get(o.id)||[],table=tables.get(o.table);
  const total=invoices.reduce((n,i)=>n+i.total-(i.credits||[]).reduce((a,c)=>a+c.net+c.tax+c.charges,0),0);
  const applied=invoices.reduce((n,i)=>n+paid(i),0);
  orderRows.push({Status:o.status==='completed'?'Completed':invoices.length?'Awaiting payment':'Open',Date:day(o.created),Time:time(o.created),
   Table:table?.name||o.table,Channel:o.mode,Area:table?.section||'Unassigned',Captain:o.waiter||'Unassigned',Orders:1,Guests:o.guests,
   Items:o.lines.reduce((n,l)=>n+l.qty,0),Billed:total,Applied:applied,Due:Math.max(0,total-applied),Order:o.id});
 }
 const sheet=(name:string,rows:Row[],group?:string)=>({name,rows,group});
 const sales=['Bills','Gross','Discount','Charges','Tax','Other credits','Billed','Applied','Tip','Refunds','Due'];
 const food=['Qty','Returned','Discount','Net','Tax','Line total'];
 const service=['Orders','Guests','Items','Billed','Applied','Due'];
 const by=(rows:Row[],dims:string[],metrics:string[])=>rollup(rows,dims,metrics).sort((a,b)=>dims.map(d=>a[d]).join(' ').localeCompare(dims.map(d=>b[d]).join(' '),'en',{numeric:true}));
 const tender=sheet('Successful payments by collection date',by(payments,['Method','Workflow'],['Payments','Applied','Tip','Collected','Change']));
 switch(id){
 case 'category':return [sheet('Sales by category',by(items,['Category'],food))];
 case 'item':return [sheet('Items by category',by(items,['Category','Item','Code'],food),'Category')];
 case 'variation':return [sheet('Variants and modifiers',by(items,['Item','Variation','Code'],food),'Item')];
 case 'group':return [sheet('Items by preparation station',by(items,['Station','Category','Item'],food),'Station')];
 case 'sales':return [sheet('Invoices by issue date',bills.reverse()),tender,...(fees.length?[sheet('Charges by invoice',fees)]:[]),...(refunds.length?[sheet('Refunds by refund date',refunds)]:[])];
 case 'order':return [sheet('Order status',by(orderRows,['Status'],service)),tender,sheet('Orders by opening date',orderRows.reverse())];
 case 'executive':return [sheet('Daily performance',by(bills,['Date'],sales)),sheet('Service channels',by(bills,['Channel'],sales)),tender];
 case 'employee':return [sheet('Sales by invoice issuer',by(bills,['Issued by'],sales)),sheet('Collections on their bills',by(payments,['Issued by','Method'],['Payments','Applied','Tip','Collected']))];
 case 'captain':return [sheet('Sales by waiter',by(bills,['Captain'],sales)),sheet('Service by waiter',by(orderRows,['Captain'],service))];
 case 'assignee':return [sheet('Items by order taker',by(items,['Taken by','Item'],food),'Taken by')];
 case 'area':return [sheet('Service by floor area',by(orderRows,['Area','Channel'],service))];
 case 'cover':return [sheet('Dine-in covers',by(orderRows.filter(r=>r.Channel==='Dine-in'),['Date','Area'],service).map(r=>({...r,'Per guest':Math.round(Number(r.Billed)/Math.max(1,Number(r.Guests)))})))];
 case 'tip':return [sheet('Tips by waiter and table',by(payments.filter(p=>p.Tip),['Captain','Table','Method'],['Payments','Tip'])),sheet('Tipped payments',payments.filter(p=>p.Tip))];
 case 'counter':return [tender,sheet('Payment details',payments.reverse()),sheet('Refunds by refund date',refunds)];
 case 'changes':return [sheet('Price changes and cancellations',s.audit.filter(a=>inside(a.time)&&/price override|complimentary|cancell|discount/i.test(a.action)).map(a=>({Date:day(a.time),Time:time(a.time),Action:a.action,Item:a.item||'—',Staff:a.staff||'—',Reason:a.reason,Invoice:a.invoiceId||'—'})))];
 default:return [];
 }
}

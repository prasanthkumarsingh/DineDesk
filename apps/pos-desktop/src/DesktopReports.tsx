import {Fragment,useEffect,useMemo,useRef,useState} from 'react';
import {readOfficeFile} from '../../company-admin/src/historical-office';
import {historicalReports,historicalSheets,workbookHistory,type WorkbookHistory} from './workbookHistory';
import {ArrowLeft,ArrowRight,ChartPie,Boxes,ReceiptText,ClipboardList,ChartNoAxesCombined,Users,Layers,SlidersHorizontal,Armchair,Coins,Monitor,MapPin,UserRound,FilePenLine,Contact,Search,Printer,FileSpreadsheet,Columns3,Clock,ChartColumn,RefreshCw} from 'lucide-react';
import type {State,StaffSession} from '../../../packages/contracts/src/index';
import {businessDate,period} from '../../../packages/domain/src/reports';
import {money} from '../../../packages/domain/src/index';
import {Reports} from './Reports';
import {localReport} from './storage';
import {reportSheets,counts,additive,type Row} from './reportData';
import {workbook} from './reportWorkbook';

const cards=[
 ['category','Category summary','Compare quantities, discounts and sales by menu category.',ChartPie],
 ['item','Item summary','Review item codes, quantities and category subtotals.',Boxes],
 ['sales','Sales summary','Check each invoice, payment method, charges, discounts and tips.',ReceiptText],
 ['order','Order report','Review order status, collections and individual orders.',ClipboardList],
 ['executive','Executive sales report','Compare daily sales, service channels and payment methods.',ChartNoAxesCombined],
 ['employee','Employee summary','See sales and collections by the person who issued the bill.',Users],
 ['group','Group summary','Break down item sales by preparation station.',Layers],
 ['variation','Variation summary','Compare item variants and preparation modifiers.',SlidersHorizontal],
 ['cover','Cover size summary','Track dine-in guests, orders and spend per guest.',Armchair],
 ['tip','Tip summary','Review tips by waiter, table and payment method.',Coins],
 ['counter','Counter summary','Reconcile cash and digital collections at this counter.',Monitor],
 ['area','Area summary','Compare orders and billed amounts by floor area.',MapPin],
 ['captain','Captain summary','Compare sales, orders and guests served by each waiter.',UserRound],
 ['changes','Price changes & cancellations','Check recorded overrides, discounts and cancellation reasons.',FilePenLine],
 ['assignee','Order taker summary','See items by the staff member who entered each line.',Contact],
 ['classic','More reports','Compare periods, review cash shifts and open invoice history.',ChartColumn]
] as const;

function total(rows:Row[],keys:string[]){
 const sums:Row={};
 for(const k of keys)if(typeof rows[0]?.[k]==='number'&&additive(k))sums[k]=rows.reduce((n,r)=>n+Number(r[k]||0),0);
 return sums;
}
const display=(k:string,v:Row[string])=>typeof v==='number'&&!counts.has(k)?money(v):v;
const numeric=(k:string,v:Row[string])=>typeof v==='number'&&!counts.has(k)?v/100:v;
const dateLabel=(date:string)=>date.split('-').reverse().join('/');
export function DesktopReports({state,identity}:{state:State;identity?:StaffSession}){
 return <ReportSession key={JSON.stringify([state.tenantId,state.outletId,identity?.actor,identity?.policyVersion])} state={state} identity={identity}/>;
}
function ReportSession({state,identity}:{state:State;identity?:StaffSession}){
 const input=useRef<HTMLInputElement>(null);
 const [file,setFile]=useState<{name:string;history:WorkbookHistory}>();
 const [reading,setReading]=useState(false),[fileError,setFileError]=useState('');
 const today=businessDate(new Date().toISOString(),state.settings);
 const [id,open]=useState(''),[query,search]=useState(''),[dates,range]=useState<[string,string]>([today,today]);
 const [start,setStart]=useState('00:00'),[end,setEnd]=useState('23:59'),[panel,show]=useState('');
 const [hidden,hide]=useState<string[]>([]),[folded,fold]=useState<string[]>([]);
 const [invoiceId,inspect]=useState('');
 const invoice=file?undefined:state.invoices.find(i=>i.id===invoiceId);
 const detail=file?.history.details.get(invoiceId);
 const [error,fail]=useState(''),[approved,approve]=useState(''),[refresh,reload]=useState(0);
 const [from,to]=dates;
 const card=cards.find(c=>c[0]===id);
 const choose=(key:string)=>{open(key);search('');show('');hide([]);fold([]);fail('');inspect('');window.scrollTo(0,0);};
 const canView=identity?.permissions.includes('reports-view');
 const token=JSON.stringify([identity?.actor,identity?.policyVersion,from,to,refresh,state.revision]);
 useEffect(()=>{
  let live=true;
  if(!canView||!id||id==='classic')return;
  fail('');
  localReport({from,to,group:'day'}).then(()=>{if(live)approve(token);}).catch(e=>{if(live){approve('');fail(String(e.message||e));}});
  return ()=>{live=false;};
 },[token,canView,id]);
 const data=useMemo(()=>{
  if(approved!==token||!canView||!id||id==='classic'||reading||fileError)return [];
  return file?historicalSheets(file.history,id,from,to,start,end):reportSheets(state,id,from,to,start,end);
 },[approved,token,canView,id,start,end,state,file,reading,fileError]);
 const needle=query.trim().toLowerCase();
 const visible=data.map(section=>{
  const keys=Object.keys(section.rows[0]||{});
  const cols=keys.filter(k=>!hidden.includes(k));
  const rows=section.rows.filter(r=>!needle||keys.some(k=>String(display(k,r[k])).toLowerCase().includes(needle)));
  const groups=new Map<string,Row[]>();
  for(const row of rows){
   const label=section.group?String(row[section.group]):'';
   if(!groups.has(label))groups.set(label,[]);
   groups.get(label)!.push(row);
  }
  return {...section,keys,cols,rows,groups};
 });
 if(!canView)return <Reports state={state} identity={identity}/>;
 const title=card?.[1]||'Reports';
 const heading=file?'Historical workbook · '+file.name:state.settings.restaurant;
 const caption=dateLabel(from)+' – '+dateLabel(to)+'  ·  '+start+' – '+end+'  ·  '+(file?'Workbook local time':state.settings.timezone||'Asia/Kolkata');
 const columns=[...new Set(visible.flatMap(s=>s.keys))];
 const back=<button onClick={()=>choose('')}><ArrowLeft/>All reports</button>;
 async function preview(selected:File){
  setFileError('');setReading(true);
  try{
   if(!selected.name.toLowerCase().endsWith('.xlsx'))throw Error('Choose a DineDesk .xlsx sales workbook.');
   const {tables,errors}=await readOfficeFile(selected);
   if(errors.length)throw Error(errors[0].section+' · '+errors[0].message);
   const history=workbookHistory(tables);
   setFile({name:selected.name,history});
   if(!from||!to||from>to||from>history.to||to<history.from)range([history.from,history.to]);
   setStart('00:00');setEnd('23:59');
   choose(historicalReports.has(id)?id:'sales');
  }catch(e){setFileError(e instanceof Error?e.message:'Could not open this workbook.');}
  finally{setReading(false);}
 }
 const source=<div className="dr-box report-controls">
  <div className="dr-tools">
   <input hidden type="file" accept=".xlsx" ref={input} onChange={e=>{
    const selected=e.currentTarget.files?.[0];e.currentTarget.value='';
    if(selected)void preview(selected);
   }}/>
   <button disabled={reading} onClick={()=>input.current?.click()}><FileSpreadsheet/>{reading?'Reading workbook…':'Open sales workbook'}</button>
   {file?<><span>Read-only · {dateLabel(file.history.from)} – {dateLabel(file.history.to)} · Counter sales excluded</span>
    <button disabled={reading} onClick={()=>{setFile(undefined);setFileError('');choose(id);}}>Show counter sales</button></>:
    <span>Counter records only. Open the original sales workbook to view imported history.</span>}
   {fileError&&<span role="alert">{fileError} <button onClick={()=>setFileError('')}>Dismiss</button></span>}
  </div>
 </div>;
 const available=file?cards.filter(([key])=>historicalReports.has(key)):cards;
 const workbookDescriptions:Record<string,string>={
  category:'Gross item sales and quantities by category.',
  item:'Gross item sales and quantities by item code.',
  sales:'Inspect historical bills, order items and payments.',
  order:'Review closed orders by opening time.',
  executive:'Daily sales, service channels and payments.',
  employee:'Compare sales by order operator code.',
  counter:'Review payments by collection date and method.'
 };
 if(id==='classic')return <><div className="desk-reports report-controls">{back}</div><Reports state={state} identity={identity}/></>;
 if(!card)return <section className="desk-reports">
  <header><div><h1>Reports</h1><p>{heading}{!file&&' · This counter'}</p></div>
  <label className="dr-find"><Search/><input type="search" aria-label="Find a report" placeholder="Find a report" value={query} onChange={e=>search(e.target.value)}/></label></header>
  {source}
  <div className="dr-grid">{available.filter(c=>(c[1]+' '+c[2]).toLowerCase().includes(needle)).map(([key,label,desc,Icon])=>
   <button key={key} onClick={()=>choose(key)}><span><Icon/></span><div><strong>{label}</strong><p>{file?workbookDescriptions[key]:desc}</p></div><ArrowRight/></button>)}</div>
  {needle&&!available.some(c=>(c[1]+' '+c[2]).toLowerCase().includes(needle))&&<p>No matching report. Try “sales” or “item”.</p>}
 </section>;
 async function output(print:boolean){
  try{
   await localReport({from,to,group:'day',exporting:true});
   if(print){window.print();return;}
   const file=workbook(visible.filter(v=>v.rows.length).map(v=>{
    const cells=(r:Row)=>v.cols.map(k=>numeric(k,r[k]??''));
    const summary=cells(total(v.rows,v.cols));summary[0]='Total';
    const rows:(string|number)[][]=[[heading],[title,caption],v.cols.map(k=>typeof v.rows[0][k]==='number'&&!counts.has(k)?k+' (INR)':k),summary];
    for(const [label,group] of v.groups){
     for(const r of group)rows.push(cells(r));
     if(label){const sub=cells(total(group,v.cols));sub[0]=label+' subtotal';rows.push(sub);}
    }
    return {name:v.name,rows};
   }));
   const a=document.createElement('a');
   a.href=URL.createObjectURL(new Blob([file],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));
   a.download=title+' '+from+' to '+to+'.xlsx';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),10000);
  }catch(e){fail(String(e));}
 }
 const empty=!visible.some(v=>v.rows.length);
 return <section className="desk-reports">
  <header><div><h1>{title}</h1><p>{heading} · {caption}</p></div><div className="dr-tools report-controls">{back}</div></header>
  {source}
  <div className="dr-box report-controls">
   <div className="dr-tools">
    <label className="dr-find"><Search/><input type="search" aria-label="Search report" value={query} placeholder="Search report" onChange={e=>search(e.target.value)}/></label>
    <button aria-expanded={panel==='columns'} onClick={()=>show(panel==='columns'?'':'columns')}><Columns3/>Columns</button>
    {['Yesterday','Today','This month'].map(p=><button key={p} aria-pressed={dates.join()===period(p,today).join()} onClick={()=>range(period(p,today))}>{p}</button>)}
    <button aria-expanded={panel==='time'} onClick={()=>show(panel==='time'?'':'time')}><Clock/>Date & time</button>
    <button aria-label="Refresh" onClick={()=>reload(refresh+1)}><RefreshCw/></button>
    <button disabled={empty} onClick={()=>void output(true)}><Printer/>Print</button>
    <button className="dr-export" disabled={empty} onClick={()=>void output(false)}><FileSpreadsheet/>Export Excel</button>
   </div>
   {panel==='columns'&&<div className="dr-tools dr-options">{columns.map(k=><label key={k}><input type="checkbox" checked={!hidden.includes(k)} disabled={visible.some(v=>v.keys[0]===k)} onChange={e=>hide(e.target.checked?hidden.filter(c=>c!==k):[...hidden,k])}/>{k}</label>)}<button onClick={()=>hide([])}>Show all</button></div>}
   {panel==='time'&&<div className="dr-tools dr-options">
    <label>From<input type="date" value={from} onChange={e=>range([e.target.value,to])}/></label>
    <label>To<input type="date" value={to} onChange={e=>range([from,e.target.value])}/></label>
    <label>Start<input type="time" value={start} onChange={e=>setStart(e.target.value||'00:00')}/></label>
    <label>End<input type="time" value={end} onChange={e=>setEnd(e.target.value||'23:59')}/></label>
    <button onClick={()=>{setStart('00:00');setEnd('23:59');}}>All hours</button>
   </div>}
  </div>
  {error&&<p role="alert">{error}</p>}
  {!error&&approved!==token&&<p>Loading report…</p>}
  {visible.map(({name,cols,rows,groups})=>{
   const sumRow=(label:string,group:Row[])=>{
    const values=total(group,cols);
    return <tr className="dr-total">{cols.map((k,i)=><td key={k}>{!i?label:display(k,values[k]??'')}</td>)}</tr>;
   };
   return <article key={name} className="dr-box"><h2>{name}<small>{rows.length} {rows.length===1?'row':'rows'}</small></h2>
   {!rows.length?<p>No matching records. Try another date range or clear the search.</p>:
    <div className="dr-scroll" tabIndex={0}><table><thead><tr>{cols.map(k=><th key={k} className={typeof rows[0][k]==='number'?'num':''}>{k}</th>)}</tr>
    {sumRow('Total',rows)}</thead>
    {[...groups].map(([label,group])=><tbody key={label}>
     {label&&<tr className="dr-group"><td colSpan={cols.length}><button aria-expanded={!folded.includes(label)} onClick={()=>fold(folded.includes(label)?folded.filter(v=>v!==label):[...folded,label])}>{folded.includes(label)?'▸':'▾'} {label} ({group.length})</button></td></tr>}
     {group.map((row,i)=><Fragment key={i}>
      <tr className={folded.includes(label)?'dr-fold':''}>{cols.map(k=><td key={k} className={typeof row[k]==='number'?'num':''}>
       {k==='Invoice'&&id==='sales'&&name==='Invoices by issue date'?
        <button className="dr-invoice" aria-expanded={invoiceId===row.Invoice} onClick={()=>inspect(invoiceId===row.Invoice?'':String(row.Invoice))}>{row.Invoice}</button>:display(k,row[k])}
      </td>)}</tr>
      {name==='Invoices by issue date'&&detail&&row.Invoice===invoiceId&&<tr className="report-controls"><td colSpan={cols.length}>
       <strong>{invoiceId} · {detail.split?'All items on the shared order':'Items sold'}</strong>
       {detail.lines.map(l=><p key={l.line_id}>{l.qty} × {l.item_name_at_sale} · {money(Math.round(Number(l.line_total_inr)*100))}</p>)}
       {detail.payments.map(p=><p key={p.payment_id}>{p.method} · {money(Math.round(Number(p.amount_inr)*100))}</p>)}
      </td></tr>}
      {name==='Invoices by issue date'&&invoice&&row.Invoice===invoice.id&&<tr className="report-controls"><td colSpan={cols.length}>
       <strong>{invoice.id} · {invoice.guest}</strong>
       {invoice.lines.map((l,n)=><p key={n}>{l.qty} × {l.name} · {l.modifier} · {money(l.total)}</p>)}
       {invoice.payments.map(p=><p key={p.id}>{p.method} · {p.status} · {money(p.amount)} · Tip {money(p.tip||0)} · {p.reference}</p>)}
       {invoice.credits?.map(c=><p key={c.id}>{c.reason} · {money(c.net+c.tax+c.charges)}</p>)}
      </td></tr>}
     </Fragment>)}
     {label&&sumRow('Subtotal',group)}
    </tbody>)}</table></div>}
   </article>;
  })}
 </section>;
}

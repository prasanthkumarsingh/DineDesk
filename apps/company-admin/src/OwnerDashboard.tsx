import {netReceived,isCancellation} from './sales-api';
import {useState,useMemo} from 'react';
import {useQuery} from '@tanstack/react-query';
import {Link} from 'react-router-dom';
import type {SupabaseClient} from '@supabase/supabase-js';
import {CalendarDays,RefreshCw,ArrowRight} from 'lucide-react';
import {readSales, type SalesReport,type SalesFilters} from './sales-api';
import './owner-dashboard.css';

const format = new Intl.NumberFormat('en-IN', {style:'currency', currency:'INR', minimumFractionDigits:2});
const money = (value:number|null) => value == null ? '—' : format.format(value/100);
const dayLabel = (date:string) => new Date(date).toLocaleDateString('en-IN',{day:'numeric',month:'short',timeZone:'UTC'});
function SalesChart({series}: Pick<SalesReport,'series'>) {
    const [date,select]=useState('');
    const active=series.find(row=>row.period===date)??series.at(-1);
    if(!active)return null;
    const values=series.map(row=>row.billed??0);
    const low=Math.min(0,...values),high=Math.max(0,...values);
    const y=(value:number)=>108-100*(value-low)/(high-low||1);
    const x=(index:number)=>600*(index+.5)/series.length;
    return <div className="od-trend">
        <div className="od-row"><b>7-day sales</b><span>{dayLabel(active.period)} · {money(active.billed)}</span></div>
        <svg viewBox="0 0 600 120" preserveAspectRatio="none" aria-hidden="true">
            <defs><linearGradient id="sales-fill" x2="0" y2="1">
                <stop stopColor="#61efff" stopOpacity=".55"/><stop offset="1" stopColor="#61efff" stopOpacity="0"/>
            </linearGradient></defs>
            {[8,58,108].map(h=><path key={h} d={'M0 '+h+'H600'} stroke="#ffffff35"/>)}
            {series.map(({period,billed},i)=>{
                if(billed==null)return null;
                const next=series[i+1]?.billed;
                const segment='M'+x(i)+' '+y(billed)+' L'+x(i+1)+' '+y(next??0);
                return <g key={period}>
                    {next!=null&&<>
                        <path d={segment+' V'+y(0)+' H'+x(i)+'Z'} fill="url(#sales-fill)"/>
                        <path d={segment} stroke="#69f4ff" strokeWidth="3"/>
                    </>}
                    <circle cx={x(i)} cy={y(billed)} r={period===active.period?6:3} fill="white"/>
                </g>;
            })}
        </svg>
        <div>{series.map(({period,billed},i)=><button key={period} aria-pressed={period===active.period}
            aria-label={dayLabel(period)+' '+money(billed)} onClick={()=>select(period)}>
            {i===series.length-1?'Today':dayLabel(period)}
        </button>)}</div>
    </div>;
}


import {Dialog} from './ui';
import {Hourly,Breakdown,pct} from './OwnerCharts';
import {snapshot,insights,count,sum,type Entry,type Snapshot} from './owner-insights';
import './owner-app.css';
type Props={db:SupabaseClient;userId:string;restaurant:string;reports:string;branches:{id:string;name:string}[]};
const stamp=(date?:string|null)=>date?new Date(date).toLocaleString('en-IN',{day:'numeric',month:'short',hour:'numeric',minute:'2-digit'}):'Unknown';
export function OwnerDashboard(props:Props){
 const {restaurant,userId,branches,db}=props;
 const [filters,set]=useState<SalesFilters>({restaurant,branch:'',preset:'Today',group:'day',from:'',to:''});
 const [dates,edit]=useState(false);
 const query=useQuery({queryKey:['owner-dashboard',userId,filters],queryFn:({signal})=>snapshot(db,filters,signal),retry:1,refetchInterval:filters.preset==='Today'?60000:false});
 const controls=<div className="od-controls">
  <select aria-label="Branch" value={filters.branch} onChange={e=>set({...filters,branch:e.target.value})}>
   <option value="">All branches</option>{branches.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}
  </select>
  <button onClick={()=>edit(true)}><CalendarDays size={16}/>{filters.from?dayLabel(filters.from)+' · '+dayLabel(filters.to):filters.preset}</button>
  <button aria-label="Refresh dashboard" disabled={query.isFetching} onClick={()=>void query.refetch()}><RefreshCw size={17}/></button>
 </div>;
 return <div className="od app-dashboard">
  {dates&&<Dialog open title="Business dates" onClose={()=>edit(false)}>
   <div className="od-row">{['Today','Yesterday','This month','This year'].map(p=><button key={p} onClick={()=>{set({...filters,preset:p,from:'',to:''});edit(false)}}>{p}</button>)}</div>
   <form onSubmit={e=>{
    e.preventDefault();
    const data=new FormData(e.currentTarget),from=String(data.get('from')),to=String(data.get('to'));
    if(from>to){alert('End date must be on or after start date.');return}
    set({...filters,preset:'Custom dates',from,to});edit(false);
   }}><label>From<input name="from" type="date" defaultValue={filters.from} required/></label><label>To<input name="to" type="date" defaultValue={filters.to} required/></label><button>Apply range</button></form>
  </Dialog>}
  {query.isError&&<p role="alert">{query.data&&!(query.error as {code?:string}).code?'Refresh failed. Showing the last report.':'Sales could not load. Check the date range and connection.'}</p>}
  {!query.data||(['42501','PGRST301'].includes((query.error as {code?:string})?.code??''))?<><div className="od-hero">{controls}</div>{query.isPending&&<div className="od-loading" aria-label="Loading sales"/>}</>:
   <Summary key={JSON.stringify(filters)} {...props} r={query.data} filters={filters} controls={controls}/>}
 </div>;
}
function Summary({db,r,filters,reports,userId,controls}:Props&{r:Snapshot;filters:SalesFilters;controls:React.ReactNode}){
 const [detail,show]=useState<{name:string;rows:Entry[]}>();
 const {channels,methods,bills,paid,outcomes,orders,refunds,online,platforms,missingTime}=useMemo(()=>insights(r),[r]);
 const s=r.summary, gross=sum(bills),cancellations=r.details.filter(isCancellation);
 const day=filters.preset==='Today'&&r.series.length===1?r.series[0].period:undefined;
 const history=useQuery({queryKey:['owner-dashboard',userId,filters,'week',day],enabled:!!day,queryFn:()=>{
  const before=(n:number)=>new Date(Date.parse(day!)-86400000*n).toISOString().slice(0,10);
  return readSales(db,{...filters,preset:'Custom dates',from:before(6),to:before(1)},0,1);
 }});
 const due=bills.filter(d=>d.unpaid>0);
 return <>
 <section className="od-hero">
  {controls}
  <div><span>TOTAL SALES {day&&dayLabel(day)}</span><strong>{money(s.billed)}</strong><span className="order-badge">{s.billed==null?'Sales unavailable':count(bills)+' sales orders · '+(s.bill_count??'—')+' bills'}</span></div>
  {s.billed!=null&&!missingTime?<Hourly channels={channels}/>:<p>Hourly data unavailable for this selection.</p>}
  {r.branches.map(b=><small key={b.id}>{r.branches.length>1&&b.name+' · '}POS sync {stamp(b.last_contact)} · Orders received {stamp(r.orderSync?.[b.id])}</small>)}
 </section>
 {r.partial&&<div role="status">Sales may be incomplete. {r.branches.filter(b=>b.coverage_reasons.length).map(b=><p key={b.id}>{b.name} · {b.coverage_reasons.join(' · ')}</p>)}<Link to={reports}>Check sync details</Link></div>}
 <button className="snapshot" onClick={()=>document.getElementById('daily')?.scrollIntoView()}>{filters.preset==='Today'?'Daily business snapshot':'Business snapshot'}<ArrowRight size={19}/></button>
 {s.billed!=null&&<>
 <section className="od-panel" id="channels">
  <h2>{count(bills)} sales orders</h2><small>Issued bills · {money(gross)} before credits</small>
  <div className="distribution">{channels.map(c=><i key={c.name} style={{width:pct(c.value,gross),background:c.color}}/>)}</div>
  {channels.map(c=><button key={c.name} className="insight-row" onClick={()=>show(c)}><i style={{background:c.color}}/>
   <span>{c.name}<small>{count(c.rows)} orders · {money(c.rows.length?c.value/count(c.rows):null)} avg</small></span>
   <b>{money(c.value)}<small>{pct(c.value,gross)}</small></b>
  </button>)}
 </section>
 <section id="payments" className="od-panel">
  <h2>Payment details</h2><div className="od-row"><h1>{money(s.recorded_collections)}</h1><span>{count(paid)} orders</span></div>
  <small>Recorded collections before refunds</small>
  <Breakdown groups={methods} total={sum(paid)} open={show}/>
  <button className="insight-row" onClick={()=>show({name:'Outstanding bills',rows:due})}>Due payment / Not paid<b>{money(s.unpaid)}</b></button>
  <small>Outstanding amounts are excluded from collections.</small>
 </section>
 <section className="od-panel" id="outcomes"><h2>{orders} total orders</h2>
  <Breakdown orders groups={outcomes} total={orders} open={show}/>
  <button className="insight-row" onClick={()=>show({name:'Refunds',rows:refunds})}>Refunded orders ↗<b>{count(refunds)} · {money(s.refunds)}</b></button>
  <small>Includes partial refunds. Refunds can overlap order categories and are counted separately.</small>
 </section>
 </>}
 <section id="online" className="od-panel"><h2>Online orders</h2>
 {online.length?<><h1>{money(sum(online))}</h1><small>{count(online)} orders · before credits</small></>:<p>No platform sales reported for this period.</p>}
 <div className="online-types"><span>Prepaid<br/>Unavailable</span><span>COD<br/>Unavailable</span></div>
 <div className="distribution">{platforms.map((p,i)=>p.rows.length>0&&<i key={p.name} style={{background:['#ff823f','#e74350','#3892ee'][i],width:pct(sum(p.rows),sum(online))}}/>)}</div>
 {platforms.map(p=><button className="insight-row" key={p.name} disabled={!p.rows.length} onClick={()=>show(p)}>{p.name}<b>{p.rows.length?money(sum(p.rows)):'Not Connected'}{p.rows.length>0&&<small>{count(p.rows)} orders</small>}</b></button>)}
 <small>Platform labels come from POS bills. Direct integrations and settlement feeds are not connected.</small>
 </section>
 <section className="od-panel" id="daily"><h2>Business snapshot</h2>
 {([['Net received',netReceived(s)],['Recorded collections',s.recorded_collections],['Average bill',s.bill_count&&s.billed!=null?s.billed/s.bill_count:null],['Net sales after credits',s.net],['Tax',s.tax],['Charges',s.charges],['Discounts',s.discounts],['Refunds',s.refunds]] as const).map(([k,v])=><div className="insight-row" key={k}>{k}<b>{money(v)}</b></div>)}
 <small>Recorded payments less refunds exclude tips and unconfirmed payments. Bank settlement is unverified.</small>
 <button className="insight-row" onClick={()=>show({name:'Cancellations',rows:cancellations})}>Cancelled bills &amp; kitchen lines ↗<b>{cancellations.length}</b></button>
 <Link to={reports}>Sales reports &amp; audit →</Link></section>
 {day&&history.data&&<div className="od-hero">{history.data.partial&&<p>Historical sales may be incomplete.</p>}<SalesChart series={[...history.data.series,...r.series]}/></div>}
 {detail&&<Dialog open title={detail.name} onClose={()=>show(undefined)}>
  {!detail.rows.length&&<p>No matching entries.</p>}
  {detail.rows.map((d,i)=><article className="transaction" key={i}><b>{d.branch} · {d.business_date}</b><p>Order {d.order_id||'—'} · Bill {d.bill_id||'—'}</p>
   <p>{d.kind} {d.id} · {d.method} {money(d.amount)} · {d.status}</p>
   {d.unpaid>0&&<p>Due {money(d.unpaid)}</p>}{d.quantity!=null&&<p>Qty {d.quantity}</p>}{d.reason}</article>)}
 </Dialog>}
 </>;
}

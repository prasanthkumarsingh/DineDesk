import type {CSSProperties} from 'react';
import {useQuery} from '@tanstack/react-query';
import {Link} from 'react-router-dom';
import type {SupabaseClient} from '@supabase/supabase-js';
import {ArrowUpRight, Receipt, Wallet, Clock, RefreshCw, Calculator} from 'lucide-react';
import {readSales, type SalesReport} from './sales-api';
import './owner-dashboard.css';

const format = new Intl.NumberFormat('en-IN', {style:'currency', currency:'INR', minimumFractionDigits:2});
const money = (value:number|null) => value == null ? '—' : format.format(value/100);
const dayLabel = (date:string) => new Date(date).toLocaleDateString('en-IN',{day:'numeric',month:'short',timeZone:'UTC'});
function SalesChart({series}: Pick<SalesReport,'series'>) {
    const max = Math.max(1,...series.map(row=>Math.abs(row.billed ?? 0)));
    const negative = series.some(row=>(row.billed ?? 0)<0);
    return <div className="od-bars" aria-label="Daily billed sales" role="list">
        {series.map(({period,billed},index)=>{
            const height = Math.abs(billed ?? 0)/max*(negative?50:100);
            return <div key={period} role="listitem">
                <div className="od-track"><i style={{'--size':height+'%','--offset':negative?(50-((billed ?? 0)<0?height:0))+'%':'0%'} as CSSProperties}/></div>
                <small>{index===series.length-1?'Today':dayLabel(period)}</small>
                <strong>{money(billed)}</strong>
            </div>;
        })}
    </div>;
}

export function OwnerDashboard({db,userId,restaurant,reports}:{
    db:SupabaseClient; userId:string; restaurant:string; reports:string;
}) {
    const key = ['owner-dashboard',userId,restaurant];
    const today = useQuery({
        queryKey:[...key,'today'],
        queryFn:()=>readSales(db,{restaurant,branch:'',preset:'Today',group:'day',from:'',to:''},0,1),
        refetchInterval:30000, retry:1
    });
    const report = today.data;
    const day = report?.series.length===1 ? report.series[0].period : undefined;
    const history = useQuery({
        queryKey:[...key,'history',day],
        enabled:!!day, retry:1, refetchInterval:300000,
        queryFn:()=>{
            const before = (days:number)=>new Date(Date.parse(day!)-days*86400000).toISOString().slice(0,10);
            return readSales(db,{restaurant,branch:'',preset:'Custom dates',group:'day',from:before(6),to:before(1)},0,1);
        }
    });
    const refresh = <button type="button" disabled={today.isFetching || history.isFetching} onClick={()=>{
        void today.refetch();
        if(day) void history.refetch();
    }}><RefreshCw size={15}/> Refresh</button>;
    if(!report) return <div className="owner-card" role="status">{today.isError ? <>Could not load today’s sales. {refresh}</>:'Loading today’s sales…'}</div>;
    const s = report.summary;
    const peak = Math.max(1,...report.payments.map(p=>Math.abs(p.recorded)));
    const metrics = [
        {label:'Bills',value:s.bill_count?.toLocaleString('en-IN') ?? '—',Icon:Receipt},
        {label:'Average bill',value:money(s.bill_count && s.billed!=null?s.billed/s.bill_count:null),Icon:Calculator},
        {label:'Recorded collections',value:money(s.recorded_collections),Icon:Wallet},
        {label:'Unpaid',value:money(s.unpaid),Icon:Clock}
    ];
    return <div className="od">
        {today.isError && <div role="alert">Refresh failed. Showing the last successful update.</div>}
        {report.partial && <div role="status">
            <strong>Sales may be incomplete.</strong>{' '}
            {report.branches.filter(branch => branch.coverage_reasons.length).slice(0, 3).map(branch => {
                const stale = branch.coverage_reasons.some(reason => reason.startsWith('Delivery acknowledgement stale'));
                const reason = !branch.last_contact ? 'waiting for POS sync'
                    : stale ? 'last POS contact ' + new Date(branch.last_contact).toLocaleString('en-IN', {
                        day:'numeric', month:'short', hour:'numeric', minute:'2-digit', timeZone:'Asia/Kolkata'
                    }) + ' IST' : branch.coverage_reasons[0];
                return <span key={branch.id}>{branch.name} — {reason}. </span>;
            })}
            <Link to={reports}>Check sync details</Link>
        </div>}
        <div className="od-hero">
            <div>
                <span>Today’s total sales {day && '· '+dayLabel(day)}</span>
                <strong>{money(s.billed)}</strong>
                <small>Final billed across all branches · Includes tax and charges</small>
            </div>
            <div className="od-sync">
                <span>Updated {new Date(report.referenceTime).toLocaleTimeString('en-IN')}</span>
                <small>Auto-refresh every 30 seconds</small>
                {refresh}
            </div>
        </div>
        <div className="od-metrics">{metrics.map(({label,value,Icon})=><div key={label}>
            <Icon size={20}/><span>{label}</span><strong>{value}</strong>
        </div>)}</div>
        <div className="od-panel">
            <div className="od-row"><h2>Sales over 7 days</h2><Link to={reports}>Sales reports <ArrowUpRight size={16}/></Link></div>
            {!day ? <p>Trend unavailable without a shared business date.</p> :
                history.data ? <>
                    {history.isError && <p>Showing previously loaded history.</p>}
                    {history.data.partial && <p>Historical sales may be incomplete.</p>}
                    <SalesChart series={[...history.data.series,...report.series]}/>
                </> : <p>{history.isError?'Sales history unavailable.':'Loading sales history…'}</p>}
        </div>
        <div className="od-split">
            <div className="od-panel"><h2>Today’s sales breakdown</h2>
                {([['Net sales after credits',s.net],['Tax',s.tax],['Charges',s.charges],['Discounts',s.discounts],['Refunds',s.refunds]] as const)
                    .map(([label,value])=><div className="od-row" key={label}>{label}<b>{money(value)}</b></div>)}
            </div>
            <div className="od-panel"><h2>Collections by payment method</h2>
                {report.payments.map(p=><div className="od-row or-method" key={p.method}>
                    {p.method}<b>{money(p.recorded)}</b>
                    <span aria-hidden="true"><i style={{width:Math.abs(p.recorded)/peak*100+'%'}}/></span>
                </div>)}
                {!report.payments.length && <p>No payment records available today.</p>}
                <small>Recorded payments do not confirm settlement.</small>
            </div>
        </div>
    </div>;
}

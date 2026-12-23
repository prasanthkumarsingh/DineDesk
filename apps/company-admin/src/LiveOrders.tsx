import {useEffect,useState} from 'react';
import {useQuery} from '@tanstack/react-query';
import type {SupabaseClient} from '@supabase/supabase-js';
import {RefreshCw,Timer} from 'lucide-react';
import {duration,price,runningTables,total,type Floor} from './running-orders';
import './live-orders.css';

type Branch={id:string;name:string};
const timestamp=(s?:string)=>s?new Date(s).toLocaleString('en-IN',{day:'numeric',month:'short',hour:'numeric',minute:'2-digit'}):'Unknown';
function BranchOrders({db,userId,id,branch}:{db:SupabaseClient;userId:string;id:string;branch:Branch}){
 const [clock,tick]=useState(Date.now);
 useEffect(()=>{
  const update=()=>tick(Date.now());
  const timer=setInterval(update,5000);
  window.addEventListener('offline',update);
  document.addEventListener('visibilitychange',update);
  return ()=>{clearInterval(timer);window.removeEventListener('offline',update);document.removeEventListener('visibilitychange',update)};
 },[]);
 const query=useQuery({queryKey:['live-orders',userId,id,branch.id],refetchInterval:10000,refetchOnWindowFocus:'always',retry:1,queryFn:async({signal})=>{
  const {data,error}=await db.rpc('owner_running_orders',{target_restaurant:id,target_branch:branch.id}).abortSignal(signal);
  if(error)throw error;
  return data as Floor|null;
 }});
 const floor=query.data;
 const now=floor?.checked?Date.parse(floor.checked)+Math.max(0,clock-query.dataUpdatedAt):clock;
 const denied=['42501','PGRST301'].includes((query.error as {code?:string})?.code??'');
 const heading=<div className="od-row"><h2>{branch.name}</h2>
  <button disabled={query.isFetching} onClick={()=>void query.refetch()}><RefreshCw size={15}/>Refresh</button></div>;
 if(!floor||denied||floor.running.some(o=>!o.id))return <section className="od-panel">{heading}
  <p role="status">{query.isPending?'Loading orders…':query.isError?'Unable to load orders.':'Waiting for compatible order sync.'}</p></section>;
 const rows=runningTables(floor);
 const tables=new Set(rows.map(r=>r.table));
 const takeaway=floor.running.filter(o=>o.mode==='Takeaway');
 const delivery=floor.running.filter(o=>['Swiggy','Zomato','Home Delivery'].includes(o.mode));
 const warning=!navigator.onLine||query.isPaused?'Device offline · showing last snapshot':
  query.isError||clock-query.dataUpdatedAt>30000?'Refresh delayed · showing last snapshot':
  !floor.contact?'Waiting for POS sync':now-Date.parse(floor.contact)>30000?'POS offline or sync delayed · showing last snapshot':
  !floor.caughtUp?'POS updates pending · figures may be incomplete':'';
 return <section className="monitor">
  {heading}
  <small>Last successful POS sync · {timestamp(floor.contact)}</small>
  {warning&&<p role="status">{warning}</p>}
  {floor.contact&&<>
   <div className="od-panel">
    {([['Dine-in',rows],['Takeaway',takeaway],['Delivery',delivery]] as const).map(([name,active])=>
      <div className="insight-row" key={name}>{name}<b>{active.length?active.length+' open / '+total(active):warning?'No orders in snapshot':'No active orders'}</b></div>)}
   </div>
   <h2>Running Tables</h2>
   <div className="table-summary"><span>Active tables<b>{tables.size}</b></span><span>Total amount<b>{total(rows)}</b></span></div>
   <div className="live-grid">{rows.map(row=><article key={row.id} aria-label={'Table '+row.name}>
    <small><Timer size={13}/>{duration(row.created,now)}</small>
    <b>{row.name}</b>{row.section&&<small>{row.section}</small>}
    <small>{row.billed?'Billed':'Running'}</small><strong>{price(row.paise)}</strong>
   </article>)}</div>
  </>}
 </section>;
}

export function LiveOrders({db,userId,restaurant}:{db:SupabaseClient;userId:string;restaurant:Branch&{branches:Branch[]}}){
 return <div className="od">
  <p>Read only · Refreshes every 10 seconds</p>
  {!restaurant.branches.length&&<p>No branches available.</p>}
  {restaurant.branches.map(branch=><BranchOrders key={branch.id} {...{branch,db,userId}} id={restaurant.id}/>)}
 </div>;
}

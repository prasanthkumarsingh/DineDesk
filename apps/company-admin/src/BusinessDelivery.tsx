import {Facts,amount} from './OwnerRecords';
import {useEffect,useState} from 'react';
import type {SupabaseClient} from '@supabase/supabase-js';
import {reconcile} from '../../../packages/domain/src/business-reconciliation';
export function BusinessDelivery({db,branch}:{db:SupabaseClient;branch:string}){
 const [status,setStatus]=useState<any>(),[error,setError]=useState(''),[records,setRecords]=useState<any[]>([]),[date,setDate]=useState(new Date().toLocaleDateString('en-CA'));
 useEffect(()=>{let alive=true;const poll=async()=>{try{
  const {data,error}=await db.from('branch_business_status').select('*').eq('branch_id',branch).maybeSingle();if(error)throw error;
  const all:any[]=[];for(let offset=0;;offset+=500){const page=await db.from('branch_business_records').select('kind,entity_id,version,body_hash,body').eq('branch_id',branch).order('kind').order('entity_id').range(offset,offset+499);if(page.error)throw page.error;all.push(...(page.data||[]).map(r=>({...r,id:r.entity_id,hash:r.body_hash})));if((page.data||[]).length<500)break;}
  if(alive){setStatus(data);setRecords(all);setError('');}
 }catch{if(alive)setError('Business delivery unavailable. Check connection and reporting migration.');}};setStatus(undefined);setRecords([]);void poll();const timer=setInterval(()=>void poll(),10000);return()=>{alive=false;clearInterval(timer);};},[db,branch]);
 const report=reconcile([],records,date).cloudTotals;
 return <section>
    <h3>Branch reporting delivery</h3>
    {error?<p role="alert">{error}</p>:<>
        {!status?.last_received&&<p>No business data received. Sales are unknown.</p>}
        {status&&<>
            <Facts rows={[
                ['Last business data received',status.last_received?new Date(status.last_received).toLocaleString():'?'],
                ['Last contact',status.last_contact?new Date(status.last_contact).toLocaleString():'?'],
                ['Pending at last contact',status.pending??'Unknown'],['Requires repair',status.invalid??'Unknown'],
                ['Historical backfill',status.backfill_complete?'Complete':'Pending']
            ]}/>
            <p>Contact older than 30 seconds may mean the branch is disconnected.</p>
        </>}
    </>}
    <label>Original branch business date <input type="date" value={date} onChange={e=>setDate(e.target.value)}/></label>
    {!error&&status?.last_received&&<>
        <h3>Received data only</h3>
        <Facts rows={[
            ['Invoices',report.invoices],['Total',amount(report.total)],['Discounts',amount(report.discount)],
            ['Tax',amount(report.tax)],['Recorded tenders',amount(report.tenders)],['Refunds recorded',amount(report.refunds)],
            ['Expected cash',amount(report.expectedCash)],['Declared cash',amount(report.declaredCash)],['Variance',amount(report.variance)]
        ]}/>
        <p>Pending or offline records may change these totals. Recorded tenders and refunds do not confirm provider money movement.</p>
    </>}
 </section>;
}

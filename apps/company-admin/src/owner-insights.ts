import type {SupabaseClient} from '@supabase/supabase-js';
import type {SalesDetail,SalesFilters,SalesReport} from './sales-api';
export type Entry=SalesDetail & {channel?:string;issued?:string;completed?:boolean;complimentary?:boolean};
export type Snapshot=Omit<SalesReport,'details'>&{details:Entry[];orderSync:Record<string,string|null>|null};

export async function snapshot(db:SupabaseClient,f:SalesFilters,signal:AbortSignal){
    const page=async(index:number,time?:string)=>{
        const {data,error}=await db.rpc('owner_dashboard_report',{
            target_restaurant:f.restaurant,target_branch:f.branch||null,date_preset:f.preset,
            from_date:f.from||null,to_date:f.to||null,detail_page:index,...(time?{reference_time:time}:{})
        }).abortSignal(signal);
        if(error)throw error;
        const r=data as Snapshot;
        if(r.restaurantId!==f.restaurant||!Array.isArray(r.details)||r.branches.some(b=>f.branch&&b.id!==f.branch)
            ||r.details.some(d=>!r.branches.some(b=>b.id===d.branch_id)))throw Error('Unexpected report scope');
        return r;
    };
    const report=await page(0);
    for(let i=1;report.details.length<report.detailCount;i++){
        const next=await page(i,report.referenceTime);
        if(!next.details.length||next.sourceVersion!==report.sourceVersion||next.detailCount!==report.detailCount)
            throw Error('Report changed during refresh');
        report.details.push(...next.details);
    }
    return report;
}
export const identity=(d:Entry)=>JSON.stringify([d.branch_id,d.reason==='Historical import',d.order_id||d.bill_id||d.id]);
export const count=(rows:Entry[])=>new Set(rows.map(identity)).size;
export const sum=(rows:Entry[])=>rows.reduce((n,d)=>n+(d.amount??0),0);
export const palette=['#1976eb','#ff733e','#16ae80','#9457d9','#df9c14','#e04160','#637494','#009eb5'];
export function insights(r:Snapshot){
    const bills=r.details.filter(d=>d.kind==='bill');
    const paid=r.details.filter(d=>d.kind==='collection');
    const refunds=r.details.filter(d=>d.kind==='refund');
    const methods=[...new Set(['Cash','Card','UPI','Pluxee','Online Paid','Other',...paid.map(d=>d.method||'Other')])].map((name,i)=>{
        const rows=paid.filter(d=>(d.method||'Other')===name);
        return {name,rows,value:sum(rows),color:palette[i%palette.length]};
    });
    const groups=new Map<string,Entry[]>();
    for(const d of r.details){
        if(d.kind!=='bill'&&!(d.kind==='audit'&&d.status==='Bill cancelled'&&d.order_id))continue;
        const key=identity(d);
        if(!groups.has(key))groups.set(key,[]);
        groups.get(key)!.push(d);
    }
    const outcomes=['Successful','Complimentary','Cancelled','Open / unpaid'].map((name,i)=>({
        name,color:['#11b74d','#f6b73e','#ec404b','#72829b'][i],rows:[] as Entry[],value:0
    }));
    for(const rows of groups.values()){
        const active=rows.filter(d=>d.kind==='bill');
        const category=!active.length?2:active.some(d=>d.unpaid>0||d.completed===false)?3:
            active.some(d=>d.complimentary)&&sum(active)===0?1:0;
        outcomes[category].rows.push(...rows);
        outcomes[category].value++;
    }
    const channels=['Dine In','Take Away','Delivery','Unclassified'].map((name,i)=>({
        name,color:['#41d9f6','#58e5ac','#ffa689','#a6b2cf'][i],rows:[] as Entry[],hours:Array<number>(24).fill(0),value:0
    }));
    const clocks=new Map(r.branches.filter(b=>b.timezone).map(b=>[b.id,new Intl.DateTimeFormat('en-GB',{hour:'2-digit',hourCycle:'h23',timeZone:b.timezone!})]));
    let missingTime=0;
    for(const d of bills){
        const group=channels[d.channel==='Dine-in'?0:d.channel==='Takeaway'?1:
            ['Home Delivery','Swiggy','Zomato'].includes(d.channel||'')?2:3];
        group.rows.push(d);
        group.value+=d.billed;
        const clock=clocks.get(d.branch_id);
        if(clock&&d.issued&&/(Z|[+-]\d\d:\d\d)$/.test(d.issued)&&Number.isFinite(Date.parse(d.issued)))
            group.hours[Number(clock.format(new Date(d.issued)))]+=d.billed;
        else missingTime++;
    }
    const platforms=['Swiggy','Zomato','Website'].map(name=>({name,rows:bills.filter(d=>d.channel===name)}));
    return {channels:channels.filter((g,i)=>i!==3||g.rows.length),missingTime,methods,bills,paid,refunds,
        outcomes,orders:groups.size,platforms,online:platforms.flatMap(g=>g.rows)};
}

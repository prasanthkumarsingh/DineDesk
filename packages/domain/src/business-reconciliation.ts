export function reconcile(local:any[],cloud:any[],date:string){
 const key=(r:any)=>r.kind+':'+r.id;
 const a=new Map(local.map(r=>[key(r),r])),b=new Map(cloud.map(r=>[key(r),r]));
 const totals=(records:any[])=>{const result={invoices:0,total:0,discount:0,tax:0,tenders:0,refunds:0,expectedCash:0,declaredCash:0,variance:0};for(const r of records){if(r.kind==='order')for(const i of r.body.invoices||[]){if(i.businessDate===date){result.invoices++;result.total+=i.total;result.discount+=i.discount??Math.round((i.lines||[]).reduce((n:number,l:any)=>n+(l.gross??l.rate*l.qty),0))-i.subtotal;result.tax+=i.tax;}for(const p of i.payments||[])if(p.businessDate===date&&p.status==='succeeded')result.tenders+=p.amount;for(const f of i.refunds||[])if(f.businessDate===date)result.refunds+=f.amount;}if(r.kind==='shift'&&r.body.businessDate===date){result.expectedCash+=r.body.expected||0;result.declaredCash+=r.body.counted||0;result.variance+=r.body.variance||0;}}return result;};
 return {businessDate:date,scope:'IDs and versions across branch; financial totals for selected original business date',localCount:local.length,cloudCount:cloud.length,missingInCloud:[...a.keys()].filter(k=>!b.has(k)),missingLocally:[...b.keys()].filter(k=>!a.has(k)),duplicates:{local:local.length-a.size,cloud:cloud.length-b.size},mismatched:[...a.keys()].filter(k=>b.has(k)&&(a.get(k).version!==b.get(k).version||a.get(k).hash!==b.get(k).hash)),localTotals:totals(local),cloudTotals:totals(cloud),undatedInvoices:local.filter(r=>r.kind==='order').flatMap(r=>r.body.invoices||[]).filter(i=>!i.businessDate).map(i=>i.id)};
}




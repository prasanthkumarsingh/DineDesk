import {randomUUID} from 'node:crypto';
import {strict as assert} from 'node:assert';
export async function offlineScenarios({fixtures,request,must,state,command,publish,applied,ownerCall,wait,setOffline,setFault,sql,quote}){
 const [a,,b]=fixtures;setOffline(false);
 // Obtain verified owner authority online; the device never receives the owner's password.
 const authorizationCode=ownerCall('owner_issue_pos_grant',{target_branch:a.id},a.owner);
 const owner=await must(request(a,'/v1/owner/authorize',{authorizationCode}));
 a.policy.business.menu.push(...[['tea',1000],['dosa',5000]].map(([id,price])=>({id,name:'Fictional '+id,price,category:'Food',station:'Kitchen',veg:true,eligible:true,active:true,icon:'',variants:[{name:'Regular',extra:0}],modifiers:[]})));
 a.policy.staff[0].permissions['cancel-sent']={mode:'approval'};a.policy.staff[0].permissions.refund={mode:'approval'};
 a.policy.business.revision++;publish(a);await applied(a);
 await must(command(a,'shiftOpen',{opening:1000}));
 const enrollment=await must(request(a,'/v1/device-enrollments',{},a.session)),device=await must(request(a,'/v1/enrollment/redeem',{token:enrollment.token}));
 const mobile=async(path,body)=>{const r=await fetch(a.url+'/v1/waiter/'+path,{method:body===undefined?'GET':'POST',headers:{authorization:'Bearer '+device.token,'x-staff-session':a.waiterSession||'','content-type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});return {status:r.status,body:await r.json()};};a.waiterSession=(await must(mobile('login',{staff:'asha',pin:'8539'}))).session;
 setOffline(true);
 const join={id:randomUUID(),revision:(await state(a)).revision,tenantId:a.restaurant,outletId:a.id,type:'waiterJoin',payload:{table:'T15',guests:2}};
 const joined=await must(mobile('commands',join));
 const send=async(menuId,qty)=>{const c={id:randomUUID(),revision:(await state(a)).revision,tenantId:a.restaurant,outletId:a.id,type:'waiterSubmit',payload:{orderId:joined.orderId,items:[{id:randomUUID(),menuId,qty,guest:'shared',variant:'Regular',note:''}]}};const r=await must(mobile('commands',c));assert.deepEqual((await must(mobile('commands/'+c.id))),r);await must(mobile('commands',c));return r;};
 await send('tea',2);await send('dosa',1);
 let snapshot=await state(a);const firstTickets=snapshot.tickets.filter(t=>t.orderId===joined.orderId);assert.equal(firstTickets.length,2);for(const t of firstTickets){assert.equal(t.changes.length,1);assert.deepEqual(snapshot.jobs.filter(j=>j.ticketId===t.id).map(j=>j.copy).sort(),['COUNTER','KITCHEN']);}
 const tea=snapshot.orders.find(o=>o.id===joined.orderId).lines.find(l=>l.menuId==='tea');
 const approve=async(type,payload)=>{const action={id:randomUUID(),revision:(await state(a)).revision,type,payload};const approval=await must(request(a,'/v1/approvals',action,a.session));assert.notEqual((await request(a,'/v1/approvals/'+approval.id,{approve:true},a.session)).status,200);await must(request(a,'/v1/approvals/'+approval.id,{approve:true},owner.session));const executed=await must(request(a,'/v1/approvals/'+approval.id+'/execute',{},a.session));await must(request(a,'/v1/approvals/'+approval.id+'/execute',{},a.session));return executed;};
 await approve('cancelSent',{orderId:joined.orderId,lineId:tea.id,quantity:1,reason:'Fictional offline correction',disposition:'wasted'});
 snapshot=await state(a);assert.equal(snapshot.orders.find(o=>o.id===joined.orderId).lines.find(l=>l.id===tea.id).qty,1);assert(firstTickets.every(t=>snapshot.tickets.some(n=>JSON.stringify(t)===JSON.stringify(n))));assert.equal(snapshot.tickets.filter(t=>t.orderId===joined.orderId).length,3);
 await must(command(a,'invoice',{orderId:joined.orderId,mode:'guest'}));
 let bills=(await state(a)).invoices.filter(i=>i.orderId===joined.orderId);assert.equal(bills.length,2);
 for(const bill of bills){const cash=Math.floor(bill.total/2);await must(command(a,'pay',{invoiceId:bill.id,method:'Cash',amount:cash}));await must(command(a,'pay',{invoiceId:bill.id,method:'UPI',amount:bill.total-cash,reference:'FICTIONAL-MANUAL-RECEIPT'}));}
 bills=(await state(a)).invoices.filter(i=>i.orderId===joined.orderId);const payment=bills[0].payments[0];
 await approve('refund',{invoiceId:bills[0].id,paymentId:payment.id,amount:100,reason:'Fictional cash reversal'});
 const refunded=(await state(a)).invoices.find(i=>i.id===bills[0].id);assert.equal(refunded.refunds.length,1);assert.equal(refunded.refunds[0].providerStatus,'not-requested');assert.deepEqual(refunded.payments,bills[0].payments);
 await must(command(a,'shiftClose',{denominations:{'10':690}}));
 let before=await state(a);const date=refunded.businessDate,olderInvoices=before.invoices;
 await wait(async()=>(await request(a,'/v1/sync/status')).body.pending>0,'durable offline backlog');
 const olderBackup=a.backup();
 // Caller restarts only this disposable hub, keeping the cloud blocked.
 await a.restart();a.session=(await must(request(a,'/v1/staff/login',{staff:'mira',pin:'8539'}))).session;
 assert.deepEqual((await state(a)).invoices,before.invoices);assert.deepEqual((await state(a)).shifts,before.shifts);assert((await request(a,'/v1/sync/status')).body.pending>0);
 // Re-enrolled credentials and pairing survive the hub process restart without WAN.
 a.waiterSession=(await must(mobile('login',{staff:'asha',pin:'8539'}))).session;
 const managerSession=a.session;a.session=(await must(request(a,'/v1/staff/login',{staff:'ravi',pin:'8539'}))).session;
 await must(command(a,'shiftOpen',{opening:0}));
 const afterReboot=await must(mobile('commands',{id:randomUUID(),revision:(await state(a)).revision,tenantId:a.restaurant,outletId:a.id,type:'waiterJoin',payload:{table:'T16',guests:1}}));
 await must(mobile('commands',{id:randomUUID(),revision:(await state(a)).revision,tenantId:a.restaurant,outletId:a.id,type:'waiterSubmit',payload:{orderId:afterReboot.orderId,items:[{id:randomUUID(),menuId:'tea',qty:1,guest:'shared',variant:'Regular',note:''}]}}));
 await must(command(a,'invoice',{orderId:afterReboot.orderId}));const rebootBill=(await state(a)).invoices.find(i=>i.orderId===afterReboot.orderId);await must(command(a,'pay',{invoiceId:rebootBill.id,method:'Cash',amount:rebootBill.total}));await must(command(a,'shiftClose',{denominations:{'10':1}}));a.session=managerSession;before=await state(a);
 // Policy edits remain pending while offline and service continues against applied policy.
 a.policy.staff[0].permissions.discount.paise=2000;publish(a);assert.notEqual(Number(sql(`select applied_version from public.owner_branch_policy where branch_id=${quote(a.id)}`)),a.version);
 setFault('before');setOffline(false);await wait(()=>a.faultSeen?.('before'),'failure before commit');
 setFault('rollback');await wait(()=>a.faultSeen?.('rollback'),'rollback after processing batch before commit',45000);
 setFault('after');await wait(()=>a.faultSeen?.('after'),'lost acknowledgement after cloud commit',45000);
 setFault('');await applied(a);
 await wait(async()=>{const s=(await request(a,'/v1/sync/status')).body;return s.pending===0&&s.dirty===0&&s.invalid===0;},'automatic backlog drain',90000);
 await wait(async()=>{const r=await request(a,'/v1/sync/reconcile?date='+date,undefined,a.session);return r.status===200&&r.body.mismatched.length===0;},'final outcome convergence');
 const report=await must(request(a,'/v1/sync/reconcile?date='+date,undefined,a.session));assert.deepEqual(report.missingInCloud,[]);assert.deepEqual(report.missingLocally,[]);assert.deepEqual(report.localTotals,report.cloudTotals);assert.equal(report.localTotals.discount,8000);assert.equal(report.duplicates.cloud,0);
 const after=await state(a);assert.equal(after.tickets.length,before.tickets.length);assert.equal(after.jobs.length,before.jobs.length);assert.deepEqual(after.invoices,before.invoices);
 const cloudOrders=JSON.parse(sql(`select coalesce(jsonb_agg(body),'[]') from public.branch_business_records where branch_id=${quote(a.id)} and kind='order'`));assert(cloudOrders.some(r=>r.order.id===joined.orderId));assert.equal(Number(sql(`select count(*) from public.branch_business_records where branch_id=${quote(b.id)} and body->'order'->>'id'=${quote(joined.orderId)}`)),0);
 const cloudFinancial=()=>sql(`select coalesce(jsonb_agg(jsonb_build_object('kind',kind,'id',entity_id,'financial',case when kind='order' then body->'invoices' else body end) order by kind,entity_id),'[]') from public.branch_business_records where branch_id=${quote(a.id)} and kind in ('order','shift')`),originalFinancial=cloudFinancial();
 setOffline(true);await a.restore(olderBackup);a.session=(await must(request(a,'/v1/staff/login',{staff:'mira',pin:'8539'}))).session;assert.deepEqual((await state(a)).invoices,olderInvoices);setOffline(false);
 await wait(async()=>{const s=(await request(a,'/v1/sync/status')).body;return s.invalid>0||s.pending===0&&s.dirty===0;},'older SQLite backup replay recovery',90000);assert.equal(cloudFinancial(),originalFinancial,'Older SQLite backup changed cloud financial records');
 const restoreStatus=(await request(a,'/v1/sync/status')).body,restoredComparison=await must(request(a,'/v1/sync/reconcile?date='+date,undefined,a.session));assert(restoredComparison.missingLocally.length>0,'Restored backup must reveal records issued after the backup');report.olderBackupRecovery={cloudFinancialRecordsUnchanged:true,restoredLocalInvoicesPreserved:true,delivery:restoreStatus,missingLocally:restoredComparison.missingLocally,mismatched:restoredComparison.mismatched,requiresRepair:true,interpretation:'Known event retries deduplicate. Newer cloud sales are preserved and reported missing locally; use a newer consistent backup/support-assisted repair, not silent overwrite. Different-Windows-account DPAPI recovery remains manual.'};
 return {result:'passed',execution:'actual extracted Windows hub runtime and HTTP waiter protocol; real PostgreSQL RPC/RLS through local bridge',androidRuntime:false,physicalPaper:false,orderId:joined.orderId,businessDate:date,report,scenarios:['WAN-only outage','2 teas then 1 dosa: two incremental dual-destination KOTs','original-ID repeated delivery','independent offline cancellation approval','guest splits and mixed manual tenders','separate authorized refund recorded once','offline shift declaration and hub restart','pending owner policy','before-commit outage','processing then transaction rollback','committed response lost','automatic drain and read-only reconciliation','same-name branch isolation','no printing, invoice or payment side effects from upload','restore actual older SQLite backup without changing cloud financial records']};
}



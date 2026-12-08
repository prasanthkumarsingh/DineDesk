import {seed} from '../../packages/domain/src/seed';
import type {State,Invoice,Order} from '../../packages/contracts/src/index';
export const salesIds={ownerA:'d0010000-0000-4000-8000-000000000001',ownerB:'d0010000-0000-4000-8000-000000000002',staff:'d0010000-0000-4000-8000-000000000003',company:'d0010000-0000-4000-8000-000000000004',unverified:'d0010000-0000-4000-8000-000000000005',restaurantA:'d0020000-0000-4000-8000-000000000001',restaurantB:'d0020000-0000-4000-8000-000000000002',beach:'d0030000-0000-4000-8000-000000000001',mvp:'d0030000-0000-4000-8000-000000000002',foreignBeach:'d0030000-0000-4000-8000-000000000003'};
export const reportClock='2026-11-16T16:00:00Z';
// Oracle is literal hand arithmetic, independent of SQL, report helpers and sync.
export const salesExpected={
 saturday:{gross:170000,discounts:10000,net:160000,tax:8000,charges:0,billed:168000,bill_count:3,recorded_collections:115500,refunds:0,unpaid:52500},
 sunday:{gross:30000,discounts:0,net:30000,tax:1500,charges:0,billed:31500,bill_count:2,recorded_collections:31500,refunds:10000,unpaid:0},
 monday:{gross:0,discounts:0,net:-10500,tax:0,charges:0,billed:-10500,bill_count:0,recorded_collections:0,refunds:0,unpaid:0},
 november:{gross:200000,discounts:10000,net:179500,tax:9500,charges:0,billed:189000,bill_count:5,recorded_collections:147000,refunds:10000,unpaid:52500},
 year2026:{gross:220000,discounts:10000,net:199500,tax:10500,charges:0,billed:210000,bill_count:6,recorded_collections:168000,refunds:10000,unpaid:52500},
 year2025:{gross:10000,discounts:0,net:10000,tax:500,charges:0,billed:10500,bill_count:1,recorded_collections:10500,refunds:0,unpaid:0},
 beachNovember:{gross:180000,discounts:10000,net:159500,tax:8500,charges:0,billed:168000,bill_count:4,recorded_collections:126000,refunds:10000,unpaid:52500}
};
export function salesFixture(branch:'beach'|'mvp'|'foreignBeach',includeLate=true):State{
 const s=seed();s.tenantId=branch==='foreignBeach'?salesIds.restaurantB:salesIds.restaurantA;s.outletId=salesIds[branch];
 s.orders=[];s.invoices=[];s.tickets=[];s.jobs=[];s.shifts=[];s.events=[];s.audit=[];s.outbox=[];s.commands={};s.availability=[];s.availabilityAudit=[];s.billRequests=[];s.preparation=[];
 s.settings={restaurant:branch==='foreignBeach'?'Fictional Other Restaurant':'Fictional Sales Café',taxBps:1800,discountBps:0,timezone:branch==='mvp'?'America/New_York':'Asia/Kolkata',businessDayCutoff:240,kitchenPrinter:'Local fixture kitchen',counterPrinter:'Local fixture counter',printingMode:'simulation',enabledChannels:['Dine-in'],enabledTenders:branch==='mvp'?['Card','Pluxee']:['Cash','UPI']};
 s.menu=[{id:'dish',name:'Fictional dish',category:'Food',price:999999,veg:true,eligible:true,station:'Kitchen',icon:'',active:true,variants:[{name:'Regular',extra:0}],modifiers:[]}];
 function add(id:string,date:string,time:string,gross:number,discount:number,parts:{cash?:number;upi?:number;card?:number}[],split=false){
  const lineId='line-'+id,net=gross-discount,tax=net/20;
  const order:Order={id:'order-'+id,table:'T'+String(s.orders.length+1).padStart(2,'0'),guests:split?2:1,waiter:'Fictional Nila',waiterId:'reporter',mode:'Dine-in',status:parts.every(p=>Object.values(p).length)?'completed':'open',created:time,discountPaise:discount,lines:[{id:lineId,menuId:'dish',name:'Fictional dish',price:gross,qty:1,sent:1,guest:'shared',held:false,note:'',modifier:'Regular',sentModifier:'Regular',sentNote:'',station:'Kitchen',eligible:true,createdBy:'reporter',createdByName:'Fictional Nila'}]};s.orders.push(order);
  parts.forEach((p,n)=>{const invoice:Invoice={id:split?id+'-guest-'+(n+1):id,orderId:order.id,guest:split?'Guest '+(n+1):'Table',time,businessDate:date,channel:'Dine-in',status:'issued',reference:order.table,issuedBy:'reporter',lines:[{lineId,name:'Fictional dish',menuId:'dish',category:'Food',qty:1/parts.length,rate:gross,gross:gross/parts.length,discount:discount/parts.length,net:net/parts.length,tax:tax/parts.length,total:(net+tax)/parts.length,eligible:true,modifier:'Regular'}],subtotal:net/parts.length,tax:tax/parts.length,total:(net+tax)/parts.length,taxBps:500,discountBps:0,payments:[],refunds:[]};
   for(const [method,amount] of Object.entries(p))invoice.payments.push({id:'payment-'+invoice.id+'-'+method,method:({cash:'Cash',upi:'UPI',card:'Card'} as const)[method as 'cash'],amount:amount!,received:amount!,change:0,status:'succeeded',verification:'manual',settlement:'unsettled',reference:'FICTIONAL-REFERENCE-LOCAL-ONLY',time,businessDate:date});s.invoices.push(invoice);
  });
 }
 if(branch==='beach'){
  add('A-old-year','2025-12-31','2025-12-31T22:00:00Z',10000,0,[{cash:10500}]);
  add('A-new-year','2026-01-01','2026-01-01T02:00:00Z',20000,0,[{upi:21000}]);
  add('A-unpaid','2026-11-14','2026-11-14T12:00:00Z',50000,0,[{}]);
  add('A-split','2026-11-15','2026-11-15T12:00:00Z',30000,0,[{cash:15750},{upi:15750}],true);
  if(includeLate){add('A-late','2026-11-14','2026-11-14T11:00:00Z',100000,10000,[{cash:40000,upi:54500}]);const i=s.invoices.at(-1)!;
   i.refunds=[{id:'partial-refund',paymentId:'payment-A-late-upi',amount:10000,reason:'Fictional partial refund',time:'2026-11-15T12:00:00Z',businessDate:'2026-11-15',status:'recorded',providerStatus:'not-requested'}];
   i.credits=[{id:'separate-credit',time:'2026-11-16T12:00:00Z',businessDate:'2026-11-16',net:10500,tax:0,charges:0,reason:'Separate authorized payment correction',staff:'reporter',manager:'owner:fictional',lines:[]}];
   for(const [id,action,qty] of [['original-kot','ADD',2],['cancel-kot','CANCEL',1]] as const){s.tickets.push({id,number:id,orderId:i.orderId,table:'T05',waiter:'Fictional Nila',time:'2026-11-14T11:30:00Z',station:'Kitchen',changes:[{name:'Fictional dish',qty,action,modifier:'Regular',note:action==='CANCEL'?'Guest correction':''}]});for(const copy of ['KITCHEN','COUNTER'] as const)s.jobs.push({id:id+'-'+copy,ticketId:id,copy,status:'simulated',printingMode:'simulation',attempts:1,reprints:copy==='COUNTER'?2:0});}
   s.audit.push({time:'2026-11-14T12:00:00Z',action:'REPRINT original-kot-COUNTER',reason:'Fictional paper review',staff:'reporter',invoiceId:i.id});
  }
 }else if(branch==='mvp'){add('B-saturday','2026-11-14','2026-11-15T07:00:00Z',20000,0,[{card:21000}]);s.invoices[0].id='A-late';} // Branch-local bill numbers may repeat.
 else add('FOREIGN-BILL','2026-11-14','2026-11-14T12:00:00Z',900000,0,[{cash:945000}]);
 return s;
}




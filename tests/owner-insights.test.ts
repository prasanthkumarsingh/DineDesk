import {expect,it} from 'vitest';
import {count,insights,type Entry,type Snapshot} from '../apps/company-admin/src/owner-insights';

const entry=(changes:Partial<Entry>)=>({branch_id:'one',order_id:'a',channel:'Dine-in',kind:'bill',
 issued:'2026-12-22T19:00:00Z',completed:true,amount:5000,billed:5000,unpaid:0,...changes} as Entry);
const report=(details:Entry[])=>insights({details,branches:[{id:'one',timezone:'Asia/Kolkata'}]} as Snapshot);

it('separates split tenders, unpaid bills and overlapping partial refunds',()=>{
 const r=report([entry({}),entry({}),entry({kind:'collection',method:'Cash'}),
  entry({kind:'collection',method:'Pluxee'}),entry({kind:'refund',amount:100}),
  entry({kind:'simulation'}),entry({kind:'unconfirmed'}),entry({branch_id:'two',unpaid:5000})]);
 expect(count(r.paid)).toBe(1);
 expect(r.methods.map(x=>x.value)).toEqual([5000,0,0,5000,0,0]);
 expect(r.orders).toBe(2);
 expect(r.outcomes.map(x=>x.value)).toEqual([1,0,0,1]);
 expect(r.refunds).toHaveLength(1);
 expect(r.channels[0].hours[0]).toBe(10000);
 expect(r.missingTime).toBe(1);
});
it('counts a rebill once and does not treat KOT changes or discounts as cancelled orders',()=>{
 const r=report([entry({kind:'audit',status:'Bill cancelled'}),entry({billed:0,amount:0}),
  entry({kind:'kot-cancellation',order_id:'b'}),entry({kind:'audit',status:'Bill cancelled',order_id:'c'}),
  entry({order_id:'d',complimentary:true,billed:0,amount:0}),entry({order_id:'e',channel:'Swiggy'}),
  entry({order_id:'f',channel:'Home Delivery'})]);
 expect(r.outcomes.map(x=>x.value)).toEqual([3,1,1,0]);
 expect(r.online).toHaveLength(1);
 expect(r.channels[2].value).toBe(10000);
});

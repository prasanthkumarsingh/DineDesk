import type {Order} from '../../../packages/contracts/src/index';
// Shared integer allocation and tax rounding from the POS, including remainder paise.
import {distribute,roundRate} from '../../../packages/domain/src/index';
export function guestTotals(order:Order,taxBps:number,discountBps:number){const totals=Array.from({length:order.guests},(_,i)=>({name:`Guest ${i+1}`,total:0}));for(const l of order.lines){const weights=totals.map(g=>l.guest==='shared'||l.guest===g.name?1:0);const gross=l.price*l.qty,net=gross-roundRate(gross,discountBps),shares=distribute(net,weights),taxes=distribute(roundRate(net,taxBps),weights);totals.forEach((t,i)=>t.total+=shares[i]+taxes[i]);}return totals;}

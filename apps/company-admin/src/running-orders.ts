import type {Order} from '../../../packages/contracts/src/index';
import {guestTable} from '../../../packages/contracts/src/table-occupancy';
import {amount} from './OwnerRecords';

export type Running=Pick<Order,'id'|'mode'|'table'|'created'|'share'>&{paise:number|null;billed:boolean};
export type Floor={
 checked?:string;contact?:string;caughtUp?:boolean;counter_response_at?:string;
 running:Running[];tables:{id:string;name?:string;section:string}[];
 occupied:(string|{liveTables?:{name:string;section:string;paise:number|null;billed:boolean}[]})[];
};
export const price=(n:number|null|undefined)=>Number.isSafeInteger(n)?amount(n).replace(/\.00$/,''):'Unavailable';
export const total=(rows:Running[])=>rows.every(r=>Number.isSafeInteger(r.paise))?price(rows.reduce((s,r)=>s+r.paise!,0)):'Unavailable';
export const duration=(start:string,now:number)=>{
 const minutes=Math.floor((now-Date.parse(start))/60000);
 return minutes>=0?minutes+'m':'Time unavailable';
};
export function runningTables(floor:Floor){
 const prices=floor.occupied.flatMap(item=>typeof item==='string'?[]:item.liveTables??[]);
 return floor.running.filter(o=>o.mode==='Dine-in').map(order=>{
  const table=floor.tables.find(t=>t.id===order.table);
  const name=guestTable(order,table?.name||order.table);
  const section=table?.section||'';
  const matches=prices.filter(p=>p.name===name&&p.section===section);
  // Older counters report the running total via the floor feed only.
  const fresh=floor.checked&&floor.counter_response_at&&Date.parse(floor.checked)-Date.parse(floor.counter_response_at)<30000;
  const fallback=fresh&&matches.length===1&&!matches[0].billed?matches[0].paise:null;
  return {...order,name,section,paise:order.paise??fallback};
 });
}

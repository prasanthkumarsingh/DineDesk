import {it,expect,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {seed} from '../packages/domain/src/seed';
import {applyWaiter} from '../packages/domain/src/waiter';
import {addDraftItem,adjustDraftItem,draftTotal} from '../apps/waiter-app/src/quick-order';
import type {DraftItem} from '../packages/contracts/src/waiter';
import type {MenuItem} from '../packages/contracts/src/index';
const line=(extra:Partial<DraftItem>={}):DraftItem=>({id:'one',menuId:'tea',qty:1,guest:'shared',variant:'Regular',note:'',...extra});
it('rapid additions keep the stable draft line and accumulate quantity',()=>{
 let items:DraftItem[]=[];for(let n=0;n<20;n++)items=addDraftItem(items,line({id:String(n)}));
 expect(items).toEqual([line({id:'0',qty:20})]);
});
it('keeps guest, portion, modifier and preparation note assignments separate',()=>{
 const items=[line(),line({id:'guest1',guest:'Guest 1'}),line({id:'guest2',guest:'Guest 2'}),line({id:'large',variant:'Large'}),line({id:'milk',modifier:'Extra milk'}),line({id:'note',note:'No sugar'})];
 expect(addDraftItem(items,line({id:'new',guest:'Guest 2'}))).toEqual(items.map(i=>i.id==='guest2'?{...i,qty:2}:i));
});
it('removes only the selected unsent line at zero and never mutates its inputs',()=>{
 const items=[line(),line({id:'guest',guest:'Guest 1',qty:2})];
 expect(adjustDraftItem(items,'one',-1)).toEqual([items[1]]);
 expect(items[0].qty).toBe(1);
 expect(adjustDraftItem(items,'guest',1)[1].guest).toBe('Guest 1');
});
it('enforces the per-line quantity limit',()=>{expect(()=>addDraftItem([line({qty:1000})],line())).toThrow(/1000/);expect(adjustDraftItem([line({qty:1000})],'one',1)[0].qty).toBe(1000);});
it('previews current menu prices in integer paise including selected options',()=>{
 const menu:MenuItem[]=[{id:'tea',name:'Tea',price:1001,variants:[{name:'Regular',extra:0},{name:'Large',extra:503}],modifiers:[{name:'Extra milk',extra:107}],category:'Drinks',veg:true,eligible:false,station:'Beverage',icon:'',active:true}];
 expect(draftTotal([line({qty:3,variant:'Large',modifier:'Extra milk'})],menu)).toBe(4833);
});
it('supports native demo opening and KOT submission without a browser crypto global',()=>{
 vi.stubGlobal('crypto',undefined);
 try{
  const initial=seed(),actor={actor:'Meera',permissions:['waiter','serve','kot-send','draft-edit']};
  initial.shifts.push({id:'demo-shift',opened:new Date().toISOString(),opening:0,movements:[],sync:'queued'});
  const joined=applyWaiter(initial,{id:randomUUID(),revision:initial.revision,tenantId:initial.tenantId,outletId:initial.outletId,type:'waiterJoin',payload:{table:'T01',guests:2}},actor,'demo',randomUUID);
  const item=joined.state.menu.find(i=>i.active)!;
  const sent=applyWaiter(joined.state,{id:randomUUID(),revision:joined.state.revision,tenantId:initial.tenantId,outletId:initial.outletId,type:'waiterSubmit',payload:{orderId:joined.result.orderId,items:[line({id:randomUUID(),menuId:item.id,variant:item.variants[0].name})]}},actor,'demo',randomUUID);
  expect(sent.result.orderId).toBe(joined.result.orderId);expect(sent.result.ticketIds).toHaveLength(1);expect(sent.state.jobs).toHaveLength(2);
 }finally{vi.unstubAllGlobals();}
});

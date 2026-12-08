import type {MenuItem} from '../../../packages/contracts/src/index';
import type {DraftItem} from '../../../packages/contracts/src/waiter';

// Merge only identical preparation and guest assignments. Sent lines are never inputs.
export function addDraftItem(items:DraftItem[],line:DraftItem):DraftItem[]{
 const match=items.find(i=>i.menuId===line.menuId&&i.guest===line.guest&&i.variant===line.variant&&i.modifier===line.modifier&&i.note===line.note);
 if(!match)return [...items,line];
 if(match.qty+line.qty>1000)throw Error('Maximum quantity is 1000.');
 return items.map(i=>i.id===match.id?{...i,qty:i.qty+line.qty}:i);
}
export function adjustDraftItem(items:DraftItem[],id:string,delta:number){return items.flatMap(i=>i.id!==id?[i]:i.qty+delta<=0?[]:[{...i,qty:Math.min(1000,i.qty+delta)}]);}
export function draftTotal(items:DraftItem[],menu:MenuItem[]){return items.reduce((total,line)=>{const item=menu.find(i=>i.id===line.menuId);return total+(item?(item.price+(item.variants.find(v=>v.name===line.variant)?.extra||0)+(item.modifiers.find(m=>m.name===line.modifier)?.extra||0))*line.qty:0);},0);}

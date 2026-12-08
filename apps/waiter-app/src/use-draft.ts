import {useCallback,useState,useRef} from 'react';
import {useFocusEffect} from 'expo-router';
import type {DraftItem} from '../../../packages/contracts/src/waiter';
import {draft,saveDraft} from './storage';
import {useWaiter} from './provider';
export function useDraft(orderId:string){
 const m=useWaiter(),[items,setItems]=useState<DraftItem[]>([]),[loaded,setLoaded]=useState(false),tail=useRef<Promise<unknown>>(Promise.resolve());
 useFocusEffect(useCallback(()=>{let live=true;void tail.current.then(()=>draft(m.scope,orderId)).then(v=>{if(live){setItems(v);setLoaded(true);}});return()=>{live=false;};},[m.scope,orderId,m.version]));
 function change(update:(items:DraftItem[])=>DraftItem[]){
  const operation=tail.current.then(async()=>{const next=update(await draft(m.scope,orderId));await saveDraft(m.scope,orderId,next);setItems(next);});
  tail.current=operation.catch(()=>{});return operation;
 }
 async function save(next:DraftItem[]){await change(()=>next);}
 async function reload(){await tail.current;setItems(await draft(m.scope,orderId));}
 async function snapshot(){await tail.current;return draft(m.scope,orderId);}
 return {items,save,change,loaded,reload,snapshot};
}


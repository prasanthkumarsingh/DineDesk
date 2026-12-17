import {useState,type ReactNode} from 'react';
import {ChevronDown,History} from 'lucide-react';
import './owner-records.css';

export function Facts({rows}:{rows:[string,ReactNode][]}){
    return <dl className="or-facts">{rows.map(([key,value])=>
        value!=null&&value!==''&&<div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl>;
}

const currency=new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'});
export const amount=(value:unknown)=>typeof value==='number'?currency.format(value/100):'—';

function Fields({value}:{value:unknown}){
    if(value==null||value==='')return <>—</>;
    if(typeof value==='boolean')return <>{value?'Yes':'No'}</>;
    if(typeof value!=='object')return <>{String(value)}</>;
    const entries=Object.entries(value);
    if(!entries.length)return <>None</>;
    return <dl className="or-fields">{entries.map(([key,child])=><div key={key}>
        <dt>{Array.isArray(value)?'Record '+(Number(key)+1):key.replaceAll('_',' ').replace(/([a-z])([A-Z])/g,'$1 $2')}</dt>
        <dd><Fields value={child}/></dd>
    </div>)}</dl>;
}

export function AuditRecord({title,person,role,date,value,version}:{
    title:string;person:string;role?:string;date:string;value:unknown;version?:number;
}){
    const [open,toggle]=useState(false);
    return <details className="or-audit" onToggle={event=>toggle(event.currentTarget.open)}>
        <summary><History size={18}/><span><b>{title||'Floor change'}</b>
            <small>{person||'Unknown'}{role&&' · '+role}{version!=null&&' · Version '+version}</small></span>
            <time dateTime={date}>{new Date(date).toLocaleString('en-IN')}</time><ChevronDown size={16}/></summary>
        {open&&<Fields value={value}/>}
    </details>;
}

export function Changes({data}:{data?:Record<string,unknown>}){
    return <>
        {(data?.originalAmount!=null||data?.changedAmount!=null)&&<b>{amount(data.originalAmount)} → {amount(data.changedAmount)}</b>}
        {(data?.originalQuantity!=null||data?.changedQuantity!=null||data?.quantity!=null)&&
            <small>Qty {String(data.originalQuantity??'—')} → {String(data.changedQuantity??data.quantity??'—')}</small>}
        <details><summary>Linked audit details</summary><Fields value={data}/></details>
    </>;
}

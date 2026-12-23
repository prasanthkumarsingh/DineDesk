import {useState} from 'react';
import {amount} from './OwnerRecords';
import type {Entry,insights} from './owner-insights';
export type Group={name:string;color:string;value:number;rows:Entry[]};
export const pct=(a:number,b:number)=>b?(a*100/b).toFixed(1)+'%':'—';

export function Hourly({channels}:{channels:ReturnType<typeof insights>['channels']}){
 const [hour,setHour]=useState<number>();
 const max=Math.max(1,...channels.flatMap(c=>c.hours));
 const x=(i:number)=>i*24+4;
 return <div className="hourly">
  <svg viewBox="0 0 560 180" preserveAspectRatio="none" aria-hidden="true">
   {[16,66,116,166].map(y=><path key={y} stroke="#ffffff38" d={'M0 '+y+'h560'}/>)}
   {channels.map(({hours,color},index)=>{
    const path=hours.map((v,i)=>{
     const y=166-150*v/max;
     return i?' C'+(x(i)-12)+' '+(166-150*hours[i-1]/max)+' '+(x(i)-12)+' '+y+' '+x(i)+' '+y:'M4 '+y;
    }).join('');
    return <g key={color}>
     <linearGradient id={'fill'+index} x2="0" y2="1"><stop stopColor={color} stopOpacity=".44"/><stop offset="1" stopColor={color} stopOpacity=".02"/></linearGradient>
     <path d={path+'V166H4Z'} fill={'url(#fill'+index+')'}/>
     <path d={path} fill="none" stroke={color} strokeWidth="3" vectorEffect="non-scaling-stroke"/>
    </g>;
   })}
   {hour!=null&&<path d={'M'+x(hour)+' 0V166'} stroke="white" strokeDasharray="4 4"/>}
  </svg>
  <input aria-label="Inspect sales by local hour" type="range" min="0" max="23" value={hour??12}
   onFocus={()=>setHour(hour??12)} onInput={e=>setHour(+e.currentTarget.value)} onBlur={()=>setHour(undefined)}
   onPointerDown={e=>setHour(Math.round(23*e.nativeEvent.offsetX/e.currentTarget.clientWidth))}/>
  <div>{[0,4,8,12,16,20].map(h=><span key={h}>{h%12||12}{h<12?'am':'pm'}</span>)}</div>
  <footer>{channels.map(c=><span key={c.name}><i style={{background:c.color}}/>{c.name}</span>)}</footer>
  {hour!=null&&<output>{hour%12||12}{hour<12?'am':'pm'} · local time{channels.map(c=><div key={c.name}>{c.name} {amount(c.hours[hour])}</div>)}</output>}
 </div>;
}

export function Breakdown({groups,total,orders=false,open}:{groups:Group[];total:number;orders?:boolean;open:(g:Group)=>void}){
 let start=0;
 return <>
  {total>0&&<div className="mix">
   <svg viewBox="0 0 100 100" aria-hidden="true">
    {groups.map(g=>{
     const size=g.value/total*100,offset=start;
     start+=size;
     return size>0&&<circle key={g.name} cx="50" cy="50" r="41" fill="none" pathLength="100" strokeWidth="16" stroke={g.color}
      strokeDasharray={size+' 100'} transform={'rotate('+offset*3.6+' 50 50)'} onClick={()=>open(g)}/>;
    })}
   </svg>
   <b>{orders?total:amount(total)}</b>
  </div>}
  {groups.map(g=><button className="insight-row" key={g.name} onClick={()=>open(g)}>
   <i style={{background:g.color}}/>{g.name} ↗ <b>{orders?g.value:amount(g.value)}{!orders&&<small>{pct(g.value,total)}</small>}</b>
  </button>)}
 </>;
}

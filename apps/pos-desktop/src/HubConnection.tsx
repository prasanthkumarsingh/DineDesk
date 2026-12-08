import {CloudDelivery} from './CloudDelivery';
import {useEffect,useRef,useState,type ReactNode} from 'react';
type Status={ok:boolean;address:string;version?:string;printing?:string;error?:string};
export function HubConnection({children}:{children:ReactNode}){
 const [status,setStatus]=useState<Status>();const [started,setStarted]=useState(false);const [checking,setChecking]=useState(false);const [details,setDetails]=useState(false);
 const inFlight=useRef(false);
 async function check(){if(inFlight.current)return;inFlight.current=true;setChecking(true);try{
  const next=window.dinedesk?await window.dinedesk.hubStatus():await fetch('/__hub/health',{signal:AbortSignal.timeout(2500)}).then(async r=>{const h=await r.json();if(!r.ok||!h.ok)throw Error('Hub not ready');return {ok:true,address:'Development hub via /__hub',version:h.version,printing:h.printing};});
  setStatus(next);if(next.ok)setStarted(true);
 }catch(error){setStatus({ok:false,address:'http://127.0.0.1:4310',error:String(error)});}finally{inFlight.current=false;setChecking(false);}}
 useEffect(()=>{void check();const timer=setInterval(()=>void check(),3000);return()=>clearInterval(timer);},[]);
 const diagnostics=<section aria-label="Hub diagnostics" className="hub-diagnostics"><h2>Hub diagnostics</h2><p>Status: {status?.ok?'Ready':status?'Unavailable':'Starting'}</p><p>Address: {status?.address||'Checking…'}</p><p>Hub version: {status?.version||'Unknown'}</p><p>Printing: {!status?.ok?'Unknown':status.printing==='physical'?'Physical Printing':status.printing==='simulation'?'Simulation (no paper output)':'Unknown'}</p>{status?.error&&<p role="alert">{status.error}</p>}{/admin-token/.test(status?.error||'')&&/EPERM|EACCES/i.test(status?.error||'')?<p>Sign out of Windows and sign back in, then retry. If access is still denied, ask your administrator to check DineDeskOperators membership.</p>:status?.ok===false&&<p>Check the DineDesk Restaurant Hub service. Local orders can continue when the internet is unavailable if the local hub is connected.</p>}<button disabled={checking} onClick={()=>void check()}>{checking?'Checking…':'Retry connection'}</button></section>;
 if(!started)return <main className="loading"><h1>Starting DineDesk</h1><p>Waiting for the restaurant hub. This can take a moment after Windows starts.</p>{diagnostics}</main>;
 return <><aside className="hub-connection"><button onClick={()=>setDetails(!details)}>{status?.ok?'● Hub connected':'● Hub unavailable'} · Diagnostics</button><span>Printer setup in Settings</span></aside>{details&&<>{diagnostics}<CloudDelivery/></>}{children}</>;
}


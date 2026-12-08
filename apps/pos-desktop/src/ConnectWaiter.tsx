import {ConnectKitchen} from './ConnectKitchen';
import {useEffect,useState} from 'react';
import {Button} from '../../../packages/ui/src/index';
import type {PairingDisplay} from '../../../packages/contracts/src/waiter';
import {waiterPairing,setupWaiterPairing} from './storage';
export function ConnectWaiter(){
 const [data,setData]=useState<PairingDisplay>(),[error,setError]=useState(''),[busy,setBusy]=useState(false),[now,setNow]=useState(Date.now());
 const explain=(e:unknown)=>{const message=e instanceof Error?e.message:'Unable to reach the hub';setError(message.includes('not found')||message.includes('404')?'The hub is running an older version. Restart pnpm hub and reopen this page.':message);};
 async function check(){setBusy(true);setError('');try{setData(await waiterPairing());}catch(e){explain(e);}finally{setBusy(false);}}
 useEffect(()=>{void check();const timer=setInterval(()=>setNow(Date.now()),1000);return()=>clearInterval(timer);},[]);
 const seconds=Math.max(0,Math.ceil(((data?.expiresAt||0)-now)/1000));
 async function create(){setBusy(true);setError('');try{const status=await waiterPairing();if(!status.ready){if(!status.setupSupported)throw Error(status.message||'Restart the hub to enable local setup.');await setupWaiterPairing();}setData(await waiterPairing(true));setNow(Date.now());}catch(e){explain(e);}finally{setBusy(false);}}
 return <div className="panel padded form-stack" style={{maxWidth:660}}><ConnectKitchen/><h2>Connect waiter</h2><p>1. Connect the phone and this computer to the restaurant Wi-Fi.</p><p>2. Tap <b>Scan POS QR</b> in the updated waiter app and scan the code below.</p><p>3. Sign in with your staff PIN. Your restaurant menu loads automatically.</p>{data?.image&&seconds>0?<><img src={data.image} alt="Single-use waiter pairing QR" width={512} height={512} style={{maxWidth:'100%',height:'auto',objectFit:'contain',background:'white'}}/><strong>{data.outlet} - Expires in {seconds}s</strong></>:data?.image?<p role="status">QR expired. Create a new one below.</p>:<p className="muted">{data?.message||'Check the hub connection to continue.'}</p>}{error&&<p role="alert" style={{color:'#b42318'}}>{error}</p>}<Button disabled={busy} onClick={()=>void create()}>{busy?'Preparing secure connection...':data?.image?'Create new QR':data?.ready?'Show pairing QR':'Set up & show QR'}</Button><Button disabled={busy} onClick={()=>void check()}>Check connection again</Button>{data?.address&&<small className="muted">POS connection: {data.address}</small>}<small className="muted">First-time setup creates a local HTTPS identity. Scan only the QR displayed by your POS. Windows may ask to allow the hub on Private networks; keep the firewall enabled. Each QR pairs one device and expires after two minutes.</small></div>;
}

import {useState} from 'react';
import {Text,View} from 'react-native';
import {Button,Card,Connection,Screen} from '../src/components';
import {useWaiter} from '../src/provider';
import {update,queue,type QueueEntry} from '../src/storage';
import {reconcile,withSyncLock} from '../src/sync';
import {styles as s} from '../src/tokens';
export default function Sync(){const m=useWaiter(),[error,setError]=useState(''),[working,setWorking]=useState(false);
 async function act(selected:QueueEntry,cancel:boolean){if(!m.api||working)return;setWorking(true);setError('');try{await withSyncLock(async()=>{
  const e=(await queue(m.scope)).find(e=>e.id===selected.id);if(!e||['accepted','cancelled'].includes(e.status))return;
  // An uncertain POST cannot be cancelled until a reachable hub confirms no acceptance.
  const prior=e.attempted?await m.api!.result(e.id):undefined;
  if(prior){e.status='accepted';e.result=prior;await update(e);}
  else if(cancel){const cancelled=e.attempted?await m.api!.cancel(e.id):{status:'cancelled' as const};e.status=cancelled.status;if(cancelled.status==='accepted')e.result=cancelled.result;e.error=undefined;await update(e);}
  else {const s=await m.api!.state();if(e.command.payload.orderId&&!s.orders.some(o=>o.id===e.command.payload.orderId))throw new Error('Original session closed. Cancel and create a new draft after checking with staff.');e.command.revision=s.revision;e.status='pending';await update(e);await reconcile(e,m.api!);}
  });await m.refresh();
 }catch(e){setError(e instanceof Error?e.message:'Connection failed');}finally{setWorking(false);}}
 return <><Connection/><Screen title="Connection & sync"><Card><Text style={s.heading}>{m.reachable?'Restaurant hub reachable':'Restaurant hub unreachable'}</Text><Text style={s.text}>Internet: {m.internet===null?'unknown':m.internet?'available':'unavailable'}</Text><Text style={s.muted}>LAN ordering works without internet when the hub is reachable. Drafts and queued commands persist in SQLite. Reconciliation runs while this app is active.</Text></Card><Button title="Retry connection & pending commands" disabled={working} onPress={()=>void m.refresh()}/>{m.entries.map(e=><Card key={e.id} unsent={!['accepted','cancelled'].includes(e.status)}><Text style={s.heading}>{e.command.type.replace('waiter','')} • {e.status}</Text><Text style={s.text}>{e.status==='accepted'?'Accepted by branch':e.status==='cancelled'?'Cancelled before acceptance':e.attempted?'Checking delivery - branch may have accepted this request':'Draft - not sent'}</Text><Text selectable style={s.muted}>Command {e.id}</Text><Text style={s.muted}>Original session: {e.command.payload.orderId||e.command.payload.table}</Text>{e.command.payload.items?.map(i=><Text key={i.id} style={s.text}>{i.qty} × {m.state?.menu.find(m=>m.id===i.menuId)?.name||i.menuId} • {i.guest} • {i.variant} {i.modifier} {i.note}</Text>)}{e.error&&<Text style={s.error}>{e.error}</Text>}{!['accepted','cancelled'].includes(e.status)&&<View style={{gap:8}}>{e.status==='review'&&<><Text style={s.muted}>Check these items, their guests, current menu availability and original session. This explicit retry approves the latest restaurant revision.</Text><Button title="Reviewed • revalidate & retry original command" disabled={working||!m.reachable} onPress={()=>void act(e,false)}/></>}<Button title="Cancel unaccepted command" secondary disabled={working||(e.attempted&&!m.reachable)} onPress={()=>void act(e,true)}/></View>}</Card>)}{!!error&&<Text style={s.error}>{error}</Text>}<Text style={s.muted}>A previously accepted command is queried before every retry. Accepted KOTs remain in History even when a printer fails.</Text></Screen></>;}


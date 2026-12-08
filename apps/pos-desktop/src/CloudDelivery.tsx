import {useEffect,useState} from 'react';
import {staffControl} from './storage';
export function SyncBadge(){const [s,set]=useState<any>();useEffect(()=>{const poll=()=>void staffControl('/v1/sync/status').then(set).catch(()=>set(undefined));poll();const timer=setInterval(poll,5000);return()=>clearInterval(timer);},[]);return <span>{!s?'Cloud status unknown':!s.confirmed?'Cloud: branch unconfirmed':`${s.pending} pending · ${s.invalid} need repair · ${s.cloudReachable?'cloud reachable':'cloud offline'}`}</span>;}
export function CloudDelivery(){
 const [s,set]=useState<any>();
 useEffect(()=>{const poll=()=>void staffControl('/v1/sync/status').then(set).catch(()=>set(undefined));poll();const timer=setInterval(poll,5000);return()=>clearInterval(timer);},[]);
 return <section aria-label="Cloud delivery diagnostics"><h2>Cloud reporting delivery</h2><p>Cloud: {!s?'Unknown':!s.confirmed?'Branch not confirmed':s.cloudReachable?'Reachable':'Unreachable or not contacted'}</p><p>Pending records: {s?.pending??'Unknown'} · Records requiring repair: {s?.invalid??'Unknown'} · Backfill: {s?.backfillComplete?'Complete':'Pending'}</p><p>Oldest pending change: {s?.oldestPending||'None'} · Last successful upload: {s?.lastSuccessfulUpload||'Never'}</p>{s?.error&&<p role="alert">{s.error}</p>}{s?.issues?.map((i:any)=><p key={i.kind+":"+i.id+":"+i.version} role="alert">{i.kind} {i.id} version {i.version}: {i.error}. Retain this record and ask DineDesk support to reconcile its version chain before repair.</p>)}</section>;
}


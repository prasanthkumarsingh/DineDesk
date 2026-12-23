import {Dialog} from './ui';
import {useEffect,useState} from 'react';
import type {SupabaseClient} from '@supabase/supabase-js';

const flag='dd.owner.lock',delay='dd.owner.delay';
const owner=import.meta.env.MODE==='owner';
export const lockedDevice=owner&&localStorage.getItem(flag)==='on';
const base=import.meta.env.VITE_SUPABASE_URL;
const key=import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
const label=/iPhone/.test(navigator.userAgent)?'Enable Face ID for DineDesk Owner?':'Enable biometric unlock?';

// Locked installations never hydrate a bearer token from disk, even on a fresh launch.
export function useOwnerLock(active:boolean){
 useEffect(()=>{
  if(!owner)return;
  let hidden=0,timer=0;
  function changed(e:StorageEvent){if(e.key===flag||e.key===null)location.reload()}
  function expire(){
   if(hidden)location.reload();
  }
  function visibility(){
   clearTimeout(timer);
   const value=Number(localStorage.getItem(delay)||1);
   const ms=([0,1,5,15].includes(value)?value:1)*60000;
   if(document.hidden){
    hidden=Date.now();
    document.documentElement.style.visibility='hidden';
    timer=window.setTimeout(expire,ms);
   }else if(hidden&&Date.now()-hidden>=ms)expire();
   else {hidden=0;document.documentElement.style.visibility=''}
  }
  function restored(e:PageTransitionEvent){if(e.persisted)location.reload()}
  addEventListener('storage',changed);
  if(lockedDevice&&active){
   document.addEventListener('visibilitychange',visibility);
   addEventListener('pageshow',restored);
   visibility();
  }
  return ()=>{
   removeEventListener('storage',changed);
   document.removeEventListener('visibilitychange',visibility);
   removeEventListener('pageshow',restored);
   clearTimeout(timer);
   document.documentElement.style.visibility='';
  };
 },[active]);
}

// Match Supabase Auth's passkey challenges without upgrading the shared POS SDK.
async function ceremony(token?:string){
 const path=token?'registration':'authentication';
 async function request(endpoint:string,body:object){
  const response=await fetch(base+'/auth/v1/passkeys/'+path+'/'+endpoint,{
   method:'POST',cache:'no-store',headers:{apikey:key,'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},
   body:JSON.stringify(body)
  });
  if(!response.ok)throw Error('Passkey service unavailable');
  return response.json();
 }
 const {options,challenge_id}=await request('options',{});
 if(!challenge_id||!options)throw Error('Missing challenge');
 let credential:Credential|null;
 if(token){
  const publicKey=PublicKeyCredential.parseCreationOptionsFromJSON(options);
  publicKey.authenticatorSelection={...publicKey.authenticatorSelection,authenticatorAttachment:'platform',residentKey:'required',userVerification:'required'};
  credential=await navigator.credentials.create({publicKey});
 }else{
  const publicKey=PublicKeyCredential.parseRequestOptionsFromJSON(options);
  publicKey.userVerification='required';
  credential=await navigator.credentials.get({publicKey});
 }
 if(!(credential instanceof PublicKeyCredential))throw Error('Cancelled');
 return request('verify',{challenge_id,credential:credential.toJSON()});
}

export function Unlock({db}:{db:SupabaseClient}){
 const [error,message]=useState(''),[busy,setBusy]=useState(false);
 async function unlock(){
  setBusy(true);
  try{
   const session=await ceremony();
   if(!session.access_token||!session.refresh_token)throw Error();
   const result=await db.auth.setSession(session);
   if(result.error||!result.data.session)throw Error();
  }catch{message('Still locked. Retry your passkey or sign in with your password.')}
  finally{setBusy(false)}
 }
 return <section className="owner-card"><button className="primary" disabled={busy} onClick={unlock}>Unlock with passkey</button><p role="status">{error}</p></section>;
}
export function Security({db,user}:{db:SupabaseClient;user:string}){
 const [available,enable]=useState(false),[error,message]=useState(''),[busy,setBusy]=useState(false);
 const dismissed='owner.offer.'+user;
 const [offer,setOffer]=useState(!localStorage.getItem(dismissed));
 useEffect(()=>{
  if(!owner||!window.PublicKeyCredential||!('parseCreationOptionsFromJSON' in PublicKeyCredential)||!('parseRequestOptionsFromJSON' in PublicKeyCredential))return;
  void PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable().then(async ok=>{
   if(!ok)return;
   const session=(await db.auth.getSession()).data.session;
   if(!session||session.user.id!==user)return;
   const res=await fetch(base+'/auth/v1/passkeys',{headers:{apikey:key,Authorization:'Bearer '+session.access_token},cache:'no-store'});
   enable(res.ok&&res.headers.get('content-type')?.includes('application/json')===true);
  }).catch(()=>enable(false));
 },[db,user]);
 async function toggle(){
  setBusy(true);
  try{
   if(!lockedDevice){
    const session=(await db.auth.getSession()).data.session;
    if(!session||session.user.id!==user)throw Error();
    await ceremony(session.access_token);
   }
   const result=await db.auth.signOut({scope:'local'});
   if(result.error)throw result.error;
   localStorage.setItem(flag,lockedDevice?'off':'on');
   location.reload();
  }catch{message('Security setting unchanged. Verification was cancelled or unavailable.')}
  finally{setBusy(false)}
 }
 function later(){localStorage.setItem(dismissed,'1');setOffer(false)}
 return <details>
  {available&&offer&&!lockedDevice&&<Dialog open title={label} onClose={later}>
   <p>Unlock this app with a device passkey or your password. Setup signs you out once. Your device handles biometric verification.</p>
   <button className="primary" disabled={busy} onClick={toggle}>Enable app lock</button> <button onClick={later}>Later</button>
   {error&&<p role="alert">{error}</p>}
  </Dialog>}
  <summary>Security settings</summary>
  {lockedDevice&&<label>Lock after backgrounding<select defaultValue={localStorage.getItem(delay)||'1'} onChange={e=>localStorage.setItem(delay,e.target.value)}>
   {[0,1,5,15].map(v=><option key={v} value={v}>{v?v+' min':'Immediately'}</option>)}</select></label>}
  {available||lockedDevice?<><p>Uses a verified device passkey or PIN. Changing this setting signs you out on this device.</p>
   <button disabled={busy} onClick={toggle}>{lockedDevice?'Disable app lock':label}</button>

  </>:<p>Passkeys unavailable. Standard sign-in is active.</p>}
  {error&&<p role="alert">{error}</p>}
 </details>;
}

import {useEffect, useRef, useState, type FormEvent} from 'react';
import type {PosActivationRequest, PosActivationStatus, PosPreview} from '../../../packages/contracts/src/pos-activation';
import {browserActivation} from './storage';
import {Button} from '../../../packages/ui/src/index';

export function usePosActivation() {
 const [status, setStatus] = useState<PosActivationStatus>();
 async function refresh() {

  try {
   const result = await (window.dinedesk ? window.dinedesk.activation() : browserActivation());
   if ('state' in result) setStatus(result);
  } catch {
   setStatus(old=>old?.state==='activated'?old:{state:'unavailable'});
  }
 }
 useEffect(() => {
  void refresh();
  const timer=setInterval(()=>void refresh(),3000);
  window.addEventListener('focus',refresh);
  return ()=>{clearInterval(timer);window.removeEventListener('focus',refresh);};
 }, []);
 return {status, refresh};
}

export function ActivationPanel({status, refresh, settings = false}: {
 status?: PosActivationStatus; refresh: () => Promise<void>; settings?: boolean;
}) {
 const [code, setCode] = useState('');
 const [preview, setPreview] = useState<PosPreview>();
 const [busy, setBusy] = useState(false);
 const [error, setError] = useState('');
 const locked = useRef(false);
 const run = async (input: PosActivationRequest) => {
  if (locked.current) return;
  locked.current = true;
  setBusy(true);
  setError('');
  try {
   const result = await window.dinedesk!.activation(input);
   if ('state' in result) {
    setCode('');
    setPreview(undefined);
   } else {
    setPreview(result);
   }
  } catch (err) {
   setError(err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : 'Unable to complete POS setup.');
   if (input.action !== 'preview') {
    setCode('');
    setPreview(undefined);
   }
  } finally {
   await refresh();
   setBusy(false);
   locked.current = false;
  }
 };
 function submit(event: FormEvent<HTMLFormElement>) {
  event.preventDefault();
  void run({action: 'preview', code: code.trim().toLowerCase()});
 }
 if (!status || !window.dinedesk) return null;
 if (status.state === 'activated') return <section className={settings ? 'panel padded' : undefined}
  aria-label={settings ? 'Branch activation' : undefined}>
  {settings && <h3>Branch activation</h3>}
  <p>Activated for <strong>{status.binding.restaurantName} / {status.binding.branchName}</strong></p>
 </section>;
 if (status.state === 'unavailable') return <p>Unable to load activation status.{' '}
  <button type="button" onClick={() => void refresh()}>Retry status</button></p>;
 if (status.state === 'review') return <p>Existing local data &mdash; setup review required.</p>;
 if (status.state === 'device_conflict') return <p role="alert">
  This POS identity belongs to another Windows installation. Contact DineDesk for assisted recovery.
 </p>;
 return <section className={settings ? 'panel padded form-stack' : 'form-stack'}>
  {status.state === 'pending' ? <>
   <p>Activation is pending. Reconnect to the internet and resume on this PC.</p>
   <Button type="button" disabled={busy} onClick={() => void run({action: 'resume'})}>Resume activation</Button>
  </> : preview ? <>
   <p>Activate this PC for <strong>{preview.restaurantName} / {preview.branchName}</strong>?</p>
   <p>Code expires {new Date(preview.expiresAt).toLocaleString()}.</p>
   <Button type="button" disabled={busy} onClick={() => void run({
    action: 'confirm', code: code.trim().toLowerCase(), restaurantId: preview.restaurantId, branchId: preview.branchId,
   })}>Activate this PC</Button>
   <Button type="button" variant="secondary" disabled={busy} onClick={() => {
    setCode(''); setPreview(undefined); setError('');
   }}>Cancel</Button>
  </> : <form className="form-stack" onSubmit={submit}>
   <label>Enter setup code <input value={code} onChange={event => setCode(event.target.value)}
    autoComplete="off" spellCheck={false} required disabled={busy} maxLength={80}/></label>
   <Button type="submit" disabled={busy}>Preview branch</Button>
  </form>}
  {busy && <p role="status">Working on POS setup...</p>}
  {error && <p role="alert" className="error">{error}</p>}
 </section>;
}

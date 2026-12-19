import {DietMark} from '../../../packages/ui/src/DietMark';
import {AuditRecord,Changes,Facts} from './OwnerRecords';
import {BusinessDelivery} from './BusinessDelivery';
import {BranchBusinessSettings} from './BranchBusinessSettings';
import {actionLabels,roleTemplate,operationActions,allActions} from '../../../packages/contracts/src/branch-config';
import {useEffect,useState,useRef} from 'react';
import {UserPlus,RefreshCw,KeyRound} from 'lucide-react';
import type {SupabaseClient} from '@supabase/supabase-js';

const actions=actionLabels;
const counterSettingsKey=(value:any)=>JSON.stringify(value?{settings:value.settings,menu:value.menu,availability:value.availability}:null);
type Person={id:string;name:string;role:'Manager'|'Cashier'|'Waiter';active:boolean;assigned?:boolean;credential?:{salt:string;hash:string};permissions:Record<string,{mode:string;bps?:number;paise?:number}>};
const defaults=(role:string,key:string)=>roleTemplate(role)[key].mode;
export type OwnerSection = 'menu' | 'floor' | 'staff' | 'settings' | 'activity' | 'pos';
export function StaffPermissions({db,restaurant,section,ownerId}:{db:SupabaseClient;restaurant:{id:string;name:string;branches:{id:string;name:string}[]};section:OwnerSection;ownerId?:string}){
 const [selectedBranch,setBranch]=useState('');
 const branch=restaurant.branches.find(b=>b.id===selectedBranch)?.id||'';
 return <><div className="owner-branch-bar"><label>Branch <select value={branch} onChange={e=>setBranch(e.target.value)}>
  <option value="">Select a branch</option>
  {restaurant.branches.map(b=><option key={b.id} value={b.id}>{restaurant.name} / {b.name}</option>)}
 </select></label></div>
 {branch?<BranchWorkspace key={branch} db={db} branch={branch} label={restaurant.name+' / '+restaurant.branches.find(b=>b.id===branch)?.name} section={section} restaurant={restaurant} ownerId={ownerId}/>:<p className="owner-card">Choose a branch to manage its settings.</p>}</>;
}
function BranchWorkspace({db,branch,label,section,restaurant,ownerId}:{db:SupabaseClient;branch:string;label:string;section:OwnerSection;restaurant:{id:string;branches:{id:string;name:string}[]};ownerId?:string}){
 const [scope,setScope]=useState<{person:Person;action:'remove'|'disable'}>();
 const [auditError,setAuditError]=useState(''),[floorAudit,setFloorAudit]=useState<any[]>([]);
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[ownerCode,setOwnerCode]=useState('');
 const editor=useRef<HTMLInputElement>(null);
 const [posCode,setPosCode]=useState<string>(),[posCodeError,setPosCodeError]=useState(false);
 useEffect(()=>{
  if(section!=='pos')return;
  let current=true;
  void Promise.resolve(db.rpc('owner_pos_branch_code',{target_branch:branch})).then(({data,error})=>{
   if(current){setPosCode(typeof data==='string'?data:undefined);setPosCodeError(!!error||!data);}
  }).catch(()=>{if(current)setPosCodeError(true);});
  return()=>{current=false;};
 },[db,branch,section]);
 async function run(work:()=>Promise<void>){
  setBusy(true);setError('');setMessage('');
  try{await work();}catch(e){setError(e && typeof e==='object' && 'message' in e ? String(e.message) : String(e));}finally{setBusy(false);}
 }
 const [loadedBranch,setLoadedBranch]=useState(''),[settingsRefresh,setSettingsRefresh]=useState(0);
 const [business,setBusiness]=useState<any>(),[actual,setActual]=useState<any>(),[remoteVersion,setRemoteVersion]=useState(0),[deliveryError,setDeliveryError]=useState('');
 const [active,setActive]=useState(false),[staff,setStaff]=useState<Person[]>([]),[version,setVersion]=useState(0),[applied,setApplied]=useState<number>(),[contact,setContact]=useState<string>(),[editing,setEditing]=useState<Person>(),[message,setMessage]=useState(''),[history,setHistory]=useState<any[]>([]),[events,setEvents]=useState<any[]>([]),[employee,setEmployee]=useState(''),[action,setAction]=useState(''),[date,setDate]=useState(''),[pin,setPin]=useState('');
 async function effectiveConfiguration(appliedConfiguration:any){
  if(appliedConfiguration)return {configuration:appliedConfiguration};
  // A counter can deliver reporting records before an owner adopts a policy.
  const {data,error}=await db.from('branch_business_records').select('body,received_at')
   .eq('branch_id',branch).eq('kind','configuration').eq('entity_id','current').maybeSingle();
  if(error||!data?.body)return {};
  const body=data.body;
  return {configuration:{settings:body.settings,menu:body.menu,tables:body.tables,
   availability:body.availability?.map((row:{menu_item_id:string;channel:string;is_enabled:boolean})=>({menuId:row.menu_item_id,channel:row.channel,enabled:row.is_enabled}))},
   receivedAt:data.received_at};
 }
 useEffect(()=>{
  let alive=true,fetching=false;
  const refresh=async()=>{
   if(fetching)return;
   fetching=true;
   try{
    const {data,error}=await db.from('owner_branch_policy').select('version,active,applied_version,last_contact,last_error,applied_configuration').eq('branch_id',branch).maybeSingle();
    if(error||!alive)return;
    const received=await effectiveConfiguration(data?.applied_configuration);
    if(!alive)return;
    setActual(received.configuration);setContact(data?.last_contact||received.receivedAt);
    if(data){setActive(data.active);setRemoteVersion(data.version);setApplied(data.applied_version);setDeliveryError(data.last_error||'');}
   }finally{fetching=false;}
  };
  const timer=setInterval(()=>void refresh().catch(()=>{}),5000);
  return()=>{alive=false;clearInterval(timer);};
 },[branch,db]);
 async function load(){
  const {data,error}=await db.from('owner_branch_policy').select('*').eq('branch_id',branch)
   .abortSignal(AbortSignal.timeout(10000)).maybeSingle();
  if(error)throw Error(error.message);
  setBusiness(data?.policy?.business);
  const received=await effectiveConfiguration(data?.applied_configuration);
  setActual(received.configuration);
  setRemoteVersion(data?.version||0);
  setDeliveryError(data?.last_error||'');
  setActive(data?.active||false);
  setStaff((data?.policy?.staff||[]).map((person:Person)=>({
   ...person,
   permissions:{
    ...(data?.policy?.branchId?Object.fromEntries(allActions.map(action=>[action,{mode:'blocked'}])):roleTemplate(person.role)),
    ...person.permissions,
   },
  })));
  setVersion(data?.version||0);
  setApplied(data?.applied_version);
  setContact(data?.last_contact||received.receivedAt);
  setLoadedBranch(branch);
 }
 async function loadActivity(){
  const [eventResult,historyResult,floorResult]=await Promise.all([
   db.from('owner_branch_events').select('*').eq('branch_id',branch).order('received_at',{ascending:false}).limit(1000).abortSignal(AbortSignal.timeout(10000)),
   db.from('owner_policy_history').select('*').eq('branch_id',branch).order('occurred_at',{ascending:false}).limit(100).abortSignal(AbortSignal.timeout(10000)),
   db.rpc('read_branch_floor_audit',{target_restaurant:restaurant.id,target_branch:branch}),
  ]);
  setEvents(eventResult.data||[]);
  setHistory(historyResult.data||[]);
  setFloorAudit(floorResult.data||[]);
  const problem=eventResult.error?.message||historyResult.error?.message||floorResult.error?.message;
  if(problem)throw Error(problem);
  setAuditError('');
 }
 useEffect(()=>{if(section==='activity')void loadActivity().catch(e=>setAuditError(e instanceof Error?e.message:String(e)));},[section,branch]);
 useEffect(()=>{if(editing){editor.current?.focus();editor.current?.scrollIntoView({block:'nearest'});}},[editing?.id]);
 useEffect(()=>{void run(load);},[branch]);
 async function save(next:Person[],configuration=business){const {error}=await db.rpc('owner_save_branch_policy',{target_branch:branch,expected_version:version,new_policy:{staff:next,...(configuration?{business:configuration}:{})}});if(error)throw Error(error.message);setEditing(undefined);setPin('');setMessage(active?'Changes saved.':'Draft saved. Review the roles below and adopt the policy to send staff accounts to the POS.');await load();}
 async function saveAssignments(next:Person[]){
  const result=await db.rpc('owner_save_staff_assignments',{
   target_restaurant:restaurant.id,changes:[{branch,version,staff:next}],
  });
  if(result.error)throw Error(result.error.message);
  setEditing(undefined);setPin('');setScope(undefined);
  setMessage(active?'Changes saved.':'Draft saved. Review the roles below and adopt the policy to send staff accounts to the POS.');
  await load();
 }
 async function submit(){
  if(!editing)return;
  const person={...editing,name:editing.name.trim()},owner=person.id.startsWith('pos-owner:');
  if(!person.name)throw Error('Enter a name.');
  let derive: ((salt:string)=>Promise<string>)|undefined;
  if(pin){
   if(!/^\d{4,12}$/.test(pin))throw Error('Use a personal PIN of 4 to 12 digits');
   const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(pin),'PBKDF2',false,['deriveBits']);
   const hex=(bytes:Uint8Array)=>Array.from(bytes,byte=>byte.toString(16).padStart(2,'0')).join('');
   derive=async salt=>hex(new Uint8Array(await crypto.subtle.deriveBits({
    name:'PBKDF2',salt:Uint8Array.from(salt.match(/../g)!,byte=>parseInt(byte,16)),iterations:210000,hash:'SHA-256',
   },key,256)));
   const salt=hex(crypto.getRandomValues(new Uint8Array(16)));
   person.credential={salt,hash:await derive(salt)};
  }
  if(!person.credential&&!staff.some(row=>row.id===person.id))throw Error('Set a personal PIN.');
  if(owner&&derive){
   for(const row of staff){
    if(row.id!==person.id&&row.id.startsWith('pos-owner:')&&row.credential&&await derive(row.credential.salt)===row.credential.hash)
     throw Error('Choose a different personal PIN for this branch.');
   }
  }
  await saveAssignments([...staff.filter(row=>row.id!==person.id),person]);
 }
 const existing=staff.some(person=>person.id===editing?.id);
 const status=version?(!active?'Draft':applied===(remoteVersion||version)?'Applied on POS':'Waiting for POS'):'No staff policy yet';
 return <>
 <div className="owner-feedback" aria-live="polite">{error&&<p className="error-box" role="alert">{error}</p>}{message&&<p className="owner-notice" role="status">{message}</p>}</div>
 <section className="owner-card" hidden={section!=='staff'}>
  <div className="owner-card-heading"><p>Create sign-in accounts and manage access for {label}.</p>
   <div className="owner-actions"><button disabled={busy} onClick={()=>void run(async()=>{await load();setMessage('Branch data refreshed.');})}><RefreshCw size={16}/>{busy?'Working...':'Refresh'}</button>
    <button className="primary" disabled={busy||loadedBranch!==branch} onClick={()=>{setError('');setMessage('');setEditing({id:crypto.randomUUID(),name:'',role:'Cashier',active:true,permissions:roleTemplate('Cashier')});setPin('');}}><UserPlus size={17}/>Add staff</button></div>
  </div>
  {ownerId&&loadedBranch===branch&&<button disabled={busy} onClick={()=>{const id='pos-owner:'+ownerId;setScope(undefined);setPin('');setEditing(staff.find(person=>person.id===id)||{id,name:'',role:'Cashier',active:true,permissions:roleTemplate('Cashier')});}}>Set up my personal POS PIN</button>}
  <h2>{label}</h2>
  <div className="owner-policy"><strong>{busy&&loadedBranch!==branch?'Loading policy...':loadedBranch!==branch?'Policy unavailable':status}</strong>{deliveryError&&<p>{deliveryError}</p>}<p>Last policy contact: {contact?new Date(contact).toLocaleString('en-IN'):'No contact recorded'}</p>
  {loadedBranch===branch&&!active&&version>0&&<>
   <p>These accounts are still drafts. Review the staff and permissions below. Adopting this policy replaces existing branch sign-in rules and sends the accounts to the POS.</p>
   <button className="primary" disabled={busy||remoteVersion>version} onClick={()=>void run(async()=>{const {error}=await db.rpc('owner_activate_staff_policy',{target_branch:branch,expected_version:version});if(error)throw Error(error.message);await load();setMessage('Policy adopted.');})}>Adopt reviewed owner policy at this branch</button>{remoteVersion>version&&<p>Refresh to review the latest changes before adopting.</p>}</>}</div>
  <Facts rows={[['Staff accounts',staff.length],['Enabled',staff.filter(p=>p.active&&p.assigned!==false).length],['Disabled',staff.filter(p=>!p.active&&p.assigned!==false).length],['Removed',staff.filter(p=>p.assigned===false).length]]}/>
  <div className="cloud-table-wrap or-staff"><table><thead><tr><th>Staff name</th><th>Role</th><th>Status</th><th>Actions</th></tr></thead><tbody>{staff.map(p=><tr key={p.id}><td data-label="Name"><span className="or-person"><i aria-hidden="true">{p.name.slice(0,1)}</i>{p.name}</span></td><td data-label="Role">{p.role}</td><td data-label="Status"><span className="or-pill" data-tone={p.assigned===false||!p.active?'off':active&&remoteVersion<=version&&applied===version?'ok':'wait'}>{p.assigned===false?'Removed from branch':p.active?(!active?'Draft - not sent to POS':remoteVersion>version?'Refresh to view changes':applied===version?'Active':'Pending POS sync'):'Disabled'}</span></td><td data-label="Actions"><div className="owner-actions"><button disabled={busy||(p.id.startsWith('pos-owner:')&&p.id!=='pos-owner:'+ownerId)} onClick={()=>{setError('');setEditing(structuredClone(p));setPin('');}}>Edit / reset PIN</button>{!p.active&&(!p.id.startsWith('pos-owner:')||p.id==='pos-owner:'+ownerId)&&<button disabled={busy} onClick={()=>void run(()=>save(staff.map(s=>s.id===p.id?{...s,assigned:true,active:true}:s)))}>{p.assigned===false?'Restore branch access':'Enable at this branch'}</button>}
 {p.assigned!==false&&<button disabled={busy} onClick={()=>setScope({person:p,action:'remove'})}>Remove from branch</button>}
 <button disabled={busy||!p.active} onClick={()=>setScope({person:p,action:'disable'})}>Disable at this branch</button></div></td></tr>)}</tbody></table></div>
 {loadedBranch===branch&&!staff.length&&<p className="owner-empty">No staff accounts yet. Add a cashier with a personal PIN to get started.</p>}
 {scope&&<div className="owner-editor">
  <p>{scope.action==='remove'?'Remove '+scope.person.name+' from '+label+'? Their other branches keep their access.':'Disable '+scope.person.name+' at '+label+'?'}</p>
  <p>Order and shift history stays with the same account. The counter enforces the change after applying the updated policy.</p>
  <button disabled={busy} onClick={()=>void run(()=>saveAssignments(staff.map(row=>row.id===scope.person.id?{...row,active:false,...(scope.action==='remove'?{assigned:false}:{})}:row)))}>Confirm {scope.action}</button>
  <button disabled={busy} onClick={()=>setScope(undefined)}>Cancel</button>
 </div>}
 {editing&&<form className="owner-editor" onSubmit={e=>{e.preventDefault();void run(submit);}}><fieldset disabled={busy}><h3>{editing.id.startsWith('pos-owner:')?'Personal owner POS PIN':existing?'Edit staff account':'Add staff account'}</h3>
 <div className="owner-form-grid"><label>Name <input ref={editor} name="staffName" required maxLength={120} value={editing.name} onChange={e=>setEditing({...editing,name:e.target.value})}/></label>
 <label>{existing?'New PIN (optional)':'Personal PIN'}<input name="staffPin" required={!existing} type="password" inputMode="numeric" pattern="[0-9]{4,12}" title="Use 4 to 12 digits" autoComplete="new-password" value={pin} onChange={e=>setPin(e.target.value)}/>{existing&&<small>Leave blank to keep the current PIN.</small>}</label>
 <label>Role template <select value={editing.role} onChange={e=>setEditing({...editing,role:e.target.value as Person['role'],permissions:roleTemplate(e.target.value)})}>{['Manager','Cashier','Waiter'].map(r=><option key={r}>{r}</option>)}</select></label><p>{editing.role==='Waiter'?'Take orders, correct unsent drafts, send incremental KOTs and request corrections.':editing.role==='Cashier'?'Bill, split bills, collect payments and declare shift cash.':'Manage tables and orders and operate shifts at this branch.'}</p></div><details className="owner-permissions"><summary>Customize permissions</summary><div className="owner-form-grid">
 {Object.entries(actions).filter(([k])=>k!=='staff').map(([key,label])=>{const grant=editing.permissions[key]||{mode:defaults(editing.role,key)};return <label key={key}>{label}<select value={grant.mode} onChange={e=>setEditing({...editing,permissions:{...editing.permissions,[key]:{...grant,mode:e.target.value}}})}><option value="blocked">Blocked</option>{!operationActions.includes(key as never)&&<option value="approval">Requires approval</option>}<option value="allowed">Allowed within limits</option></select>{key==='discount'&&grant.mode==='allowed'&&<><span>Maximum percent (optional)</span><input type="number" min="0" max="100" step="0.01" value={grant.bps===undefined?'':grant.bps/100} onChange={e=>setEditing({...editing,permissions:{...editing.permissions,[key]:{...grant,bps:e.target.value===''?undefined:Math.round(Number(e.target.value)*100)}}})}/><span>Maximum rupees (optional; lower limit wins)</span><input type="number" min="0" step="0.01" value={grant.paise===undefined?'':grant.paise/100} onChange={e=>setEditing({...editing,permissions:{...editing.permissions,[key]:{...grant,paise:e.target.value===''?undefined:Math.round(Number(e.target.value)*100)}}})}/></>}</label>;})}
 </div></details>{error&&<p className="error-box">{error}</p>}<div className="owner-actions"><button className="primary" type="submit">{busy?'Saving...':'Save staff account'}</button><button type="button" onClick={()=>{setEditing(undefined);setPin('');setError('');}}>Cancel</button></div></fieldset></form>}
 </section>
 <section className="owner-card owner-settings" hidden={section!=='settings'&&section!=='menu'}>
 {loadedBranch===branch&&<>
 <p role="status">{deliveryError?'Counter rejected configuration. '+deliveryError:!active&&remoteVersion>0?'Policy saved as a draft. Adopt it in Staff before sending it to the counter.':remoteVersion!==applied&&active?'Waiting for the counter to acknowledge configuration '+remoteVersion:contact?'Last counter contact '+new Date(contact).toLocaleString('en-IN'):'No counter contact recorded'}</p>
 <div hidden={section==="menu"}><details><summary>Last received counter settings and menu</summary>{actual?<div className="cloud-table-wrap">
 <p>Tax {typeof actual.settings?.taxBps==='number'?actual.settings.taxBps/100+'%':'unknown'} &middot; {actual.settings?.timezone||'Business timezone unknown'}</p>
 <table className="cloud-table"><thead><tr><th>Item</th><th>Price</th><th>Counter status</th><th>Unavailable channels</th></tr></thead><tbody>
 {(actual.menu||[]).map((item:import('../../../packages/contracts/src/index').MenuItem)=><tr key={item.id}><td><DietMark item={item}/> {item.name}</td><td>{new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'}).format(item.price/100)}</td><td>{item.archived?'Removed':item.active?'Active':'Unavailable'}</td><td>{(actual.availability||[]).filter((row:{menuId:string;enabled:boolean})=>row.menuId===item.id&&!row.enabled).map((row:{channel:string})=>row.channel) .join(', ')||'\u2014'}</td></tr>)}
 </tbody></table></div>:<p>Waiting for the counter to report its configuration.</p>}</details>
 <button type="button" disabled={busy} onClick={()=>void run(async()=>{await load();setSettingsRefresh(n=>n+1);})}>Reload received settings and discard unsaved changes</button>
 </div>
 {section==='menu'&&<button type="button" disabled={busy} onClick={()=>void run(async()=>{await load();setSettingsRefresh(n=>n+1);})}>Reload menu and discard edits</button>}
 <BranchBusinessSettings menuOnly={section==='menu'} branch={label} counterSnapshot={counterSettingsKey(actual)} key={branch+':'+version+':'+settingsRefresh+(section==='menu'?':menu':'')} value={{...(actual||{}),...(business||{}),...(applied===version&&actual?actual:{})}} save={async configuration=>{
  const {data,error}=await db.from('owner_branch_policy').select('applied_configuration').eq('branch_id',branch).maybeSingle();
  if(error)throw Error(error.message);
  const received=await effectiveConfiguration(data?.applied_configuration);
  if(counterSettingsKey(received.configuration)!==counterSettingsKey(actual)){
   setActual(received.configuration);
   throw Error('The counter configuration changed. Review the received settings and reload before saving.');
  }
  await save(staff,configuration);
 }}/></>}</section><section className="owner-card or-activity" hidden={section!=='activity'}><h2>Activity &amp; audit</h2>{auditError&&<p className="error-box" role="alert">{auditError}</p>}<button disabled={busy} onClick={()=>void run(async()=>{await loadActivity();setMessage('Activity refreshed.');})}>Refresh activity</button><p>{contact?'Received exception events, up to 1,000 most recent.':'No data received. This does not mean there were no exceptions.'}</p><div className="owner-form-grid"><label>Date <input type="date" value={date} onChange={e=>setDate(e.target.value)}/></label><label>Person name or ID <input value={employee} onChange={e=>setEmployee(e.target.value)}/></label><label>Action <input value={action} onChange={e=>setAction(e.target.value)}/></label></div><div className="cloud-table-wrap or-events"><table><thead><tr><th>Restaurant / branch</th><th>Time</th><th>Performed by</th><th>Action / bill / KOT / reason</th><th>Original &rarr; changed</th><th>Approver</th></tr></thead><tbody>{events.filter(r=>(!employee||[r.event.requester,r.event.performedBy?.name,r.event.performedBy?.id,r.event.approvedBy?.name,r.event.approvedBy?.id].some(value=>value?.toLowerCase().includes(employee.trim().toLowerCase())))&&(!action||r.event.action.includes(action))&&(!date||r.event.businessDate===date)).map(r=><tr key={r.id}><td data-label="Branch">{label}</td><td data-label="Time">{new Date(r.event.time).toLocaleString('en-IN')}</td><td data-label="Performed by">{r.event.performedBy?.name||r.event.performedBy?.id||r.event.actor||'Unknown'}{r.event.performedBy?.role&&<small>{r.event.performedBy.role}</small>}</td><td data-label="Action">{r.event.action}<small>{[r.event.businessDate,r.event.details?.billId||r.event.details?.orderId].filter(Boolean).join(' \u00b7 ')}</small><p>{r.event.details?.reason}</p></td><td data-label="Changes"><Changes data={r.event.details}/></td><td data-label="Approver">{r.event.approvedBy?.name||r.event.approvedBy?.id||r.event.details?.approver||'—'}{r.event.approvedBy?.role&&<small>{r.event.approvedBy.role}</small>}</td></tr>)}</tbody></table></div>
 <h2>Floor audit</h2>{!floorAudit.length&&<p>No floor changes received.</p>}{floorAudit.filter(row=>(!action||'floor change'.includes(action.toLowerCase()))&&(!date||row.created_at.slice(0,10)===date)&&(!employee||[row.actor_id,row.performed_by?.name].some(value=>value?.toLowerCase().includes(employee.trim().toLowerCase())))).map(row=><AuditRecord key={row.id} title={row.reason} person={row.performed_by?.name||row.actor_id} role={row.performed_by?.role} date={row.created_at} value={{before:row.before_tables,after:row.after_tables}}/>)}
 <h2>Staff and menu policy audit</h2>{!history.length&&<p>No policy changes received.</p>}{history.filter(h=>(!action||h.action.includes(action))&&(!date||h.occurred_at.slice(0,10)===date)&&(!employee||[h.actor_id,h.performed_by?.name].some(value=>value?.toLowerCase().includes(employee.trim().toLowerCase())))).map(h=><AuditRecord key={h.id} title={h.action} person={h.performed_by?.name||h.actor_id} role={h.performed_by?.role} version={h.version} date={h.occurred_at} value={h.changes}/>)}</section>
 <section className="owner-card or-pos" hidden={section!=='pos'}><h2>Branch POS access</h2><p>{label}</p>{posCode?<div className="owner-actions"><label>POS Branch ID <input readOnly value={posCode}/></label><button type="button" disabled={busy} onClick={()=>void run(async()=>{await navigator.clipboard.writeText(posCode);setMessage('POS Branch ID copied.');})}>Copy</button></div>:<p>{posCodeError?'Could not load the POS Branch ID.':'Loading POS Branch ID'}</p>}<p>Use the one-time owner access code at this counter within two minutes to open a 15-minute owner session.</p>
 <button className="primary" disabled={busy} onClick={()=>void run(async()=>{setOwnerCode('');const {data,error}=await db.rpc('owner_issue_pos_grant',{target_branch:branch});if(error)throw Error(error.message);if(typeof data!=='string'||!data)throw Error('No owner code was returned.');setOwnerCode(data);try{await navigator.clipboard.writeText(data);setMessage('Owner code copied.');}catch{setMessage('Select the code below to copy it.');}})}><KeyRound size={16}/>Generate owner code</button>
 {ownerCode&&<label className="cloud-copy">One-use owner code<input readOnly value={ownerCode} onFocus={e=>e.currentTarget.select()}/></label>}
 {section==='pos'&&<div className="owner-delivery"><BusinessDelivery db={db} branch={branch}/></div>}</section>
 </>;
}

import {DietMark} from '../../../packages/ui/src/DietMark';
import {returnTime,customReturnTime,returnTimeLabel,type ReturnPreset} from '../../../packages/domain/src/availability-time';
import {useRef,useState} from 'react';
import {Search,LoaderCircle,AlertCircle,CloudOff,Check} from 'lucide-react';
import {salesChannels,type State,type SalesChannel,type Command,type StaffSession,type Availability} from '../../../packages/contracts/src/index';
import {availabilityRows,availabilitySummary} from '../../../packages/domain/src/index';
import {storage} from './storage';

type Update={command:Command;started:boolean;status:'queued'|'saving'|'failed';error?:string};
export function MenuAvailability({state,onState,identity,onIdentity}:{state:State;onState:(s:State)=>void;identity?:StaffSession;onIdentity:(identity:StaffSession|undefined)=>void}){
 const [channel,setChannel]=useState<'All'|SalesChannel>('All'),[search,setSearch]=useState(''),[category,setCategory]=useState('All categories'),[filter,setFilter]=useState('All');
 const key=`dinedesk-availability-pending:${state.tenantId}:${state.outletId}`;
 const [updates,setUpdates]=useState<Record<string,Update>>(()=>{try{const stored=JSON.parse(localStorage.getItem(key)||'{}');if(stored.id)return {[stored.payload.menuId]:{command:stored,started:true,status:'failed',error:'Unconfirmed update. Retry to check acceptance.'}};return Object.fromEntries(Object.entries(stored).map(([id,value])=>[id,{...(value as Update),status:'failed',error:'Unconfirmed update. Retry to check acceptance.'}]));}catch{return {};}});
 const [showMatrix,setShowMatrix]=useState(false);
 const jobs=useRef(updates),running=useRef(false),[notice,setNotice]=useState('');
 const canEdit=!!identity?.permissions.includes('menu-availability');
 const [authError,setAuthError]=useState(''),[customFor,setCustomFor]=useState(''),[customValue,setCustomValue]=useState(''),[timeError,setTimeError]=useState('');
 function save(next:Record<string,Update>){jobs.current=next;setUpdates(next);try{if(Object.keys(next).length)localStorage.setItem(key,JSON.stringify(next));else localStorage.removeItem(key);}catch{/* Hub confirmation still determines accepted values. */}}
 async function drain(){
  if(running.current||!canEdit)return;running.current=true;
  try{for(;;){const entry=Object.entries(jobs.current).find(([,u])=>u.status==='queued');if(!entry)break;const [itemId,job]=entry;
   save({...jobs.current,[itemId]:{...job,status:'saving'}});
   try{
    // Serialize different rows against the outlet revision; retain per-channel expectations.
    if(!job.started){const latest=await storage.read();job.command={...job.command,revision:latest.revision};job.started=true;save({...jobs.current,[itemId]:{...job,status:'saving'}});}
    const next=await storage.execute(job.command);onState(next);const remaining={...jobs.current};delete remaining[itemId];save(remaining);
    setNotice(job.command.type==='availabilityRetry'?`External sync retry queued for ${job.command.payload.channel}.`:`Item ${job.command.payload.enabled?'enabled':'disabled'} for ${job.command.payload.channel==='All'?'all channels':job.command.payload.channel}.`);
   }catch(e){const message=e instanceof Error?e.message:'Hub unavailable';if(message.includes('permission required')){onIdentity(undefined);setAuthError('Your session expired. Sign in again to edit availability.');}save({...jobs.current,[itemId]:{...job,status:'failed',error:message}});try{onState(await storage.read());}catch{/* Continue displaying the last confirmed values. */}}
  }}finally{running.current=false;}
 }
 function change(itemId:string,enabled:boolean,target:'All'|SalesChannel=channel,type:Command['type']='availability',availableAt?:string){
  if(!canEdit||jobs.current[itemId]&&jobs.current[itemId].status!=='failed')return;
  const rows=availabilityRows(state,itemId).filter(r=>target==='All'||r.channel===target);
  const command:Command={id:crypto.randomUUID(),revision:state.revision,type,payload:{tenantId:state.tenantId,outletId:state.outletId,menuId:itemId,channel:target,enabled,availableAt:availableAt??null,expected:Object.fromEntries(rows.map(r=>[r.channel,r.revision]))}};
  save({...jobs.current,[itemId]:{command,started:false,status:'queued'}});void drain();
 }
 async function retry(itemId:string){const job=jobs.current[itemId];if(!job)return;
  if(job.error?.includes('Revision conflict')){try{onState(await storage.read());const next={...jobs.current};delete next[itemId];save(next);setNotice('Latest values loaded. Choose the intended availability.');}catch{setNotice('Hub unavailable. Please retry.');}return;}
  save({...jobs.current,[itemId]:{...job,status:'queued',error:undefined}});void drain();
 }
 const items=state.menu.filter(m=>!m.archived&&m.name.toLowerCase().includes(search.trim().toLowerCase())&&(category==='All categories'||category===m.category)).filter(m=>{
  const rows=availabilityRows(state,m.id),enabled=channel==='All'?rows.every(r=>r.is_enabled):rows.find(r=>r.channel===channel)!.is_enabled,disabled=channel==='All'?rows.every(r=>!r.is_enabled):!enabled;
  return filter==='All'||filter==='Available'&&enabled||filter==='Unavailable'&&disabled||filter==='Mixed'&&!enabled&&!disabled;
 });
 function toggle(itemId:string,name:string,enabled:boolean,target:'All'|SalesChannel){const pending=updates[itemId]&&updates[itemId].status!=='failed';return <button type="button" className="availability-switch" role="switch" aria-checked={enabled} aria-label={`${name}: ${target==='All'?'All Channels':target} availability`} disabled={!canEdit||!!pending} onClick={()=>change(itemId,!enabled,target)}><span className="switch-track" aria-hidden="true"><span/></span><span>{enabled?'ON':'OFF'}</span></button>;}
 function provider(row:Availability,itemName:string){if(!['Swiggy','Zomato'].includes(row.channel))return null;
  const label=`${row.channel}: ${row.external_status}${row.external_error?'. '+row.external_error:''}`;
  return row.external_status==='Failed'?<button className="provider-indicator provider-error" aria-label={`${label}. Retry external sync for ${itemName}`} title={label} disabled={!canEdit||!!updates[row.menu_item_id]&&updates[row.menu_item_id].status!=='failed'} onClick={()=>change(row.menu_item_id,row.is_enabled,row.channel,'availabilityRetry')}><AlertCircle size={14}/><span className="sr-only">External sync failed</span></button>:<span className={`provider-indicator ${row.external_status==='Pending sync'?'provider-pending':''}`} title={label} aria-label={label}>{row.external_status==='Pending sync'?<LoaderCircle size={13} className="spinning"/>:row.external_status==='Synced'?<Check size={13}/>:<CloudOff size={13}/>}</span>;
 }
 return <section className="availability-page" aria-label="Menu Availability">
  <h1>Menu Availability</h1>
  {!canEdit&&<p role="status">{authError||'Use Lock / Switch user to sign in with an account allowed to edit availability.'}</p>}
  <p className="availability-timezone">Turn an item OFF, then choose when it returns. All applies to every channel. Times are in IST.</p>
  <div className="availability-view"><button className="button secondary" type="button" aria-pressed={showMatrix}
   onClick={()=>{setShowMatrix(!showMatrix);setChannel('All');setFilter('All');setCustomFor('');}}>
   {showMatrix?'Show scheduling tabs':'Show all channels'}
  </button></div>
  <div hidden={showMatrix} className="availability-tabs tabs" aria-label="Sales channels" role="tablist">{(['All',...salesChannels] as const).map((c,i)=><button type="button" role="tab" id={`availability-tab-${i}`} aria-controls="availability-panel" aria-selected={channel===c} tabIndex={channel===c?0:-1} className={channel===c?'active':''} key={c} onClick={()=>{setChannel(c);if(filter==='Mixed'&&c!=='All')setFilter('All');}} onKeyDown={e=>{const tabs=['All',...salesChannels] as const;let index=i;if(e.key==='ArrowRight')index=(i+1)%tabs.length;else if(e.key==='ArrowLeft')index=(i+tabs.length-1)%tabs.length;else if(e.key==='Home')index=0;else if(e.key==='End')index=tabs.length-1;else return;e.preventDefault();setChannel(tabs[index]);if(filter==='Mixed'&&tabs[index]!=='All')setFilter('All');document.getElementById(`availability-tab-${index}`)?.focus();}}>{c}</button>)}</div>
  <div className="availability-filters"><label className="search"><Search size={16}/><input aria-label="Search menu availability" placeholder={'Search menu items\u2026'} value={search} onChange={e=>setSearch(e.target.value)}/></label><select aria-label="Filter category" value={category} onChange={e=>setCategory(e.target.value)}>{['All categories',...new Set(state.menu.map(m=>m.category))].map(c=><option key={c}>{c}</option>)}</select><select aria-label="Filter availability" value={filter} onChange={e=>setFilter(e.target.value)}>{['All','Available','Unavailable',...(channel==='All'?['Mixed']:[])].map(f=><option key={f}>{f}</option>)}</select><span className="matching-count" aria-live="polite">{items.length} {items.length===1?'item':'items'}</span></div>
  <div className="sr-only" role="status">{notice}</div>{timeError&&!customFor&&<p className="error" role="alert">{timeError}</p>}
  <div id="availability-panel" role={showMatrix?undefined:"tabpanel"} aria-labelledby={showMatrix?undefined:`availability-tab-${['All',...salesChannels].indexOf(channel)}`} className="availability-table-scroll" tabIndex={0} aria-label="Menu availability table, scroll for more channels">
   <table className={showMatrix?"availability-table all-channels-table":"availability-table availability-simple"}><thead><tr><th scope="col" className="availability-name">Item Name</th><th scope="col" className="availability-category">Category</th><th scope="col">{channel==='All'?'All Channels':'Availability'}</th>{showMatrix?salesChannels.map(c=><th key={c} scope="col">{c}</th>):<th scope="col" className="availability-return">Available again</th>}</tr></thead><tbody>
    {items.map(m=>{const rows=availabilityRows(state,m.id),selected=rows.filter(r=>channel==='All'||r.channel===channel),summary=availabilitySummary(rows),enabled=selected.every(r=>r.is_enabled),allOff=selected.every(r=>!r.is_enabled),job=updates[m.id],pending=job&&job.status!=='failed';const returnDates=[...new Set(selected.filter(r=>!r.is_enabled).map(r=>r.available_at))],scheduled=returnDates.length===1?returnDates[0]:undefined;
     let eveningPassed=false;try{returnTime('evening');}catch{eveningPassed=true;}
     return <tr key={m.id} data-item-id={m.id} aria-busy={!!pending}>
      <th scope="row" className="availability-name"><div className="availability-row-name"><DietMark item={m}/><span title={m.name}>{m.name}</span>{!m.active&&<small>Inactive</small>}{pending&&<span className="row-saving" role="status"><LoaderCircle size={12} className="spinning"/> Saving</span>}{job?.status==='failed'&&<button className="row-retry" disabled={!canEdit} title={job.error} aria-label={`${m.name}: save failed. ${job.error}. ${job.error?.includes('Revision conflict')?'Review latest values':'Retry'}`} onClick={()=>void retry(m.id)}><AlertCircle size={12}/>{job.error?.includes('Revision conflict')?'Review':'Retry'}</button>}</div></th>
      <td className="availability-category">{m.category}</td>
      <td><div className="availability-cell">{toggle(m.id,m.name,enabled,channel)}{channel==='All'&&summary==='Mixed availability'&&<small className="mixed-label" title="Some channels are off. Turn ON to enable every channel.">Mixed</small>}{selected.filter(r=>['Swiggy','Zomato'].includes(r.channel)).map(r=><span key={r.channel} className="availability-provider" title={r.channel}>{channel==='All'&&<small>{r.channel==='Swiggy'?'S':'Z'}</small>}{provider(r,m.name)}</span>)}</div></td>
      {showMatrix?rows.map(row=><td key={row.channel}><div className="availability-cell">
       {toggle(m.id,m.name,row.is_enabled,row.channel)}{provider(row,m.name)}
      </div></td>):<td className="availability-return"><select aria-label={`${m.name}: available again`} disabled={!canEdit||!!pending||!allOff} value={scheduled?'scheduled':returnDates.length>1?'different':'manual'} onChange={e=>{setTimeError('');if(e.target.value==='custom'){setCustomFor(m.id);setCustomValue('');return;}setCustomFor('');try{change(m.id,false,channel,'availability',e.target.value==='manual'?undefined:returnTime(e.target.value as ReturnPreset));}catch(error){setTimeError(String(error));}}}>
       {enabled?<option value="manual">Available now</option>:<option value="manual">Until switched ON</option>}{scheduled&&<option value="scheduled">{returnTimeLabel(scheduled)}</option>}{returnDates.length>1&&<option value="different">Different return times</option>}
       <option value="2h">After 2 hours</option><option value="4h">After 4 hours</option><option value="evening" disabled={eveningPassed}>This evening (6 PM)</option><option value="tomorrow">Tomorrow morning (9 AM)</option><option value="custom">Choose date and time...</option>
      </select>{customFor===m.id&&allOff&&<form className="availability-custom-time" onSubmit={e=>{e.preventDefault();try{const when=customReturnTime(customValue);change(m.id,false,channel,'availability',when);setCustomFor('');setTimeError('');}catch(error){setTimeError(error instanceof Error?error.message:String(error));}}}><input aria-label={`${m.name}: return date and time in IST`} type="datetime-local" value={customValue} onChange={e=>setCustomValue(e.target.value)} required disabled={!!pending}/><button disabled={!!pending||!canEdit}>Apply</button><button type="button" onClick={()=>{setCustomFor('');setTimeError('');}}>Cancel</button></form>}{customFor===m.id&&timeError&&<small className="error" role="alert">{timeError}</small>}</td>}
     </tr>;
    })}
    {!items.length&&<tr><td colSpan={showMatrix?8:4} className="availability-empty">No matching menu items.</td></tr>}
   </tbody></table>
  </div>
 </section>;
}

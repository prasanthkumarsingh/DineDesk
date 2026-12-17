import {Facts} from './OwnerRecords';
import {useState} from 'react';
import {Dialog} from './ui';
import {floorCapabilities, withoutUnknownSeats} from '../../../packages/contracts/src/floor';
import {useQuery} from '@tanstack/react-query';
import type {SupabaseClient} from '@supabase/supabase-js';
import type {FloorTable} from '../../../packages/contracts/src/index';

type Restaurant={id:string;name:string;branches:{id:string;name:string}[]};
type Floor={version:number;applied_version:number;tables:FloorTable[];sections:string[];occupied:(string|typeof floorCapabilities)[];last_error:string|null; change?:{reason:string;created_at:string;labels:string[]};counter_response_at?:string; retry_count?:number};

export function FloorTables({db,restaurant,support=false}:{db:SupabaseClient;restaurant:Restaurant;support?:boolean}){
 const [branch,setBranch]=useState('');
 const current=restaurant.branches.find(row=>row.id===branch);
 return <section className="owner-card floor-editor">
  <label className="floor-branch">Branch <select value={branch} onChange={event=>setBranch(event.target.value)}>
   <option value="">Select a branch</option>
   {restaurant.branches.map(row=><option key={row.id} value={row.id}>{row.name}</option>)}
  </select></label>
  {current&&<FloorEditor key={branch} db={db} target={{target_restaurant:restaurant.id,target_branch:branch}} branchName={current.name} context={restaurant.name+' / '+current.name} support={support}/>}
 </section>;
}

function FloorEditor({db,target,context,branchName,support}:{db:SupabaseClient;target:{target_restaurant:string;target_branch:string};context:string;branchName:string;support:boolean}){
 const [section,setSection]=useState(''),[name,setName]=useState(''),[seats,setSeats]=useState(''),[mode,setMode]=useState<'section'|'table'|'range'>('table');
 const [first,setFirst]=useState(1),[last,setLast]=useState(5);
 const [reason,setReason]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false),[approved,setApproved]=useState(false);
 const [editing,setEditing]=useState<{table:FloorTable;name:string;section:string;seats:string}>(),[archive,setArchive]=useState<FloorTable>();
 const [toggle,setToggle]=useState<FloorTable>();
 const query=useQuery({queryKey:['cloud','floor',target.target_restaurant,target.target_branch],refetchInterval:5000,queryFn:async()=>{
  const {data,error}=await db.rpc('read_branch_floor',target);
  if(error)throw Error(error.message);
  return data as Floor|null;
 }});
 const floor=query.data;
 const pending=!!floor&&floor.version!==floor.applied_version&&!floor.last_error;
 const writeBlocker=query.isError?'Refresh the floor before making changes.':pending?'Wait for the counter to apply the previous change.':
  busy?'Saving the floor change.':support&&!approved?'Confirm that the owner requested this change.':'';
 const saveBlocker=writeBlocker||(!reason.trim()?'Enter a reason for this change.':'');
 const canSave=!!floor&&!saveBlocker;
 const toggleBlocker=!floor?.occupied.some(status=>typeof status==='object'&&status?.capabilities?.disableTables===true)
  ?'This counter has not confirmed Disable/Enable support. Update the outlet hub and wait for it to sync.':'';
 const closeAction=()=>{setEditing(undefined);setArchive(undefined);setToggle(undefined);setError('');};
 const actionReason=<>
  {support&&<label className="floor-support-approval"><input type="checkbox" checked={approved} onChange={event=>setApproved(event.target.checked)}/> The owner requested this change</label>}
  <label className="floor-reason">Reason for this change <input required maxLength={500} value={reason} onChange={event=>setReason(event.target.value)}/></label>
 </>;
 const range=mode==='range';
 const count=last-first+1;
 const validRange=Number.isInteger(first)&&Number.isInteger(last)&&first>=1&&last<=999&&count>=1&&count<=100;
 const names=!name.trim()?[]:range?(validRange?Array.from({length:count},(_,i)=>name.trim()+String(first+i).padStart(2,'0')):[]):[name.trim()];
 const label=(table:FloorTable)=>table.name||table.id;
 const conflicts=(labels:string[],except?:string)=>labels.some(name=>floor?.tables.some(
  table=>!table.archived&&table.id!==except&&label(table).trim().toLowerCase()===name.toLowerCase(),
 ));
 const currentEdit=floor?.tables.find(row=>row.id===editing?.table.id&&!row.archived);
 const currentAction=floor?.tables.find(row=>row.id===(archive||toggle)?.id&&!row.archived);
 const actionBlocker=saveBlocker||(!currentAction?'This table is no longer available.':
  archive?floor?.occupied.includes(archive.id)?'Close or move the open order before archiving.':'':
  toggleBlocker||(currentAction.disabled!==toggle?.disabled?'The table status changed. Reopen the action.':''));
 const editBlocker=editing&&(!currentEdit?'This table is no longer available to edit.':
  label(currentEdit)!==label(editing.table)||currentEdit.section!==editing.table.section||currentEdit.seats!==editing.table.seats?'The table details changed. Reopen Edit to load the latest values.':
  !editing.name.trim()||!editing.section.trim()?'Enter a table name and section.':
  conflicts([editing.name.trim()],editing.table.id)?'Choose a unique table name.':
  editing.seats&&(!/^\d+$/.test(editing.seats)||Number(editing.seats)<1||Number(editing.seats)>999)?'Enter 1 to 999 seats, or leave it blank.':'');
 async function save(tables:FloorTable[],sections?:string[]){
  if(!floor||!canSave)return;
  setBusy(true);setError('');
  try{
   const {error}=await db.rpc('save_branch_floor',{...target,expected_version:floor.version,new_tables:tables.map(withoutUnknownSeats),reason:reason.trim(),...(sections?{new_sections:sections}:{})});
   if(error)throw Error(error.message);
   closeAction();setReason('');
   await query.refetch();
   return true;
  }catch(error){setError(error instanceof Error?error.message:'Unable to save floor');}
  finally{setBusy(false);}
 }
 return <>
  <h2>{context}</h2>
  {query.isError&&<p role="alert">Couldn’t load tables. <button onClick={()=>void query.refetch()}>Retry</button></p>}
  {!query.isError&&!floor&&<p>{query.isPending?'Loading tables':'Waiting for the counter to send its floor.'}</p>}
  {floor&&<>
   {floor.change&&<p>Change {floor.version} · {floor.change.labels.join(', ')||'Floor sections'} · {floor.change.reason} · Requested {new Date(floor.change.created_at).toLocaleString()}</p>}
   {floor.version>0&&<p>Last counter response {floor.counter_response_at?new Date(floor.counter_response_at).toLocaleString():'Unknown'} &middot; Last acknowledged version {floor.applied_version}</p>}
   {floor.last_error&&floor.occupied.some(status=>typeof status==='object'&&status?.capabilities?.retryFloor)&&<button disabled={busy||query.isError||(support&&!approved)||floor.tables.some(table=>table.archived&&floor.occupied.includes(table.id))} onClick={async()=>{
    setBusy(true);setError('');
    try{const {error}=await db.rpc('retry_branch_floor',{...target,expected_version:floor.version,expected_retry:floor.retry_count??0});if(error)throw error;await query.refetch();}
    catch(e){setError(e instanceof Error?e.message:String((e as {message?:string}).message||e));}
    finally{setBusy(false);}
   }}>Retry this change</button>}
   {floor.last_error&&!floor.occupied.some(status=>typeof status==='object'&&status?.capabilities?.retryFloor)&&<p>The counter has not reported retry support.</p>}
   <p role="status" className={floor.last_error?'error-box':'floor-delivery'}>{floor.last_error?'Couldn’t apply change. '+floor.last_error:pending?'Waiting for counter':floor.version>0?'Applied at counter':null}</p>
   {!editing&&!archive&&!toggle&&actionReason}
   <div className="owner-actions" aria-label="Floor actions">
    <button type="button" aria-pressed={mode==='section'} onClick={()=>setMode('section')}>Add section</button>
    <button type="button" aria-pressed={mode==='table'} onClick={()=>setMode('table')}>Add table</button>
    <button type="button" aria-pressed={mode==='range'} onClick={()=>setMode('range')}>Add table range</button>
   </div>
   <form className="cloud-form floor-create" onSubmit={event=>{
    event.preventDefault();
    const trimmed=section.trim();
    if(!trimmed)return;
    if(mode==='section'){
     if(!floor.sections.includes(trimmed))void save(floor.tables,[...floor.sections,trimmed]);
     return;
    }
    if(names.length&&!conflicts(names))void save([...floor.tables,...names.map(name=>({id:crypto.randomUUID(),name,section:trimmed,...(seats?{seats:Number(seats)}:{})}))]).then(saved=>{if(saved)setName('');});
   }}>
    <fieldset disabled={busy}>
     <div className={range?'floor-range-grid':'owner-form-grid'}>
      <label>Section <input list={mode==='section'?undefined:'floor-sections'} required maxLength={120} value={section} onChange={event=>setSection(event.target.value)} placeholder="AC Hall"/></label>
      <datalist id="floor-sections">{[...new Set([...floor.sections,...floor.tables.map(table=>table.section)])].map(value=><option key={value} value={value}/>)}</datalist>
      {mode!=='section'&&<label>{range?'Prefix':'Table name'} <input required maxLength={range?115:120} value={name} onChange={event=>setName(event.target.value)} placeholder={range?'T':'Table 01'}/></label>}
      {range&&<>
       <label>From <input required type="number" min={1} max={999} value={Number.isNaN(first)?'':first} onChange={event=>setFirst(event.target.valueAsNumber)}/></label>
       <label>To <input required type="number" min={1} max={999} value={Number.isNaN(last)?'':last} onChange={event=>setLast(event.target.valueAsNumber)}/></label>
      </>}
      {mode!=='section'&&<label>Seats <input type="number" min={1} max={999} value={seats} onChange={event=>setSeats(event.target.value)}/></label>}
     </div>
     {floor.sections.length>0&&<p>Sections &middot; {floor.sections.join(', ')}</p>}
     {range&&<p aria-live="polite">{first>last?'From must be less than or equal to To.':!validRange?'Choose a range of 1 to 100 tables.':names.length>0&&section.trim()?
      (count===1?names[0]:names[0]+'–'+names.at(-1))+' · '+count+' '+(count===1?'table':'tables')+' · '+section.trim():null}</p>}
     {mode!=='section'&&conflicts(names)&&<p role="alert">A table with one of these labels already exists.</p>}
     <button className="primary" disabled={!canSave||!section.trim()||(mode==='section'?floor.sections.includes(section.trim()):!names.length||conflicts(names))}>
      {mode==='section'?'Save section':range?'Create tables':'Create table'}
     </button>
    </fieldset>
   </form>
   {error&&!editing&&!archive&&!toggle&&<p role="alert" className="error-box">{error}</p>}
   {toggleBlocker&&<p id="floor-toggle-blocker">{toggleBlocker}</p>}
   {writeBlocker&&<p id="floor-write-blocker">{writeBlocker}</p>}
   <Facts rows={[
    ['Tables',floor.tables.filter(t=>!t.archived).length],
    ['Available',floor.tables.filter(t=>!t.archived&&!t.disabled&&!floor.occupied.includes(t.id)).length],
    ['Tables with open orders',floor.tables.filter(t=>!t.archived&&floor.occupied.includes(t.id)).length],
    ['Disabled',floor.tables.filter(t=>!t.archived&&t.disabled).length]
   ]}/>
   <div className="cloud-table-wrap or-tables"><table className="cloud-table"><thead><tr><th>Table</th><th>Section</th><th>Seats</th><th>Status</th><th>Actions</th></tr></thead><tbody>
    {floor.tables.filter(table=>!table.archived||!!floor.last_error).map(table=><tr key={table.id}><td data-label="Table">{label(table)}</td><td data-label="Section">{table.section}</td><td data-label="Seats">{withoutUnknownSeats(table).seats??'\u2014'}</td>
     <td data-label="Status"><span className="or-pill" data-tone={table.archived||table.disabled?'off':floor.occupied.includes(table.id)?'wait':'ok'}>{table.archived?'Archive requested':table.disabled?(floor.occupied.includes(table.id)?'Disabled \u00b7 open order':'Disabled'):floor.occupied.includes(table.id)?'Open order':'Available'}</span></td>
     <td data-label="Actions">{table.archived&&<button disabled={!canSave} onClick={()=>void save(floor.tables.map(row=>row.id===table.id?{...row,archived:false}:row))}>Cancel archive</button>}{!table.archived&&<><button disabled={busy} onClick={()=>{closeAction();const seats=withoutUnknownSeats(table).seats;setEditing({table,name:label(table),section:table.section,seats:seats===undefined?'':String(seats)});}}>Edit</button>{' '}
      <button disabled={!!toggleBlocker||!!writeBlocker} aria-describedby={toggleBlocker?"floor-toggle-blocker":writeBlocker?"floor-write-blocker":undefined} onClick={()=>{closeAction();setToggle(table);}}>{table.disabled?'Enable':'Disable'}</button>{' '}
      <button title="Remove from floor; keep order history." disabled={!!writeBlocker||floor.occupied.includes(table.id)} onClick={()=>{closeAction();setArchive(table);}}>Remove from floor…</button>
      {floor.occupied.includes(table.id)&&<small>Close or move the open order before archiving.</small>}</>}</td></tr>)}
   </tbody></table></div>
   {!floor.tables.some(table=>!table.archived)&&<p>No tables yet.</p>}
   {editing&&<Dialog open title={`Edit table \u00b7 ${label(editing.table)}`} onClose={closeAction}>
    <form className="floor-action-form" onSubmit={event=>{
     event.preventDefault();
     if(!currentEdit||editBlocker||saveBlocker)return;
     const {seats,...table}=currentEdit;
     const name=editing.name.trim(),section=editing.section.trim();
     void save(floor.tables.map(row=>row.id!==table.id?row:{...table,
      ...(name===table.id&&!table.name?{}:{name}),section,...(editing.seats?{seats:Number(editing.seats)}:{})}));
    }}>
     <label>Name <input name="name" required maxLength={120} value={editing.name} onChange={event=>setEditing({...editing,name:event.target.value})}/></label>
     <label>Section <input name="section" required maxLength={120} value={editing.section} onChange={event=>setEditing({...editing,section:event.target.value})}/></label>
     <label>Seats (optional) <input name="seats" type="number" min={1} max={999} value={editing.seats} onChange={event=>setEditing({...editing,seats:event.target.value})}/></label>
     {actionReason}
     {(saveBlocker||editBlocker)&&<p id="floor-edit-blocker" role="status">{saveBlocker||editBlocker}</p>}
     {error&&<p role="alert" className="error-box">{error}</p>}
     <div className="owner-actions"><button className="primary" disabled={!!(saveBlocker||editBlocker)} aria-describedby={saveBlocker||editBlocker?'floor-edit-blocker':undefined}>Save changes</button>
      <button type="button" onClick={closeAction}>Cancel</button></div>
    </form>
    <div className="floor-remove-action">
     <button type="button" className="danger" disabled={!!writeBlocker||!currentEdit||floor.occupied.includes(editing.table.id)} onClick={()=>{setArchive(editing.table);setEditing(undefined);setError('');}}>Remove from floor…</button>
     {(writeBlocker||floor.occupied.includes(editing.table.id))&&<p>{writeBlocker||'Close or move the open order before removing this table.'}</p>}
    </div>
   </Dialog>}
   {(archive||toggle)&&<Dialog open title={archive?'Remove '+label(archive)+' from '+branchName+'?':(toggle!.disabled?'Enable ':'Disable ')+label(toggle!)} onClose={closeAction}>
    <form className="floor-action-form" onSubmit={event=>{
     event.preventDefault();
     if(!currentAction||actionBlocker)return;
     void save(floor.tables.map(row=>row.id===currentAction.id?archive?{...row,archived:true}:{...row,disabled:!row.disabled}:row));
    }}>
     {archive&&<p>Staff will no longer see it for new orders. Past bills and KOTs will be kept.</p>}
     {actionReason}
     {actionBlocker&&<p id="floor-action-blocker" role="status">{actionBlocker}</p>}
     {error&&<p role="alert" className="error-box">{error}</p>}
     <div className="owner-actions"><button className="primary" disabled={!!actionBlocker} aria-describedby={actionBlocker?'floor-action-blocker':undefined}>
      {archive?'Remove from floor':toggle!.disabled?'Confirm enable':'Confirm disable'}
     </button><button type="button" onClick={closeAction}>Cancel</button></div>
    </form>
   </Dialog>}
  </>}
 </>;
}

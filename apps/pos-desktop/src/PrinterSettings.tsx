import {useEffect,useState} from 'react';
import {Button} from '../../../packages/ui/src/index';
import type {State,Command} from '../../../packages/contracts/src/index';
import type {QueueInfo} from '../../../packages/printer-adapters/src/windows';
import {printerQueues} from './storage';

type PrinterFields = Pick<State['settings'],'printingMode'|'kitchenPrinter'|'counterPrinter'>;

export function PrinterSettings({state,send,busy,commandError}:{
 state:State;
 send:(type:Command['type'],payload:Record<string,unknown>)=>Promise<State|undefined>;
 busy:boolean;
 commandError:string;
}){
 const [info,setInfo]=useState<QueueInfo>();
 const [lookupError,setLookupError]=useState('');
 const [refreshing,setRefreshing]=useState(false);
 const [draft,setDraft]=useState<Partial<PrinterFields>>({});
 const [feedback,setFeedback]=useState('');
 const [failed,setFailed]=useState(false);
 const saved=state.settings;
 const mode=draft.printingMode??saved.printingMode??'simulation';
 const kitchen=draft.kitchenPrinter??saved.kitchenPrinter??'';
 const counter=draft.counterPrinter??saved.counterPrinter??'';
 const dirty=mode!==(saved.printingMode??'simulation')||
  kitchen!==(saved.kitchenPrinter??'')||counter!==(saved.counterPrinter??'');

 async function refresh(){
  setRefreshing(true);
  setLookupError('');
  try{setInfo(await printerQueues());}
  catch(error){setLookupError(error instanceof Error?error.message:String(error));}
  finally{setRefreshing(false);}
 }
 useEffect(()=>{void refresh();},[]);

 function edit(fields:Partial<PrinterFields>){
  setDraft(previous=>({...previous,...fields}));
  setFeedback('');
  setFailed(false);
 }

 return <section className="panel padded form-stack">
  <h2>Printer Settings</h2>
  <b>Saved mode: {saved.printingMode==='physical'?'Physical Printing':'Simulation (no paper output)'}</b>
  <p>Windows identity: {info?.identity||(refreshing?'Checking...':'Unavailable')}</p>
  {(lookupError||info?.error)&&<p role="alert" className="error">{lookupError||info?.error}</p>}
  <div><Button type="button" variant="secondary" disabled={refreshing} onClick={()=>void refresh()}>
   {refreshing?'Checking Windows queues...':'Refresh service-visible Windows queues'}
  </Button></div>
  <form className="form-stack" onSubmit={async event=>{
   event.preventDefault();
   setFeedback('');
   setFailed(false);
   if(await send('settings',{printingMode:mode,kitchenPrinter:kitchen,counterPrinter:counter})){
    setDraft({});
    setFeedback('Printer settings saved.');
   }else{setFailed(true);}
  }}>
   <label>Mode
    <select value={mode} disabled={busy} onChange={event=>edit({printingMode:event.target.value==='physical'?'physical':'simulation'})}>
     <option value="simulation">Simulation</option>
     <option value="physical">Physical Printing</option>
    </select>
   </label>
   {(['kitchenPrinter','counterPrinter'] as const).map(field=>{
    const value=field==='kitchenPrinter'?kitchen:counter;
    return <label key={field}>{field==='kitchenPrinter'?'Kitchen printer':'Billing Counter printer'}
     <select value={value} required={mode==='physical'} disabled={busy} onChange={event=>edit({[field]:event.target.value})}>
      <option value="">Select a Windows queue</option>
      {value&&!info?.printers.some(printer=>printer.name===value)&&<option value={value}>{value} (not in current queue list)</option>}
      {info?.printers.map(printer=><option key={printer.name} value={printer.name}>{printer.name} ({printer.status})</option>)}
     </select>
    </label>;
   })}
   <div><Button type="submit" disabled={busy}>{busy?'Working...':'Save branch printers and mode'}</Button></div>
  </form>
  {failed&&<p role="alert" className="error">{commandError||'The printer command failed. Please try again.'}</p>}
  {feedback&&<p role="status">{feedback}</p>}
  <p>{dirty?'Save your printer settings before sending a test slip.':saved.printingMode!=='physical'?'Save Physical Printing before sending a paper test slip.':'Check for paper at each printer after sending a test slip.'}</p>
  <div className="row-actions">
   {(['KITCHEN','COUNTER'] as const).map(copy=><Button key={copy} type="button" variant="secondary"
    disabled={busy||dirty||saved.printingMode!=='physical'} onClick={async()=>{
     setFeedback('');
     setFailed(false);
     if(await send('testPrint',{copy})){setFeedback(copy+' test slip queued. Check KOT & printing for its status.');}
     else{setFailed(true);}
    }}>Send labelled {copy} test slip</Button>)}
  </div>
  <p>Set 80mm or 58mm receipt paper and one copy in Windows Printing Preferences. Use KOT &amp; printing to check delivery status and manage reprints.</p>
 </section>;
}

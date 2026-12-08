// Outlet operating times are shown explicitly in IST, independent of device timezone.
export type ReturnPreset='2h'|'4h'|'evening'|'tomorrow';
const offset=330*60*1000;
export function returnTime(preset:ReturnPreset,now=new Date()):string{
 if(preset==='2h'||preset==='4h')return new Date(now.getTime()+(preset==='2h'?2:4)*3600000).toISOString();
 const local=new Date(now.getTime()+offset);
 const target=Date.UTC(local.getUTCFullYear(),local.getUTCMonth(),local.getUTCDate()+(preset==='tomorrow'?1:0),preset==='tomorrow'?9:18)-offset;
 if(target<=now.getTime())throw new Error('This evening has passed. Choose tomorrow or a custom date/time.');
 return new Date(target).toISOString();
}
export function customReturnTime(value:string,now=new Date()):string{
 if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value))throw new Error('Choose a valid date and time.');
 const timestamp=Date.parse(value+':00+05:30');
 if(!Number.isFinite(timestamp)||timestamp<=now.getTime())throw new Error('Choose a future date and time.');
 return new Date(timestamp).toISOString();
}
export function returnTimeLabel(value:string){return new Intl.DateTimeFormat('en-IN',{timeZone:'Asia/Kolkata',day:'numeric',month:'short',hour:'numeric',minute:'2-digit'}).format(new Date(value))+' IST';}

import {useState} from 'react';
import {Button} from '../../../packages/ui/src/index';
import {storage,legacyExport,importBusiness} from './storage';

function download(value:unknown,name:string){const url=URL.createObjectURL(new Blob([JSON.stringify(value,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
export function DataMigration(){
 const [file,setFile]=useState<unknown>(),[report,setReport]=useState(''),[checked,setChecked]=useState(false);
 const act=async(action:()=>Promise<void>)=>{try{await action();}catch(e){setReport(e instanceof Error?e.message:String(e));setChecked(false);}};
 return <section className="panel padded form-stack"><h3>Business data backup & migration</h3><p>Export from the original browser profile or Electron installation. Original data stays untouched. Import requires a Manager login and an empty hub.</p>
 <Button variant="secondary" onClick={()=>void act(async()=>download(await legacyExport(),'dinedesk-original-storage.json'))}>Export original browser / Electron data</Button>
 <Button variant="secondary" onClick={()=>void act(async()=>{const state=await storage.read();download({format:'dinedesk-business-v1',identity:crypto.randomUUID(),exportedAt:new Date().toISOString(),state},'dinedesk-hub-backup.json');})}>Export accepted hub business data</Button>
 <label>Choose backup to import<input type="file" accept="application/json,.json" onChange={e=>{setChecked(false);setReport('');const selected=e.target.files?.[0];if(selected)void act(async()=>{const value=JSON.parse(await selected.text());if(value.format==='dinedesk-legacy-backup-v1'){if(!value.indexedDB?.state)throw Error('No supported IndexedDB business state in this backup. Retain it for manual review.');setFile({format:'dinedesk-business-v1',identity:`legacy:${value.exportedAt}`,exportedAt:value.exportedAt,state:value.indexedDB.state});}else setFile(value);});}}/></label>
 <Button disabled={!file} onClick={()=>void act(async()=>{const result=await importBusiness(file,true);setReport(JSON.stringify(result,null,2));setChecked(true);})}>Validate import without saving</Button>
 <Button disabled={!checked} onClick={()=>void act(async()=>{const result=await importBusiness(file,false);setReport(JSON.stringify(result,null,2)+'\nImport complete. Reload and compare counts with your original export. Keep the original backup.');setChecked(false);})}>Import verified backup</Button>
 {report&&<pre style={{whiteSpace:'pre-wrap'}} role="status">{report}</pre>}</section>;
}

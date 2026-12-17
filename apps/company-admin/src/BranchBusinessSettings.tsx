import {OwnerMenu} from './OwnerMenu';
import {useState} from 'react';
import {salesChannels} from '../../../packages/contracts/src/index';
import {businessSchema} from '../../../packages/contracts/src/branch-config';
import type {z} from 'zod';
type Business=z.infer<typeof businessSchema>;
export function BranchBusinessSettings({value,save,branch,counterSnapshot,menuOnly}:{menuOnly?:boolean;value:Business;branch:string;save:(value:Business)=>Promise<void>;counterSnapshot:string}){
 const [reviewedCounter]=useState(counterSnapshot);
 const counterChanged=reviewedCounter!==counterSnapshot;
 const [message,setMessage]=useState(''),[busy,setBusy]=useState(false);
 const {tables:oldFloor,...configuration}=value;
 const settings=value.settings||{};
 async function commit(business:Business){if(counterChanged)return;setBusy(true);try{await save(businessSchema.parse({...business,revision:(value.revision||0)+1}));setMessage('Saved. Pending until the branch commits and acknowledges this version.');}catch(e){setMessage(e instanceof Error?e.message:String(e));}finally{setBusy(false);}}
 if(menuOnly)return <OwnerMenu branch={branch} menu={value.menu??[]} availability={value.availability??[]} changed={counterChanged} save={async(items,channels)=>{
  await save(businessSchema.parse({...configuration,revision:(value.revision||0)+1,menu:items,availability:channels}));
 }}/>;
 return <section><h2>Branch business settings</h2><p>These are data changes for this branch. Open POS and waiter clients refresh from the hub. Issued bills and sent kitchen tickets retain their original values. Printer queues and pairing stay in the branch POS hardware screen.</p><form className="cloud-form" onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);void commit({...configuration,settings:{restaurant:String(f.get('restaurant')),taxBps:Math.round(Number(f.get('tax'))*100),discountBps:Math.round(Number(f.get('discount'))*100),timezone:String(f.get('timezone')),businessDayCutoff:Number(f.get('cutoff')),hideUnavailable:f.get('hide')==='on',enabledChannels:f.getAll('channels') as any,enabledTenders:f.getAll('tenders') as any}});}}><fieldset disabled={busy}><label>Restaurant display name<input name="restaurant" required defaultValue={settings.restaurant||''}/></label><label>Tax percent<input name="tax" type="number" min="0" max="100" step="0.01" defaultValue={(settings.taxBps||0)/100}/></label><label>Owner-enabled preset discount percent<input name="discount" type="number" min="0" max="100" step="0.01" defaultValue={(settings.discountBps||0)/100}/></label><label>Business timezone<input name="timezone" defaultValue={settings.timezone||'Asia/Kolkata'} required/></label><label>Business day cutoff minutes after midnight<input name="cutoff" type="number" min="0" max="1439" defaultValue={settings.businessDayCutoff||0}/></label><label><input name="hide" type="checkbox" defaultChecked={settings.hideUnavailable}/> Hide unavailable menu items</label><h3>Enabled sales channels</h3>{salesChannels.map(c=><label key={c}><input type="checkbox" name="channels" value={c} defaultChecked={(settings.enabledChannels||salesChannels).includes(c)}/>{c}</label>)}<h3>Enabled payment methods</h3>{['Cash','UPI','Card','Pluxee'].map(t=><label key={t}><input type="checkbox" name="tenders" value={t} defaultChecked={(settings.enabledTenders||['Cash','UPI','Card','Pluxee']).includes(t as never)}/>{t}</label>)}{counterChanged&&<p role="status">The counter configuration changed after you opened this draft. Review the received settings and reload before saving.</p>}<button disabled={counterChanged}>Save business settings</button></fieldset></form>
 {message&&<p role="status">{message}</p>}</section>;
}

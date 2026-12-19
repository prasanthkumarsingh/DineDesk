import {DietMark} from '../../../packages/ui/src/DietMark';
﻿import {useState} from 'react';
import {Pencil, Plus, Search} from 'lucide-react';
import {salesChannels, type MenuItem, type SalesChannel} from '../../../packages/contracts/src/index';
import {dietLabels, foodTypes, menuDiet, type FoodType, type DietLabel} from './menu-diet';
import './owner-menu.css';

type Availability = {menuId:string; channel:SalesChannel; enabled:boolean};
type Draft = MenuItem & {off:SalesChannel[]};
const fresh = (category:string):Draft => ({
    id:crypto.randomUUID(),name:'',category,station:'Kitchen',price:0,foodType:'Veg',veg:true,eligible:true,
    active:true,icon:'',variants:[{name:'Regular',extra:0}],modifiers:[],off:[]
});
const price = new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',minimumFractionDigits:2});

export function OwnerMenu({branch,menu,availability,changed,save}:{
    branch:string;menu:MenuItem[];availability:Availability[];changed:boolean;
    save:(items:MenuItem[],channels:Availability[])=>Promise<void>;
}){
    const [category,select]=useState('');
    const [search,find]=useState('');
    const [diet,setDiet]=useState<DietLabel|''>('');
    const [channel,filter]=useState<SalesChannel|''>('');
    const [drafts,set]=useState<Draft[]>([]);
    const [removing,remove]=useState(false);
    const [busy,pending]=useState(false);
    const [error,warn]=useState('');
    const items=menu.filter(m=>!m.archived);
    const categories=[...new Set(items.map(m=>m.category))].sort();
    const disabled=new Map<string,SalesChannel[]>();
    for(const a of availability) if(!a.enabled) disabled.set(a.menuId,[...disabled.get(a.menuId)??[],a.channel]);
    const off=(id:string)=>disabled.get(id)??[];
    const matching=items.filter(m=>(!diet||menuDiet(m)===diet)&&(!channel||!off(m.id).includes(channel))&&
        [m.name,m.category,m.station].some(v=>v.toLowerCase().includes(search.trim().toLowerCase())));
    const rows=matching.filter(m=>!category||m.category===category);
    const editing=drafts.length>0&&items.some(m=>m.id===drafts[0].id);
    const update=(id:string,patch:Partial<Draft>)=>set(old=>old.map(m=>m.id===id?{...m,...patch}:m));

    async function submit(){
        if(changed||busy)return;
        pending(true);warn('');
        try{
            const updates=new Map<string,MenuItem>();
            const channels=availability.filter(a=>!drafts.some(m=>m.id===a.menuId));
            for(const {off:excluded,...item} of drafts){
                updates.set(item.id,{...item,name:item.name.trim(),category:item.category.trim(),station:item.station.trim()});
                for(const c of salesChannels)channels.push({menuId:item.id,channel:c,enabled:!excluded.includes(c)});
            }
            const next=menu.map(m=>updates.get(m.id)??m);
            if(!editing)next.push(...updates.values());
            await save(next,channels);
            set([]);select('');find('');filter('');setDiet('');
        }catch(e){warn(e instanceof Error?e.message:'Could not save the menu.');}
        finally{pending(false);}
    }
    if(removing && editing){
        const item=drafts[0];
        return <form className="om" onSubmit={async e=>{
            e.preventDefault();
            const reason=String(new FormData(e.currentTarget).get('reason')||'').trim();
            if(!reason||changed||busy)return;
            pending(true);warn('');
            try{
                await save(menu.map(m=>m.id===item.id?{...m,archived:true,active:false,archiveReason:reason}:m),
                    availability.filter(a=>a.menuId!==item.id));
                remove(false);set([]);
            }catch(e){warn(e instanceof Error?e.message:'Could not remove the item.');}
            finally{pending(false);}
        }}>
            <h2>Remove {item.name} from {branch}?</h2>
            <p>This removes the item from all order types. Past orders, bills and kitchen tickets keep it.</p>
            <label>Reason<input name="reason" required pattern=".*\S.*" maxLength={500}/></label>
            {error&&<p role="alert">{error}</p>}
            {changed&&<p role="alert">Counter settings changed. Reload before saving.</p>}
            <div className="om-line">
                <button type="button" disabled={busy} onClick={()=>{remove(false);warn('');}}>Cancel</button>
                <button className="danger" disabled={busy||changed}>Confirm removal</button>
            </div>
        </form>;
    }
    if(drafts.length)return <form className="om" onSubmit={e=>{e.preventDefault();void submit();}}>
        <fieldset disabled={busy}>
            <h2>{editing?'Edit item':'Add menu items'}</h2>
            <datalist id="om-categories">{categories.map(c=><option key={c} value={c}/>)}</datalist>
            <datalist id="om-stations">{[...new Set(items.map(m=>m.station))].map(c=><option key={c} value={c}/>)}</datalist>
            {drafts.map((m,index)=><div key={m.id} className="om-entry">
                <div className="om-line"><b>Item {index+1}</b>{drafts.length>1&&<button type="button" onClick={()=>set(drafts.filter(d=>d!==m))}>Remove row</button>}</div>
                <div className="om-fields">
                    <label>Item name<input autoFocus={!index} required pattern=".*\S.*" placeholder="e.g. Masala dosa" value={m.name} onChange={e=>update(m.id,{name:e.target.value})}/></label>
                    <label>Category<input list="om-categories" required pattern=".*\S.*" placeholder="Choose or create" value={m.category} onChange={e=>update(m.id,{category:e.target.value})}/></label>
                    <label>Price (₹)<input type="number" required min="0" step=".01" defaultValue={editing?m.price/100:''} onChange={e=>update(m.id,{price:Math.round(+e.target.value*100)})}/></label>
                    <label>Kitchen station<input list="om-stations" required pattern=".*\S.*" value={m.station} onChange={e=>update(m.id,{station:e.target.value})}/></label>
                    <label>Diet<select required value={menuDiet(m)} onChange={e=>update(m.id,{foodType:e.target.value as FoodType,veg:e.target.value==='Veg'})}>
                        {menuDiet(m)==='Needs review'&&<option disabled>Needs review</option>}
                        {foodTypes.map(type=><option key={type}>{type}</option>)}
                    </select></label>
                </div>
                <div className="om-line"><b>Order types</b>{salesChannels.map(c=><label key={c}><input type="checkbox" checked={!m.off.includes(c)} onChange={e=>update(m.id,{off:e.target.checked?m.off.filter(v=>v!==c):[...m.off,c]})}/>{c}</label>)}</div>
                <div className="om-line">
                    <label><input type="checkbox" checked={m.active} onChange={e=>update(m.id,{active:e.target.checked})}/>Active</label>
                    <label><input type="checkbox" checked={m.eligible} onChange={e=>update(m.id,{eligible:e.target.checked})}/>Pluxee eligible</label>
                </div>
                {(['variants','modifiers'] as const).map(k=><details key={k}>
                    <summary>{k==='variants'?'Variants':'Add-ons'} ({m[k].length})</summary>
                    {m[k].map((option,i)=>{
                        const change=(patch:Partial<typeof option>)=>update(m.id,{[k]:m[k].map((o,j)=>i===j?{...o,...patch}:o)});
                        return <div className="om-line" key={i}>
                            <label>Name<input required pattern=".*\S.*" value={option.name} onChange={e=>change({name:e.target.value})}/></label>
                            <label>Extra (₹)<input type="number" required min="0" step=".01" value={option.extra/100} onChange={e=>change({extra:Math.round(+e.target.value*100)})}/></label>
                            {(k==='modifiers'||m[k].length>1)&&<button type="button" onClick={()=>update(m.id,{[k]:m[k].filter((_,j)=>i!==j)})}>Remove</button>}
                        </div>;
                    })}
                    <button type="button" onClick={()=>update(m.id,{[k]:[...m[k],{name:'',extra:0}]})}>Add {k==='variants'?'variant':'add-on'}</button>
                </details>)}
            </div>)}
            {error&&<p role="alert">{error}</p>}
            {changed&&<p role="alert">Counter settings changed. Reload before saving.</p>}
            <div className="om-line">
                {editing&&<button className="danger" type="button" onClick={()=>{warn('');remove(true);}}>Remove from menu?</button>}
                {!editing&&<button type="button" onClick={()=>set([...drafts,fresh(drafts[drafts.length-1].category)])}><Plus size={16}/>Add another item</button>}
                <button type="button" onClick={()=>{set([]);warn('');}}>Cancel</button>
                <button className="primary" disabled={changed}>{busy?'Saving…':'Save menu'}</button>
            </div>
        </fieldset>
    </form>;

    return <div className="om">
        <div className="om-line om-toolbar">
            <label><Search size={17}/><input aria-label="Search menu" type="search" placeholder="Search items or categories" value={search} onChange={e=>find(e.target.value)}/></label>
            <select aria-label="Filter by diet" value={diet} onChange={e=>setDiet(e.target.value as DietLabel|'')}>
                <option value="">All diets</option>
                {dietLabels.map(type=><option key={type}>{type}</option>)}
            </select>
            <select aria-label="Order type" value={channel} onChange={e=>filter(e.target.value as SalesChannel|'')}><option value="">All order types</option>{salesChannels.map(c=><option key={c}>{c}</option>)}</select>
            <button className="primary" onClick={()=>set([fresh(category)])}><Plus size={17}/>Add items</button>
        </div>
        <div className="om-body">
            <div className="om-cats">{['',...categories].map(c=><button key={c} aria-pressed={category===c} onClick={()=>select(c)}>{c||'All items'}<small>{c?matching.filter(m=>m.category===c).length:matching.length}</small></button>)}</div>
            <div>
                <div className="om-row om-head"><span>Item</span><span>Price</span><span>Availability</span><span>Edit</span></div>
                {rows.map(m=><div className="om-row" key={m.id}>
                    <div className="or-dish"><DietMark item={m}/><b>{m.name}</b><small>{menuDiet(m)} · {m.category} · {m.station}</small></div>
                    <b>{price.format(m.price/100)}</b>
                    <span className="or-pill" data-tone={!m.active||off(m.id).length===salesChannels.length?"off":off(m.id).length?"wait":"ok"}>{!m.active?'Disabled':off(m.id).length===salesChannels.length?'No channels':off(m.id).length?'Off for '+off(m.id).join(', '):'All channels'}</span>
                    <button aria-label={'Edit '+m.name} onClick={()=>set([{...m,off:off(m.id)}])}><Pencil size={15}/></button>
                </div>)}
                {!rows.length&&<p>{items.length?'No matching items.':'Choose Add items to create your first dish.'}</p>}
            </div>
        </div>
    </div>;
}

import {occupiedTables} from '../../../packages/contracts/src/table-occupancy';
import {DietMark} from '../../../packages/ui/src/DietMark';
import {foodTypes,menuDiet} from '../../../packages/contracts/src/menu-diet';
import {ClosedShiftFigures, ShiftDeclaration, ShiftPaymentSummary, drawerVariance} from './ShiftClosing';
import {CloudDelivery,SyncBadge} from './CloudDelivery';
import {Approvals} from './Approvals';
import {ActivationPanel, usePosActivation} from './ActivationPanel';
import {PrinterSettings} from './PrinterSettings';
import {ConnectWaiter} from './ConnectWaiter';
import {MenuCreate} from './MenuCreate';
import {DataMigration} from './DataMigration';
import {Reports} from './Reports';
import {DesktopReports} from './DesktopReports';
import {MenuAvailability} from './MenuAvailability';
import {itemAvailable,unavailableDraftItems} from '../../../packages/domain/src/index';
import {salesChannels,type StaffSession,type StaffDirectoryEntry} from '../../../packages/contracts/src/index';
import {useEffect,useState,useRef,type ReactNode} from 'react';
import {NavLink,useLocation,useNavigate} from 'react-router-dom';
import {create} from 'zustand';
import {useForm} from 'react-hook-form';
import {zodResolver} from '@hookform/resolvers/zod';
import {z} from 'zod';
import {LayoutGrid,UtensilsCrossed,ReceiptText,Printer,Wallet,ChartNoAxesCombined,BookOpen,Settings,Search,Plus,Minus,Menu,ArrowLeft,X,ArrowRight,Users,Check,Clock,WifiOff,ChevronRight,LogOut,Leaf,ShoppingBag,Flame,CheckCheck,RefreshCw,Monitor,Command as CommandIcon} from 'lucide-react';
import {Button,Dialog} from '../../../packages/ui/src/index';
import type {State,Command,Order,MenuItem,Invoice,PrintJob,Tender} from '../../../packages/contracts/src/index';
import {money,paid,paymentDue,settlementDiscount,expectedCash,previewInvoices,orderTotals} from '../../../packages/domain/src/index';
import {storage,staffDirectory,staffControl,hubMessage} from './storage';
import {businessDate} from '../../../packages/domain/src/reports';
import {customerBill,receiptHTML,ticketHTML} from '../../../packages/printer-adapters/src/index';
import {MockPaymentProvider} from '../../../packages/payment-adapters/src/index';
import {cloudClient} from '../../../packages/db-supabase/src/index';
const useUI=create<{category:string;search:string;section:string;set:(p:Partial<{category:string;search:string;section:string}>)=>void}>(set=>({category:'All items',search:'',section:'All tables',set}));
const nav=[['/approvals','Approvals',CheckCheck],['/','Tables',LayoutGrid],['/order','New order',UtensilsCrossed],['/orders','Orders',ReceiptText],['/kots','KOT & printing',Printer],['/shift','Cash & shifts',Wallet],['/reports','Reports',ChartNoAxesCombined],['/availability','Menu Availability',CheckCheck],['/menu','Menu',BookOpen],['/connect-waiter','Connect waiter',Users],['/settings','Settings',Settings]] as const;
function dietClass(item:MenuItem){return menuDiet(item).toLowerCase().replace(/[- ]/g,'');}
function FoodType({item}:{item:MenuItem}){return <span className={'food-type '+dietClass(item)}><DietMark item={item}/>{menuDiet(item)}</span>;}
function Field({label,children}:{label:string;children:ReactNode}){return <label className="field"><span>{label}</span>{children}</label>;}
function TableArt({seats=4,busy=false}:{seats?:number;busy?:boolean}){return <svg viewBox="0 0 140 95" className="table-art" aria-hidden="true"><g fill={busy?'#b7dfd7':'#dfe5e9'}>{[30,85].map(x=><g key={x}><rect x={x} y="8" width="25" height="14" rx="5"/><rect x={x} y="73" width="25" height="14" rx="5"/></g>)}{seats>=6&&<><rect x="5" y="35" width="14" height="25" rx="5"/><rect x="120" y="35" width="14" height="25" rx="5"/></>}</g><rect x="22" y="26" width="96" height="43" rx="11" fill={busy?'#e6f5ef':'#f2f4f6'} stroke={busy?'#76b8a6':'#c7d0d9'} strokeWidth="2"/><path d="M40 47h60" stroke={busy?'#bfded2':'#dce2e8'} strokeWidth="2"/></svg>;}
const loginSchema=z.object({staff:z.string().min(1),pin:z.string().min(4,'Enter your staff PIN')});
function isUncertainTransport(error:unknown){
 return error instanceof Error&&/TimeoutError|AbortError|fetch failed|Failed to fetch|NetworkError/.test(error.message);
}
export function App(){
 const [identity,setIdentity]=useState<StaffSession>();const [s,setS]=useState<State>();const [staff,setStaff]=useState(sessionStorage.getItem('dinedesk-staff')||'');const [error,setError]=useState('');const [notice,setNotice]=useState('');const [busy,setBusy]=useState(false);const lock=useRef(false);const stateRef=useRef<State | undefined>(undefined);const [selected,setSelected]=useState('');const [modal,setModal]=useState('');const [item,setItem]=useState<MenuItem>();const [preview,setPreview]=useState('');const [invoiceId,setInvoiceId]=useState('');const [guest,setGuest]=useState('shared');
 const [cancelRequest,setCancelRequest]=useState<{id:string;lineId:string;actor:string;qty:number;approved:boolean}>();
 const [reduction,setReduction]=useState<'one'|'all'>('all');
 const [tableSearch,setTableSearch]=useState('');
 const [orderSearch,setOrderSearch]=useState('');
 const [orderChannel,setOrderChannel]=useState('');
 const [orderStatus,setOrderStatus]=useState('');
 const [orderDate,setOrderDate]=useState('');
 const ui=useUI(),navigate=useNavigate(),location=useLocation();const path=location.pathname;
 const navigation=useRef<HTMLDialogElement>(null);
 useEffect(()=>{navigation.current?.close();},[path]);
 const activation = usePosActivation();
 const endsOn=activation.status?.state==='activated'?activation.status.subscriptionEndsOn:undefined;
 const expiryDate=endsOn && new Intl.DateTimeFormat('en-IN',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(endsOn));
 const subscriptionError=activation.status?.state==='activated'?activation.status.subscriptionError:undefined;
 useEffect(()=>{
  if(!subscriptionError)return;
  setStaff('');setIdentity(undefined);setModal('');setSelected('');setError('');setOwnerLogin(false);
  void storage.signOut?.().catch(()=>{});
  sessionStorage.removeItem('dinedesk-staff');
  navigate('/',{replace:true});
 },[subscriptionError]);
 const activationRequired = !!subscriptionError || ['fresh', 'pending', 'device_conflict'].includes(activation.status?.state ?? '');
 const [directory,setDirectory]=useState<StaffDirectoryEntry[]>(),[directoryError,setDirectoryError]=useState(false),[directoryRetry,setDirectoryRetry]=useState(0);
 useEffect(()=>{
  if(staff||activationRequired)return;
  let current=true,busy=false;
  const refresh=async()=>{
   if(busy)return;
   busy=true;
   try{const rows=await staffDirectory();if(current){setDirectory(rows);setDirectoryError(false);}}
   catch{if(current)setDirectoryError(true);}
   finally{busy=false;}
  };
  void refresh();
  const timer=setInterval(()=>void refresh(),5000);
  return()=>{current=false;clearInterval(timer);};
 },[staff,activationRequired,directoryRetry]);
 const [ownerLogin,setOwnerLogin]=useState(false),[branchCode,setBranchCode]=useState('');
 const binding=activation.status?.state==='activated'?activation.status.binding:undefined;
 useEffect(()=>{if(!ownerLogin)return;let current=true;const refresh=()=>void staffControl('/v1/owner/branch').then(result=>{if(current)setBranchCode(result.code||'');}).catch(()=>{});refresh();const timer=setInterval(refresh,5000);return()=>{current=false;clearInterval(timer);};},[ownerLogin]);
 const form=useForm<z.infer<typeof loginSchema>>({resolver:zodResolver(loginSchema),defaultValues:{staff:'',pin:''}});
 useEffect(()=>{let alive=true;const refresh=async()=>{try{const current=await storage.getSession?.();if(alive){setIdentity(current);if(!current){setStaff('');sessionStorage.removeItem('dinedesk-staff');}}}catch{/* Last LAN-confirmed authority remains visible; writes require the hub. */}};const timer=setInterval(()=>void refresh(),2500);window.addEventListener('focus',refresh);document.addEventListener('visibilitychange',refresh);return()=>{alive=false;clearInterval(timer);window.removeEventListener('focus',refresh);document.removeEventListener('visibilitychange',refresh);};},[]);
 const accept=(next:State)=>{const previous=stateRef.current;if(previous?.tenantId===next.tenantId&&previous.outletId===next.outletId&&next.revision<previous.revision)return;stateRef.current=next;setS(next);};
 useEffect(()=>{void storage.getSession?.().then(value=>{if(value){setIdentity(value);setStaff(value.actor);sessionStorage.setItem('dinedesk-staff',value.actor);}else{setStaff('');sessionStorage.removeItem('dinedesk-staff');}}).catch(()=>{});storage.read().then(accept).catch(e=>setError(hubMessage(e)));const timer=setInterval(()=>{if(!lock.current)void storage.read().then(next=>{if(!lock.current&&next.revision>=(stateRef.current?.revision??0))accept(next);setError(previous=>previous.startsWith('Hub disconnected: ')?'':previous);}).catch(e=>setError('Hub disconnected: '+hubMessage(e)));},2500);return()=>clearInterval(timer);},[]);
 async function send(type:Command['type'],payload:Record<string,unknown>={},id:string=crypto.randomUUID()){
  if(lock.current||!stateRef.current)return;
  const command={id,revision:stateRef.current.revision,type,payload};
  lock.current=true;setBusy(true);setError('');
  let retried=false;
  try{
   let next:State;
   try{next=await storage.execute(command);}
   catch(error){
    if(!isUncertainTransport(error))throw error;
    retried=true;
    next=await storage.execute(command);
   }
   accept(next);
   if(retried){try{accept(await storage.read());}catch{/* Keep the confirmed command result. */}}
   return stateRef.current;
  }catch(error){
   const message=hubMessage(error);
   if(((type==='edit'&&payload.disposition)||(type==='pay'&&payload.settlementDiscount))&&message.includes('approval required')){
    try{
     const latest=await storage.read();
     const before=stateRef.current?.orders.find(o=>o.id===payload.orderId);
     const after=latest.orders.find(o=>o.id===payload.orderId);
     accept(latest);
     if(!after||JSON.stringify(before)!==JSON.stringify(after)||latest.invoices.some(i=>i.orderId===payload.orderId)){
      setModal('');setError('Order changed. Review it before requesting cancellation.');return;
     }
     const request=await staffControl('/v1/approvals',{...command,revision:latest.revision});
     if(type==='edit'){
      setCancelRequest({id:request.id,lineId:String(payload.lineId),actor:request.requester,qty:Number(payload.qty),approved:request.status==='approved'});
      setModal('');setNotice('');return;
     }
     setModal('');
     setNotice(type==='pay'?'Settlement pending. Open Approvals to complete payment after approval.':'Cancellation requested. Track the request in Approvals.');
    }catch(problem){setError(hubMessage(problem));}
    return;
   }
   setError(retried&&isUncertainTransport(error)
    ?'The hub did not confirm this action. Check the order, payments or print queue before trying again.'
    :message.includes('Revision conflict')?'The order or outlet changed elsewhere. Review the refreshed data before retrying.':message);
   try{accept(await storage.read());}catch{/* Continue showing the last confirmed state. */}
  }finally{lock.current=false;setBusy(false);}
 }
 useEffect(()=>{const f=(e:KeyboardEvent)=>{if(navigation.current?.open||document.querySelector('[role="dialog"]'))return;if(e.ctrlKey&&e.key==='k'){e.preventDefault();document.querySelector<HTMLInputElement>('#item-search')?.focus();}if(e.ctrlKey&&e.key==='Enter'&&selected){e.preventDefault();void send('kot',{orderId:selected});}};window.addEventListener('keydown',f);return()=>window.removeEventListener('keydown',f);},[selected]);
 useEffect(()=>{if(notice){const t=setTimeout(()=>setNotice(''),4000);return()=>clearTimeout(t);}},[notice]);
 if(!s)return <div className="loading"><UtensilsCrossed size={40}/><h2>Opening DineDesk</h2>{error}<button onClick={()=>{setError('');void storage.read().then(accept).catch(e=>setError(hubMessage(e)));}}>Retry connection</button><DataMigration/></div>;
 const canReviewShift=identity?.permissions.some(permission=>permission==='closed-shift'||permission==='owner-verified');
 const floor=s.tables.filter(table=>!table.archived);
 const tableName=(id:string)=>s.tables.find(table=>table.id===id)?.name||id;
 const shift=s.shifts.find(x=>!x.closed),order=s.orders.find(o=>o.id===selected),invoices=s.invoices.filter(i=>i.orderId===selected),invoice=s.invoices.find(i=>i.id===invoiceId)||invoices[0];
 const occupied=occupiedTables(s);
 const listedOrders=s.orders.filter(o=>o.mode!=='Dine-in'||o.status!=='open'||occupied.has(o.table));
 const orderRows=listedOrders.map(row=>{
  const bills=s.invoices.filter(invoice=>invoice.orderId===row.id);
  const collections=bills.reduce((total,invoice)=>total+paid(invoice),0);
  const status=row.status==='completed'?'Paid':row.status!=='open'?row.status:
   bills.length?(collections>0?'Partially paid':'Billed'):row.lines.some(line=>line.held)?'Items on hold':'Active';
  return {row,bills,status};
 }).filter(({row,status})=>
  (!orderChannel||row.mode===orderChannel)&&(!orderStatus||status===orderStatus)&&
  (!orderDate||businessDate(row.created,s.settings)===orderDate)&&
  [row.table,row.id].some(value=>value.toLowerCase().includes(orderSearch.trim().toLowerCase())));
 const visibleLines=order?.lines.filter(l=>l.qty>0)??[];
 const pendingCancellations=order?.lines.filter(l=>l.qty===0&&l.sent>0).length??0;
 const affected=order?unavailableDraftItems(s,order):[];
 const {subtotal,discount,tax}=orderTotals(order,s.settings.taxBps,s.settings.discountBps);
 async function openTable(table:string,guests=2){const existing=s!.orders.find(o=>o.table===table&&o.status==='open'&&o.mode==='Dine-in');if(existing){setSelected(existing.id);setGuest('shared');setModal('');navigate('/order');return;}const id=crypto.randomUUID();if(await send('open',{table,guests,waiter:staff,channel:salesChannels.includes(table as typeof salesChannels[number])?table:'Dine-in'},id)){setSelected(id);setGuest('shared');navigate('/order');setModal('');}}
 const cancelling=order?.lines.find(l=>l.id===preview);
 async function completeCancellation(pin?:string){
  if(!cancelRequest||lock.current)return;
  lock.current=true;setBusy(true);setError('');
  try{
   const path='/v1/approvals/'+cancelRequest.id;
   if(pin){
    await staffControl(path,{approve:true,ownerPin:pin});
    setCancelRequest({...cancelRequest,approved:true});
   }
   const next:State=await staffControl(path+'/execute',{});
   accept(next);setCancelRequest(undefined);
   setNotice('Quantity updated. Send KOT to notify the kitchen.');
  }catch(e){setError(hubMessage(e)+' Review Approvals or request the change again if the order changed.');}
  finally{lock.current=false;setBusy(false);}
 }
 function adjustQuantity(lineId:string,qty:number,sent:number){
  if(!order)return;
  return send('edit',{orderId:order.id,lineId,qty,...(qty===0?{held:false}:{}),...(qty<sent?{
   deferKot:true,held:false,disposition:'unspecified',reason:qty===0?'Item cancelled at POS':'Quantity reduced at POS'
  }:{})});
 }
 function quickAdd(m:MenuItem){
  if(!order||busy)return;
  const variant=m.variants[0];
  const same=order.lines.find(l=>l.menuId===m.id&&l.guest===guest&&l.qty>0&&!l.held&&!l.note&&
   l.modifier===variant.name&&l.price===m.price+variant.extra&&l.createdBy===identity?.actor);
  if(same&&identity?.permissions.includes('draft-edit')){
   void adjustQuantity(same.id,same.qty+1,same.sent);
  }else void send('add',{orderId:order.id,menuId:m.id,variant:variant.name,guest,qty:1});
 }
 const readForm=(event:React.FormEvent<HTMLFormElement>)=>{event.preventDefault();return Object.fromEntries(new FormData(event.currentTarget));};
 const toPaise=(value:FormDataEntryValue|undefined)=>Math.round(Number(value||0)*100);
 function receipt(i:Invoice){return receiptHTML(customerBill(i,s!).receiptRows);}
 async function printJob(job:PrintJob){const reason=window.prompt('Audited reprint reason. For submitted or outcome unknown jobs, inspect paper and the Windows queue first. A reprint can produce a duplicate.')||'';if(reason)await send('print',{jobId:job.id,reprint:true,reason});}

 if(!staff||subscriptionError)return <main className="login"><div className="login-story"><div className="brand"><img className="brand-icon" src="./dinedesk.png" alt=""/>DineDesk<span className="brand-pos">POS</span></div><div><span className="eyebrow">MADE FOR THE RESTAURANT FLOOR</span><h1>Great service.<br/>One smooth shift.</h1><p>From the first table to the last receipt,<br/>keep everything moving.</p><div className="login-table"><TableArt seats={6} busy/></div></div><small>Original restaurant software · India-focused development starter</small></div><section className="login-panel"><h2>{ownerLogin?'Owner sign-in':'Staff sign-in'}</h2>
 {binding?<p><strong>{binding.restaurantName} &middot; {binding.branchName}</strong></p>:<ActivationPanel {...activation}/>}
 {expiryDate&&<p className="pos-expiry">Subscription expiry <strong>{expiryDate}</strong></p>}
 {subscriptionError&&<div role="alert"><strong>{subscriptionError}</strong><p>We’ll check again automatically every 30 seconds.</p></div>}
 {!activationRequired&&<>{ownerLogin?<form onSubmit={async event=>{
  event.preventDefault();
  if(lock.current)return;
  const input=event.currentTarget, pin=String(new FormData(input).get('ownerPin'));
  lock.current=true;setBusy(true);setError('');
  try {
   const value=await staffControl('/v1/owner/login',{branchCode,pin});
   setIdentity(value);setStaff(value.actor);sessionStorage.setItem('dinedesk-staff',value.actor);setOwnerLogin(false);navigate('/',{replace:true});
  }catch(e){setError(hubMessage(e));}
  finally{input.reset();lock.current=false;setBusy(false);}
 }}>
  <Field label="POS Branch ID"><input readOnly value={branchCode}/></Field>
  {!branchCode&&<p>Waiting for this counter to sync its POS Branch ID.</p>}
  <Field label="Owner PIN"><input name="ownerPin" type="password" inputMode="numeric" autoComplete="current-password" required pattern="[0-9]{4,12}"/></Field>
  {error&&<p role="alert" className="error">{error}</p>}
  <Button type="submit" disabled={busy||!branchCode}>Sign in</Button>
  <Button type="button" variant="ghost" onClick={()=>{setOwnerLogin(false);setError('');}}>Back to staff sign-in</Button>
 </form>:<>
 <form onSubmit={form.handleSubmit(async v=>{
  try{if(storage.signIn)setIdentity(await storage.signIn(v.staff,v.pin));}catch(e){setError(hubMessage(e));return;}
  form.reset();navigate('/',{replace:true});setStaff(v.staff);sessionStorage.setItem('dinedesk-staff',v.staff);setError('');
 })}>
  <Field label="Staff member"><select {...form.register('staff')} required>
   <option value="">Select your name</option>
   {directory?.map(person=><option key={person.id} value={person.id}>{person.name}{directory.some(other=>other.id!==person.id&&other.name.toLowerCase()===person.name.toLowerCase())?' \u00b7 '+person.code:''}</option>)}
  </select></Field>
  {directoryError&&<p role="alert">Staff list unavailable. <button type="button" onClick={()=>setDirectoryRetry(n=>n+1)}>Retry</button></p>}
  {directory?.length===0&&<p>No counter staff are available for this branch. <button type="button" onClick={()=>setDirectoryRetry(n=>n+1)}>Refresh</button></p>}
  <Field label="Personal PIN"><input type="password" inputMode="numeric" autoComplete="current-password" {...form.register('pin')}/></Field>
  {form.formState.errors.pin&&<p className="error">{form.formState.errors.pin.message}</p>}
  {error&&<p role="alert" className="error">{error}</p>}
  <Button type="submit" disabled={form.formState.isSubmitting}>Sign in</Button>
 </form>
 {binding&&<Button type="button" variant="ghost" onClick={()=>{form.reset();setError('');setOwnerLogin(true);}}>Owner sign-in</Button>}
 {s&&<Button type="button" variant="ghost" onClick={()=>setModal('owner-approval')}>Use one-time owner access code</Button>}
 </>}
 {s&&modal==='owner-approval'&&<Dialog open onClose={()=>setModal('')} title="One-time owner access"><Approvals state={s} onState={accept} onOwner={value=>{setIdentity(value);setStaff(value.actor);sessionStorage.setItem('dinedesk-staff',value.actor);setModal('');navigate('/approvals');}}/></Dialog>}
 {!window.dinedesk&&<Button variant="ghost" onClick={()=>setModal('cloud')}>Cloud owner sign-in <ChevronRight size={16}/></Button>}{modal==='cloud'&&<Dialog open onClose={()=>setModal('')} title="Cloud owner login"><p>Supabase owner authentication is separate from local demo staff access.</p><CloudLogin/></Dialog>}</>}</section></main>;
 return <div className="app">
 <dialog ref={navigation} id="workspace-menu" aria-label="Workspace menu" className="workspace-menu" onClick={e=>{if(e.target===e.currentTarget)navigation.current?.close();}}>
 <aside className="sidebar"><button className="close-menu" aria-label="Close menu" onClick={()=>navigation.current?.close()}><X size={19}/></button><div className="brand"><img className="brand-icon" src="./dinedesk.png" alt=""/>DineDesk<span className="brand-pos">POS</span></div><div className="outlet-label"><span className="outlet-logo">T</span><div><b>{activation.status?.state==='activated'?activation.status.binding.restaurantName:s.settings.restaurant}</b>{activation.status?.state==='activated'&&<small>{activation.status.binding.branchName}</small>}</div></div><small className="nav-label">WORKSPACE</small><nav>{nav.filter(([to])=>{const key:Record<string,string>={'/shift':'shift','/reports':'reports-view','/availability':'menu-availability','/menu':'price','/connect-waiter':'hardware'};return !key[to]||identity?.permissions.includes('owner-verified')||identity?.permissions.includes(key[to]);}).map(([to,label,Icon])=><NavLink onClick={()=>navigation.current?.close()} key={to} to={to} end><Icon size={19}/><span>{label}</span>{to==='/orders'&&<b className="nav-count">{listedOrders.filter(o=>o.status==='open').length}</b>}</NavLink>)}</nav><div className="sidebar-bottom"><div className="demo-box"><Monitor size={18}/><div><b>{window.dinedesk?'Desktop local hub':'Browser local hub'}</b><small>{'SQLite hub shared with waiters'}</small></div></div><button className="staff" disabled={busy} onClick={()=>{setModal('');setSelected('');setError('');navigate('/');void storage.signOut?.().catch(()=>{});setIdentity(undefined);setStaff('');sessionStorage.removeItem('dinedesk-staff');}}><span className="avatar">{identity?.name?.[0]||'U'}</span><span><b>{identity?.name||(identity?.permissions.includes('owner-verified')?'Owner':'Signed-in staff')}</b><small>{identity?.role||(identity?.permissions.includes('owner-verified')?'Owner':'Staff')}</small><small>Lock / Switch user</small></span><LogOut size={16}/></button></div></aside></dialog>
 <div className="workspace"><header className="topbar"><div className="workspace-actions">
  <button aria-controls="workspace-menu" aria-haspopup="dialog" onClick={()=>navigation.current?.showModal()}><Menu size={19}/>Menu</button>
  {path==='/order'?<button onClick={()=>navigate('/')}><ArrowLeft size={18}/>Table overview</button>:
    path==='/reports'?<button onClick={()=>navigate('/')}><ArrowLeft size={18}/>Back to tables</button>:
    <span className="breadcrumb"><ChevronRight size={14}/><b>{nav.find(n=>n[0]===path)?.[1]||'Billing'}</b></span>}
 </div><div className="top-status"><span><i className={shift?'dot':'dot orange-dot'}/>{shift?'Shift open':'Shift closed'}</span><span><WifiOff size={14}/> Branch hub</span><span><Printer size={14}/> {s.settings.printingMode==='physical'?'Physical Printing':'Simulation'}</span><span className="queued"><RefreshCw size={13}/><SyncBadge/></span></div></header>
 <main className="content">{error&&<div role="alert" className="alert error">{error}<button onClick={()=>setError('')}>Dismiss</button></div>}{notice&&<div role="status" className="alert success">{notice}</div>}{!shift&&<div className="shift-banner"><Wallet size={18}/><span>Ready for service? Open your cash shift before taking new orders.</span><Button onClick={()=>setModal('openShift')}>Open shift <ArrowRight size={16}/></Button></div>}
 {path==='/'&&<><div className="page-heading"><div><div className="eyebrow">YOUR FLOOR, AT A GLANCE</div><h1>Table overview <span className="badge">{floor.length} tables</span></h1><p>Make every seat feel like the best seat in the house.</p></div><div className="heading-actions"><Button variant="secondary" onClick={()=>void openTable('Takeaway')}><ShoppingBag size={17}/> Takeaway</Button><Button onClick={()=>setModal('newTable')}><Plus size={18}/> New order</Button></div></div><div className="stats-grid floor-stats"><Stat title="Available tables" value={String(floor.filter(t=>!t.disabled&&!occupied.has(t.id)).length)} color="teal" icon={<LayoutGrid/>} caption="Ready to welcome guests"/><Stat title="Occupied tables" value={String(occupied.size)} color="orange" icon={<UtensilsCrossed/>} caption="Service in progress"/><Stat title="Active order value" value={money(s.orders.filter(o=>o.status==='open').reduce((n,o)=>n+o.lines.reduce((a,l)=>a+l.qty*l.price,0),0))} color="blue" icon={<ReceiptText/>} caption="Before illustrative tax"/></div><div className="floor-toolbar"><Field label="Find table"><input type="search" value={tableSearch} onChange={e=>setTableSearch(e.target.value)} placeholder="Table number"/></Field><div className="tabs">{['All tables',...new Set(floor.map(table=>table.section))].map(section=><button className={ui.section===section?'active':''} key={section} onClick={()=>ui.set({section})}>{section}{section==='All tables'&&<span>{floor.length}</span>}</button>)}</div><div className="legend"><span><i className="dot"/>Available</span><span><i className="dot orange-dot"/>Occupied</span><span><i className="dot payment-dot"/>Awaiting payment</span></div></div>{floor.length===0&&<Empty text="This branch has no floor tables yet. Use New order for takeaway or delivery."/>}<div className="table-grid">{floor.filter(t=>(!floor.some(table=>table.section===ui.section)||ui.section==='All tables'||t.section===ui.section)&&tableName(t.id).toLowerCase().includes(tableSearch.trim().toLowerCase())).map(t=>{const o=occupied.get(t.id);const bills=o?s.invoices.filter(i=>i.orderId===o.id):[];const awaitingPayment=bills.length>0;return <div className={`table-card ${awaitingPayment?'awaiting-payment':o?'occupied':''}`} key={t.id}><button className="table-open" aria-label={`Open table ${tableName(t.id)}`} disabled={t.disabled&&!o} onClick={()=>void openTable(t.id)}><div className="table-top"><b>{tableName(t.id)}</b><span className={`badge ${awaitingPayment?'payment-badge':o?'orange':''}`}>{awaitingPayment?'Awaiting payment':o?'Occupied':t.disabled?'Disabled':'Available'}</span></div><TableArt seats={t.seats} busy={!!o}/><div className="table-info"><span><Users size={13}/>{o?o.guests+' guests':t.seats?t.seats+' seats':''}</span><span>{t.section}</span></div><div className="table-footer">{o?<><b>{money(o.lines.reduce((n,l)=>n+l.qty*l.price,0))}</b><span><Clock size={12}/>{Math.max(1,Math.floor((Date.now()-Date.parse(o.created))/60000))} min</span></>:t.disabled?<span>Table disabled</span>:<><span>Start a new order</span><Plus size={16}/></>}</div></button>{awaitingPayment&&o&&<div className="table-payment"><span>{money(bills.reduce((sum,i)=>sum+paymentDue(i),0))} due</span><Button disabled={busy} onClick={()=>{setSelected(o.id);setInvoiceId((bills.find(i=>paymentDue(i)>0)||bills[0]).id);setModal('pay');}}><Wallet size={14}/> Collect payment</Button></div>}</div>;})}</div><div className="floor-tip"><CommandIcon size={15}/><span>A smoother service starts here. Select a table to open its order.</span><span>Ctrl + K · Search menu</span></div></>}
 {path==='/availability'&&<MenuAvailability state={s} onState={accept} identity={identity} onIdentity={value=>{setIdentity(value);if(value){setStaff(value.actor);sessionStorage.setItem('dinedesk-staff',value.actor);}}}/>}{path==='/order'&&<><div className="page-heading compact"><div><h1>{order?`${tableName(order.table)} · ${order.mode}`:'Build an order'} {order&&<span className="badge orange">{order.status}</span>}</h1><p>{order?`${order.guests} guests · ${order.waiter} · Opened ${new Date(order.created).toLocaleTimeString('en-IN',{hour:'2-digit',minute:'2-digit'})}`:'Choose a table or start a takeaway order.'}</p></div><div className="heading-actions">{order&&<Button variant="secondary" onClick={()=>setModal('move')}>Move table</Button>}<Button onClick={()=>setModal('newTable')}><Plus size={17}/> Open order</Button></div></div>{order&&affected.length>0&&<div className="alert error" role="alert">Currently unavailable for {order.mode}: {affected.map(l=>l.name).join(', ')}. Remove unsent quantities or undo preparation changes before sending the order.</div>}{order?<div className="order-layout"><section className="categories"><label className="search"><Search size={17}/><input id="item-search" value={ui.search} onChange={e=>ui.set({search:e.target.value})} placeholder="Find an item…"/><kbd>⌘ K</kbd></label><small className="nav-label">MENU CATEGORIES</small>{['All items',...new Set(s.menu.map(m=>m.category))].map(category=><button className={ui.category===category?'selected':''} key={category} onClick={()=>ui.set({category})}>{category}<small>{s.menu.filter(m=>category==='All items'||m.category===category).length}</small></button>)}<div className="category-help"><Leaf size={16}/> Freshly prepared.<br/>Thoughtfully served.</div></section><section className="menu-panel"><div className="panel-heading"><h3>{ui.category}</h3><span className="muted">Tap an item to add</span></div><div className="menu-grid">{s.menu.filter(m=>!m.archived&&(!s.settings.hideUnavailable||itemAvailable(s,m.id,order.mode))&&(ui.category==='All items'||m.category===ui.category)&&m.name.toLowerCase().includes(ui.search.toLowerCase())).map(m=><div className="menu-choice" key={m.id}><button className={`food-card ${'food-'+dietClass(m)}`} onClick={()=>quickAdd(m)} disabled={busy||order.status!=='open'||invoices.length>0||!itemAvailable(s,m.id,order.mode)}><FoodType item={m}/><h4>{m.name}</h4><small>{m.category}</small>{!itemAvailable(s,m.id,order.mode)&&<span className="unavailable-label">Currently unavailable</span>}</button>
 {(m.variants.length>1||m.modifiers.length>0)&&<button className="item-options" aria-label={'Options for '+m.name} disabled={busy||order.status!=='open'||invoices.length>0||!itemAvailable(s,m.id,order.mode)} onClick={()=>{setItem(m);setModal('add');}}>Options</button>}
 </div>)}</div></section><section className="order-panel"><div className="panel-heading"><h3>Current order</h3><span className="badge">{order.lines.reduce((n,l)=>n+l.qty,0)} items</span></div><div className="guest-tabs">{['shared',...Array.from({length:order.guests},(_,i)=>`Guest ${i+1}`)].map(g=><button key={g} className={guest===g?'active':''} onClick={()=>setGuest(g)}>{g==='shared'?<><Users size={13}/> Shared</>:g}</button>)}</div><div className="order-lines">{visibleLines.map(l=><div key={l.id} className={`order-line ${l.held?'held':''}`}><div className="line-title"><DietMark item={s.menu.find(m=>m.id===l.menuId)}/><b>{l.name}</b><b>{money(l.price*l.qty)}</b></div><small>{l.modifier} {l.note&&`· ${l.note}`}</small><div className="line-controls"><select aria-label={`Guest for ${l.name}`} value={l.guest} disabled={invoices.length>0} onChange={e=>void send('edit',{orderId:order.id,lineId:l.id,guest:e.target.value})}><option value="shared">Shared</option>{Array.from({length:order.guests},(_,i)=><option key={i}>Guest {i+1}</option>)}</select><button title={l.held?'Release item':'Hold item'} disabled={invoices.length>0} onClick={()=>void send('edit',{orderId:order.id,lineId:l.id,held:!l.held})}>{l.held?'Release':'Hold'}</button><div className="stepper"><button aria-label={`Decrease ${l.name}`} disabled={invoices.length>0||busy||l.qty===0} onClick={()=>{if(l.qty===1||l.qty<=l.sent){setError('');setPreview(l.id);setReduction('one');setModal('cancelItem');return;}void send('edit',{orderId:order.id,lineId:l.id,qty:l.qty-1});}}><Minus size={12}/></button><b>{l.qty}</b><button aria-label={`Increase ${l.name}`} disabled={invoices.length>0||busy||!itemAvailable(s,l.menuId,order.mode)} onClick={()=>void adjustQuantity(l.id,l.qty+1,l.sent)}><Plus size={12}/></button></div></div><div className="line-state"><span>{l.sent>0&&l.qty!==l.sent?'KOT: '+l.sent+' → '+l.qty:l.held?'On hold':l.qty===l.sent?'Sent to kitchen':'Unsent changes'}</span><button disabled={invoices.length>0} onClick={()=>{const note=window.prompt('Preparation note',l.note);if(note!==null)void send('edit',{orderId:order.id,lineId:l.id,note});}}>Note</button><button disabled={invoices.length>0} onClick={()=>{setItem(s.menu.find(m=>m.id===l.menuId));setPreview(l.id);setModal('modifier');}}>Modifier</button>
 {l.qty>0&&<button className="cancel-item" disabled={busy||invoices.length>0||order.status!=='open'} onClick={()=>{setError('');setPreview(l.id);setReduction('all');setModal('cancelItem');}}>Cancel item</button>}
 </div>
 {cancelRequest?.lineId===l.id&&cancelRequest.actor===identity?.actor&&<div className="cancel-approval" role="status">
 <b>{cancelRequest.approved?'Approved — apply change':'Approval required'} · {l.qty} → {cancelRequest.qty}</b>
 <p>Item stays on the bill until the change is applied. Then send KOT.</p>
 {!cancelRequest.approved&&<form onSubmit={e=>{e.preventDefault();const form=e.currentTarget;const pin=String(new FormData(form).get('ownerPin'));form.reset();void completeCancellation(pin);}}>
 <input name="ownerPin" aria-label="Owner PIN" placeholder="Owner PIN" type="password" autoComplete="off" inputMode="numeric" required pattern="[0-9]{4,12}"/>
 <button disabled={busy}>Approve &amp; apply</button></form>}
 <button disabled={busy} onClick={()=>void completeCancellation()}>{cancelRequest.approved?'Apply change':'Apply after approval'}</button>
 <button onClick={()=>navigate('/approvals')}>Open Approvals</button>
 </div>}
 </div>)}{!visibleLines.length&&!pendingCancellations&&<div className="empty"><UtensilsCrossed size={38}/><h3>Good food starts here</h3><p>Add your first menu item.</p></div>}</div><div className="order-summary">{pendingCancellations>0&&<p className="pending-cancellations" role="status">Send KOT to notify the kitchen of {pendingCancellations} cancellation{pendingCancellations===1?'':'s'}.</p>}<div className="grand-total"><b>Total</b><strong>{money(subtotal-discount+tax)}</strong></div><div className="order-buttons"><Button variant="secondary" disabled={busy||invoices.length>0||affected.length>0} onClick={()=>void send('kot',{orderId:order.id}).then(n=>n&&setNotice(n.tickets.some(t=>t.orderId===order.id&&!s.tickets.some(old=>old.id===t.id))?'KOT saved. Kitchen and counter copies queued.':'No kitchen changes sent. Check Approvals for pending cancellations.'))}><Flame size={16}/> Send KOT</Button><Button disabled={busy||(!identity?.permissions.includes('billing')&&!identity?.permissions.includes('owner-verified'))||!visibleLines.length} onClick={()=>setModal(invoices.length?'pay':'split')}><ReceiptText size={16}/>{invoices.length?'Collect payment':'Bill & pay'}</Button></div><small>Ctrl + Enter to send · {s.settings.printingMode==='physical'?'Windows printer queues':'Simulation'}</small></div></section></div>:<div className="empty panel"><TableArt/><h2>Pick a table to get started</h2><Button onClick={()=>navigate('/')}>View table map <ArrowRight size={17}/></Button></div>}</>}
 {path==='/orders'&&<><div className="panel padded"><h2>Waiter bill requests</h2>{(s.billRequests||[]).map(b=><div className="list-row" key={b.id}><span><b>{s.orders.find(o=>o.id===b.orderId)?.table} � Separate guest bills</b><small>{b.actor} � {b.status}</small></span>{b.status==="pending"&&identity?.permissions.includes("bill-ack")&&<Button disabled={busy} onClick={()=>void send("billAck",{requestId:b.id})}>Acknowledge request</Button>}<Button variant="secondary" onClick={()=>{setSelected(b.orderId);navigate("/order");}}>Open guest billing</Button></div>)}{!s.billRequests?.length&&<p>No waiter bill requests.</p>}</div><PageTitle title="Orders" subtitle="Find running orders and issued receipts."/>
 <div className="order-filters">
  <Field label="Table or order number"><input type="search" value={orderSearch} onChange={e=>setOrderSearch(e.target.value)}/></Field>
  <Field label="Service channel"><select value={orderChannel} onChange={e=>setOrderChannel(e.target.value)}><option value="">All orders</option>{salesChannels.map(channel=><option key={channel} value={channel}>{channel}{channel==='Swiggy'||channel==='Zomato'?' (manual)':''}</option>)}</select></Field>
  <Field label="Order status"><select value={orderStatus} onChange={e=>setOrderStatus(e.target.value)}><option value="">All statuses</option>{['Active','Items on hold','Billed','Partially paid','Paid','cancelled'].map(status=><option key={status}>{status}</option>)}</select></Field>
  <Field label="Business date"><input type="date" value={orderDate} onChange={e=>setOrderDate(e.target.value)}/></Field>
 </div>
 <p className="muted">Swiggy and Zomato order feeds: Not connected. Entries for those channels are manual.</p>
 {!orderRows.length&&<Empty text="No orders match these filters."/>}
 <div className="panel order-table-scroll"><table><thead><tr><th>Order / table</th><th>Service</th><th>Guests</th><th>Value before tax</th><th>Status</th><th/></tr></thead><tbody>{orderRows.map(({row:o,bills,status})=><tr key={o.id}><td><b>{tableName(o.table)}</b><small>{o.id}</small><small>{new Date(o.created).toLocaleString('en-IN')}</small></td><td>{o.mode} · {o.waiter}</td><td>{o.guests}</td><td>{money(o.lines.reduce((n,l)=>n+l.qty*l.price,0))}</td><td><span className={`badge ${o.status==='open'?'orange':''}`}>{status}</span></td><td><Button variant="ghost" onClick={()=>{setSelected(o.id);navigate('/order');}}>View <ArrowRight size={15}/></Button>{bills.map(i=><Button key={i.id} variant="ghost" onClick={()=>{setPreview(receipt(i));setModal('preview');}}>Receipt {i.guest}</Button>)}</td></tr>)}</tbody></table></div><h2>Issued invoices</h2><div className="panel"><table><thead><tr><th>Invoice</th><th>Guest</th><th>Total</th><th>Collected</th><th>Refunds</th><th/></tr></thead><tbody>{s.invoices.map(i=><tr key={i.id}><td>{i.id}</td><td>{i.guest}</td><td>{money(i.total)}</td><td>{money(paid(i))}</td><td>{money(i.refunds.reduce((n,r)=>n+r.amount,0))}</td><td><Button variant="ghost" onClick={()=>{setInvoiceId(i.id);setSelected(i.orderId);setModal('pay');}}>Payment</Button><Button variant="ghost" disabled={!identity?.permissions.includes('refund-record')} title={!identity?.permissions.includes('refund-record')?'Explicit permission required':undefined} onClick={()=>{setInvoiceId(i.id);setModal('refund');}}>Refund correction</Button></td></tr>)}</tbody></table>{!s.invoices.length&&<Empty text="Invoices appear after billing an order."/>}</div></>}
 {path==='/kots'&&<><PageTitle title="Kitchen tickets & print queue" subtitle="Incremental preparation changes. Two independently tracked copies per station."/><div className="alert">Development printer simulation · hardware routing is not verified. Delivery-unknown jobs require an explicit reprint decision.</div><div className="panel"><table><thead><tr><th>Ticket</th><th>Copy / routing</th><th>Changes</th><th>Status</th><th>Actions</th></tr></thead><tbody>{s.jobs.map(j=>{const t=s.tickets.find(t=>t.id===j.ticketId)!;return <tr key={j.id}><td><b>{t.number}</b><small>{t.tableName||t.table} · {t.waiter} · {new Date(t.time).toLocaleTimeString()}</small></td><td>{j.copy}<small>{t.station} · {j.copy==='KITCHEN'?s.settings.kitchenPrinter:s.settings.counterPrinter}</small></td><td>{t.changes.map((l,k)=><small key={k}><DietMark diet={l.foodType}/> {l.action} {l.qty} × {l.name}{l.oldQty!==undefined?' · Old '+l.oldQty+' → New '+l.newQty:''}</small>)}</td><td><span className={`badge ${j.status==='printed'?'':'orange'}`}>{j.status==='delivery-unknown'?'outcome unknown':j.status==='submitted'?'submitted to Windows':j.status}</span><small>{j.printingMode||'legacy simulation'} � {j.printer}</small>{j.error&&<small role="alert">{j.error}</small>}<small>{j.attempts} attempts · {j.reprints} reprints</small></td><td><div className="row-actions"><Button variant="ghost" onClick={()=>{setPreview(ticketHTML(t,j,s.settings.timezone));setModal('preview');}}>Preview</Button><Button variant="secondary" disabled={busy||j.status==='submitting'||j.status==='queued'||!identity?.permissions.includes('print-reprint')} title={!identity?.permissions.includes('print-reprint')?'Manager permission required':undefined} onClick={()=>void printJob(j)}>Audited reprint</Button></div></td></tr>;})}</tbody></table>{!s.jobs.length&&<Empty text="Send your first KOT to create kitchen and counter jobs."/>}</div></>}
 {path==='/shift'&&(identity?.permissions.includes('shift')||identity?.permissions.includes('owner-verified'))&&<><PageTitle title="Cash drawer & shifts" subtitle="A clear account of every rupee in your drawer."/><div className="stats-grid"><Stat title="Opening float" value={money(shift?.opening||0)} color="teal" icon={<Wallet/>} caption="Current shift"/><Stat title="Expected cash" value={money(shift?(shift.expected??expectedCash(s,shift)):0)} color="orange" icon={<Wallet/>} caption="Physical cash only"/><Stat title="Cash movements" value={String(shift?.movements.length||0)} color="blue" icon={<ArrowRight/>} caption="Paid in, out and drops"/><Stat title="Shift status" value={shift?'Open':'Closed'} color="purple" icon={<Clock/>} caption="Cloud delivery shown in Diagnostics"/></div><div className="heading-actions"><Button onClick={()=>setModal(shift?'cash':'openShift')}>{shift?'Record movement':'Open shift'}</Button>{shift&&<Button variant="secondary" onClick={()=>setModal('closeShift')}>Close & declare cash</Button>}</div><h2>Shift history</h2><div className="panel"><table><thead><tr><th>Opened</th><th>Opening</th><th>Expected</th><th>Counted</th><th>Variance</th><th>State</th><th>Shift collections</th><th/></tr></thead><tbody>{s.shifts.map(sh=><tr key={sh.id}><td>{new Date(sh.opened).toLocaleString('en-IN')}</td><td>{money(sh.opening)}</td><td>{sh.closed&&sh.expected===undefined?'?':money(sh.expected??expectedCash(s,sh))}</td><td>{sh.counted===undefined?'—':money(sh.counted)}</td><td className={sh.variance?'error':''}>{sh.variance===undefined?'—':money(sh.variance)}</td><td><span className="badge">{sh.closed?'Closed':'Open'}</span><small>Stored locally · {sh.review||'Awaiting declaration / review'}</small></td><td>{sh.closed?<ShiftPaymentSummary collections={sh.collections}/>: '?'}</td><td>{sh.closed&&sh.variance!==undefined&&sh.variance!==0&&canReviewShift&&<Button variant="ghost" onClick={()=>{setPreview(sh.id);setModal('review');}}>Manager review</Button>}</td></tr>)}</tbody></table></div><h2>Current movements</h2><div className="panel">{shift?.movements.map(m=><div className="list-row" key={m.id}><b>{m.kind}</b><span>{m.reason}</span><b>{money(m.amount)}</b></div>)||<Empty text="Open a shift to record drawer movements."/>}</div></>}
 {path==='/approvals'&&<Approvals state={s} onState={accept}/>}
 {path==='/reports'&&<DesktopReports state={s} identity={identity}/>}
 {path==='/menu'&&<><MenuCreate send={send}/><PageTitle title="Menu & modifiers" subtitle="Local menu administration · invoice snapshots preserve previously issued prices."/><div className="panel"><table><thead><tr><th>Item</th><th>Category / station</th><th>Price</th><th>Modifiers</th><th>Availability</th><th/></tr></thead><tbody>{s.menu.map(m=><tr key={m.id}><td><b><DietMark item={m}/> {m.icon} {m.name}</b><small>{menuDiet(m)} · {m.eligible?'Pluxee eligible':'Not Pluxee eligible'}</small></td><td>{m.category}<small>{m.station}</small></td><td>{money(m.price)}</td><td>{m.modifiers.map(x=>x.name).join(', ')}</td><td><span className="badge">{m.archived?'Removed':m.active?'Available':'Unavailable'}</span></td><td>{!m.archived&&<><Button variant="ghost" onClick={()=>{setItem(m);setModal('menu');}}>Edit</Button><Button variant="ghost" onClick={()=>{setItem(m);setModal('removeMenu');}}>Remove from menu…</Button></>}</td></tr>)}</tbody></table></div></>}
 {path==='/connect-waiter'&&<ConnectWaiter/>}
 {path==='/settings'&&<><PageTitle title="Outlet settings" subtitle="Manage receipt details and tax rates for new bills."/><ActivationPanel {...activation} settings/><PrinterSettings state={s} send={send} busy={busy} commandError={error}/><div className="report-grid"><form className="panel padded form-stack" onSubmit={async e=>{const f=readForm(e);if(await send('settings',{restaurant:f.restaurant,taxBps:Math.round(Number(f.tax)*100)+Math.round(Number(f.extraTax||0)*100),discountBps:Math.round(Number(f.discount)*100),timezone:f.timezone,businessDayCutoff:Number(f.businessDayCutoff),hideUnavailable:f.hideUnavailable==='on',billPrint:{manager:String(f.managerName||''),extraName:String(f.extraName||''),extraBps:Math.round(Number(f.extraTax||0)*100),address:String(f.billAddress||''),gstin:String(f.billGstin||''),splitGst:f.splitGst==='on'}}))setNotice('Settings saved locally.');}}><h3>Restaurant & tax</h3><Field label="Restaurant timezone (IANA)"><input name="timezone" defaultValue={s.settings.timezone||'Asia/Kolkata'} required/></Field><Field label="Business-day cutoff (minutes after midnight)"><input name="businessDayCutoff" type="number" min="0" max="1439" step="1" defaultValue={s.settings.businessDayCutoff??0} required/></Field><Field label="Restaurant name"><input name="restaurant" defaultValue={s.settings.restaurant} required/></Field><Field label="Manager name (Name on bill)"><input name="managerName" maxLength={80} defaultValue={s.settings.billPrint?.manager}/></Field><small>Cashier is the staff member who issues the bill.</small><Field label="Address on customer bills"><textarea name="billAddress" maxLength={400} rows={3} defaultValue={s.settings.billPrint?.address}/></Field><Field label="GSTIN on customer bills (clear to remove)"><input name="billGstin" maxLength={15} defaultValue={s.settings.billPrint?.gstin}/></Field><label><input type="checkbox" name="splitGst" defaultChecked={s.settings.billPrint?.splitGst}/> Split base tax equally into CGST and SGST</label><Field label="Base tax (%) · combined CGST + SGST if split"><input name="tax" type="number" min="0" max="100" step="0.01" defaultValue={(s.settings.taxBps-(s.settings.billPrint?.extraBps||0))/100}/></Field>
<Field label="Additional tax name (optional)"><input name="extraName" maxLength={32} defaultValue={s.settings.billPrint?.extraName}/></Field>
<Field label="Additional tax (%)"><input name="extraTax" type="number" min="0" max="100" step="0.01" defaultValue={(s.settings.billPrint?.extraBps||0)/100||''}/></Field>
<small>Both rates apply to all items after discounts. Clear both additional fields to remove the extra tax. A new branch tax rate replaces the combined rate.</small><Field label="Discount (%) — new invoices only"><input name="discount" type="number" min="0" max="100" step="0.01" defaultValue={s.settings.discountBps/100}/></Field><label><input type="checkbox" name="hideUnavailable" defaultChecked={s.settings.hideUnavailable}/> Hide unavailable items while ordering</label><Button type="submit" disabled={busy}>Save settings</Button></form><div className="panel padded"><h3>Connection & integrations</h3><div className="list-row"><span>Local storage</span><b>{window.dinedesk?'SQLite hub':'SQLite shared hub'}</b></div><CloudDelivery/><p className="muted">Accepted commands, deduplication records, domain events, outbox entries and print jobs commit together. Realtime is not used as an offline sync engine.</p><h3>Cloud owner access</h3><CloudLogin/><DataMigration/><h3>Audit log</h3>{s.audit.slice(-8).reverse().map((a,i)=><div className="list-row" key={i}><span>{a.action}<small>{a.reason}</small></span><small>{new Date(a.time).toLocaleTimeString()}</small></div>)}</div></div></>}
 </main><footer className="app-footer"><span><i className="dot"/>All changes saved locally</span> {binding?<span className="pos-expiry">Subscription expiry <strong>{expiryDate||'Checking…'}</strong></span>:<span>DineDesk POS · Development starter <span className="badge orange">DEMO</span></span>}</footer></div>
 <Dialog open={!!modal} onClose={()=>setModal('')} title={({openShift:'Open your shift',newTable:'Start a new order',move:'Move table session',cancelItem:'Cancel item',add:'Add to order',modifier:'Change preparation modifier',split:'Split bill preview',pay:'Collect payment',preview:'80 mm print preview',cash:'Record cash movement',closeShift:'Closing cash declaration',review:'Manager variance review',menu:'Edit menu item',refund:'Refund correction'} as Record<string,string>)[modal]||'DineDesk'}>
 {modal==='openShift'&&<form className="form-stack" onSubmit={async e=>{const f=readForm(e);if(await send('shiftOpen',{opening:toPaise(f.opening)}))setModal('');}}><p className="muted">Count the physical cash float before opening. Non-cash payments are reported separately.</p><Field label="Opening cash (₹)"><input name="opening" type="number" min="0" step="0.01" defaultValue="2000" required/></Field><Button disabled={busy}>Open cash shift</Button></form>}
 {modal==='newTable'&&<form className="form-stack" onSubmit={e=>{const f=readForm(e);void openTable(String(f.table),Number(f.guests));}}><Field label="Table / service"><select name="table">{(s.settings.enabledChannels||salesChannels).filter(c=>c!=='Dine-in').map(c=><option key={c} value={c}>{c}{c==='Swiggy'||c==='Zomato'?' (manual entry)':''}</option>)}{floor.filter(t=>!t.disabled&&!occupied.has(t.id)).map(t=><option key={t.id} value={t.id}>{tableName(t.id)}</option>)}</select></Field><Field label="Number of guests"><input name="guests" type="number" min="1" max="12" defaultValue="2"/></Field><Button disabled={busy}>Start order</Button></form>}
 {modal==='move'&&order&&<form className="form-stack" onSubmit={async e=>{const f=readForm(e);if(await send('move',{orderId:order.id,table:f.table}))setModal('');}}><Field label="Available destination"><select name="table">{floor.filter(t=>!t.disabled&&!occupied.has(t.id)).map(t=><option key={t.id} value={t.id}>{tableName(t.id)}</option>)}</select></Field><Button disabled={busy}>Move session</Button></form>}
 {modal==='cancelItem'&&order&&cancelling&&<form className="form-stack" onSubmit={async e=>{
  e.preventDefault();
  const qty=reduction==='all'?0:cancelling.qty-1;
  if(await adjustQuantity(cancelling.id,qty,cancelling.sent)){
   setModal('');
   if(qty!==cancelling.sent)setNotice('Quantity updated. Click Send KOT to notify the kitchen.');
  }
 }}>
 <h3>{reduction==='one'&&cancelling.qty>1?'Are you sure you want to remove one portion?':'Are you sure you want to cancel this item?'}</h3>
 <p><strong>{cancelling.name}</strong> · {tableName(order.table)} · Qty {cancelling.qty} → {reduction==='all'?0:cancelling.qty-1}</p>
 {error&&<p role="alert">{error}</p>}
 <div className="heading-actions"><Button type="button" variant="secondary" onClick={()=>setModal('')}>Keep item</Button>
 <Button disabled={busy||!cancelling.qty||invoices.length>0}>{reduction==='one'&&cancelling.qty>1?'Yes, remove one':'Yes, cancel item'}</Button></div>
 </form>}
 {modal==='add'&&item&&order&&<form className="form-stack" onSubmit={async e=>{const f=readForm(e);if(await send('add',{orderId:order.id,menuId:item.id,variant:f.variant,modifier:f.modifier,qty:Number(f.qty),guest,note:f.note}))setModal('');}}><div className="item-dialog"><div><FoodType item={item}/><h3>{item.name}</h3><b>{money(item.price)}</b></div></div><Field label="Variant"><select name="variant">{item.variants.map(v=><option key={v.name} value={v.name}>{v.name} {v.extra?`+${money(v.extra)}`:''}</option>)}</select></Field><Field label="Modifier"><select name="modifier"><option value="">No extra modifier</option>{item.modifiers.map(m=><option key={m.name} value={m.name}>{m.name} {m.extra?`+${money(m.extra)}`:''}</option>)}</select></Field><Field label="Quantity"><input name="qty" type="number" min="1" max="100" defaultValue="1"/></Field><Field label="Kitchen note"><input name="note" placeholder="e.g. mild spice" maxLength={200}/></Field><p className="muted">Assigned to {guest==='shared'?'all guests, equally shared':guest}.</p>{!itemAvailable(s,item.id,order.mode)&&<p role="alert" className="error">Currently unavailable for {order.mode}.</p>}<Button disabled={busy||!itemAvailable(s,item.id,order.mode)}>Add item <Plus size={16}/></Button></form>}
 {modal==='modifier'&&item&&order&&<form className="form-stack" onSubmit={async e=>{const f=readForm(e);if(await send('edit',{orderId:order.id,lineId:preview,modifier:f.modifier}))setModal('');}}><p>Sent preparation changes create a cancellation and replacement in the next KOT.</p><Field label="New modifier"><select name="modifier">{item.modifiers.map(m=><option key={m.name}>{m.name}</option>)}</select></Field><Button disabled={busy}>Save preparation change</Button></form>}
 {modal==='split'&&order&&<SplitPreview state={s} order={order} send={send} done={()=>{setInvoiceId('');setModal('pay');}}/>}
 {modal==='pay'&&<div className="form-stack"><Field label="Issued invoice"><select value={invoice?.id||''} onChange={e=>setInvoiceId(e.target.value)}>{(invoices.length?invoices:s.invoices).map(i=><option key={i.id} value={i.id}>{i.id} · {i.guest} · {money(paymentDue(i))} due</option>)}</select></Field>{invoice&&<Button variant="secondary" disabled={busy} onClick={()=>void send('billPrint',{invoiceId:invoice.id}).then(n=>n&&setNotice('Customer bill job saved for the billing counter. See KOT & printing for status.'))}>Print customer bill</Button>}{invoice?<PaymentForm allowMock={import.meta.env.DEV&&activation.status?.state!=='activated'&&!identity?.policyVersion} enabledTenders={s.settings.enabledTenders} key={`${invoice.id}-${invoice.payments.length}`} invoice={invoice} send={send} onReceipt={()=>{setPreview(receipt(invoice));setModal('preview');}}/>:<p>No issued invoice. Send KOT and issue a bill first.</p>}</div>}
 {modal==='preview'&&<><iframe title="Receipt preview" sandbox="" srcDoc={preview} style={{width:"100%",height:"min(60vh, 600px)",border:0}}/><p className="muted">Preview only. Use Print customer bill or the tracked print queue to submit to the saved Windows printer.</p></>}
 {modal==='cash'&&<form className="form-stack" onSubmit={async e=>{const f=readForm(e);if(await send('cash',{kind:f.kind,amount:toPaise(f.amount),reason:f.reason}))setModal('');}}><Field label="Movement type"><select name="kind"><option value="paid-in">Paid in</option><option value="paid-out">Paid out</option><option value="drop">Drawer drop</option></select></Field><Field label="Amount (₹)"><input name="amount" type="number" min="0.01" step="0.01" required/></Field><Field label="Reason"><input name="reason" required/></Field><Button disabled={busy}>Save movement</Button></form>}
 {modal==='closeShift'&&shift&&(identity?.permissions.includes('shift')||identity?.permissions.includes('owner-verified'))&&<ShiftDeclaration key={shift.id} state={s} shift={shift} busy={busy} close={async denominations=>{if(await send('shiftClose',{denominations}))setModal('');}}/>}
 {modal==='review'&&canReviewShift&&s.shifts.filter(sh=>sh.id===preview&&sh.closed).map(sh=><form key={sh.id} className="form-stack" onSubmit={async e=>{const f=readForm(e);if(await send('review',{shiftId:sh.id,reason:f.reason}))setModal('');}}><ClosedShiftFigures shift={sh}/><Field label="Manager review note"><input name="reason" required/></Field><Button disabled={busy}>Record review</Button></form>)}
 {modal==='removeMenu'&&item&&<form className="form-stack" onSubmit={async event=>{const f=readForm(event);if(await send('menu',{menuId:item.id,archive:true,reason:f.reason}))setModal('');}}>
 <h3><DietMark item={item}/> Remove {item.name} from {binding?.branchName||'this branch'}?</h3><p>New orders on this branch only · {salesChannels.join(', ')}. Past orders, bills and KOTs keep this item.</p>
 <Field label="Reason"><input name="reason" required maxLength={500}/></Field><Button variant="destructive" disabled={busy}>Remove from menu</Button>
 </form>}
 {modal==='menu'&&item&&<form className="form-stack" onSubmit={async e=>{const f=readForm(e);if(await send('menu',{menuId:item.id,name:f.name,...(f.foodType?{foodType:f.foodType}:{}),price:toPaise(f.price),active:f.active==='on',eligible:f.eligible==='on',...(f.modifier?{modifierName:f.modifier,modifierExtra:toPaise(f.extra)}:{})}))setModal('');}}><Field label="Diet"><select name="foodType" defaultValue={menuDiet(item)==='Needs review'?'':menuDiet(item)}>{menuDiet(item)==='Needs review'&&<option value="">Needs review</option>}{foodTypes.map(type=><option key={type}>{type}</option>)}</select></Field><Field label="Name"><input name="name" defaultValue={item.name} required/></Field><Field label="Price (₹)"><input name="price" type="number" min="0.01" step="0.01" defaultValue={item.price/100}/></Field><label><input type="checkbox" name="active" defaultChecked={item.active}/> Available</label><label><input type="checkbox" name="eligible" defaultChecked={item.eligible}/> Pluxee eligible (illustrative)</label><Field label="Add modifier (optional)"><input name="modifier"/></Field><Field label="Modifier extra (₹)"><input name="extra" type="number" min="0" step="0.01" defaultValue="0"/></Field><Button disabled={busy}>Save menu item</Button></form>}
 {modal==='refund'&&invoice&&<form className="form-stack" onSubmit={async e=>{const f=readForm(e);if(await send('refund',{invoiceId:invoice.id,paymentId:f.paymentId,amount:toPaise(f.amount),reason:f.reason}))setModal('');}}><p>Records a manual refund correction. It does not initiate a provider refund or alter the locked invoice.</p><Field label="Original payment"><select name="paymentId">{invoice.payments.filter(p=>p.status==='succeeded').map(p=><option key={p.id} value={p.id}>{p.method} · {money(p.amount)}</option>)}</select></Field><Field label="Refund amount (₹)"><input name="amount" type="number" min="0.01" step="0.01" required/></Field><Field label="Reason / external refund reference"><input name="reason" required/></Field><Button disabled={busy}>Record correction</Button></form>}
 </Dialog></div>;
}
function Stat({title,value,color,icon,caption}:{title:string;value:string;color:string;icon:ReactNode;caption:string}){return <div className="stat"><div><span>{title}</span><strong>{value}</strong><small>{caption}</small></div><span className={`stat-icon ${color}`}>{icon}</span></div>;}
function PageTitle({title,subtitle}:{title:string;subtitle:string}){return <div className="page-heading"><div><div className="eyebrow">DINE DESK WORKSPACE</div><h1>{title}</h1><p>{subtitle}</p></div></div>;}
function Empty({text}:{text:string}){return <div className="empty"><ReceiptText size={30}/><p>{text}</p></div>;}
function SplitPreview({state,order,send,done}:{state:State;order:Order;send:(t:Command['type'],p:Record<string,unknown>)=>Promise<State|undefined>;done:()=>void}){
 const [mode,setMode]=useState('whole');const [allocations,setAllocations]=useState<Record<string,number[]>>(()=>Object.fromEntries(order.lines.map(l=>[l.id,Array.from({length:order.guests},(_,i)=>i===0?l.qty:0)])));const [localError,setLocalError]=useState('');
 let previews:Invoice[]=[];let previewError='';try{previews=previewInvoices(state,order,mode,allocations);}catch(e){previewError=e instanceof Error?e.message:'Invalid allocation';}
 return <div className="form-stack"><div className="tabs">{[['whole','Whole table'],['guests','By guest / equal shared'],['custom','By item quantity']].map(([v,label])=><button key={v} className={mode===v?'active':''} onClick={()=>setMode(v)}>{label}</button>)}</div><p className="muted">Shared items are divided equally with deterministic paise rounding. Billing allocations never create kitchen tickets.</p>{mode==='custom'&&order.lines.filter(l=>l.qty>0).map(l=><div key={l.id} className="allocation"><b><DietMark item={state.menu.find(m=>m.id===l.menuId)}/> {l.name} · {l.qty} total</b>{Array.from({length:order.guests},(_,i)=><Field key={i} label={`Guest ${i+1}`}><input type="number" min="0" max={l.qty} value={allocations[l.id][i]} onChange={e=>setAllocations({...allocations,[l.id]:allocations[l.id].map((n,j)=>j===i?Number(e.target.value):n)})}/></Field>)}</div>)}<div className="panel padded">{previews.map(i=><div key={i.id}><div className="list-row"><b>{i.guest}</b><b>{money(i.total)}</b></div>{i.lines.map(l=><div className="list-row" key={l.lineId}><small><DietMark item={state.menu.find(m=>m.id===l.menuId)}/> {l.qty} × {l.name}</small><span>{money(l.total)}</span></div>)}</div>)}{previewError&&<p className="error">{previewError}</p>}</div>{localError&&<p className="error">{localError}</p>}<Button disabled={!!previewError} onClick={async()=>{setLocalError('');if(mode==='custom'&&order.lines.some(l=>allocations[l.id].reduce((a,b)=>a+b,0)!==l.qty)){setLocalError('Allocate exactly the full quantity of each item.');return;}if(await send('invoice',{orderId:order.id,mode,allocations}))done();}}>Issue locked invoice{mode==='whole'?'':'s'} <ArrowRight size={16}/></Button><small>Names, rates, tax and discount are snapshotted on issue. Send all held / unsent items first.</small></div>;
}
function PaymentForm({invoice,send,onReceipt,enabledTenders,allowMock}:{allowMock?:boolean;enabledTenders?:Tender[];invoice:Invoice;send:(t:Command['type'],p:Record<string,unknown>,id?:string)=>Promise<State|undefined>;onReceipt:()=>void}){
 const [method,setMethod]=useState<Tender>(enabledTenders?.[0]||'Cash');useEffect(()=>{if(enabledTenders&&!enabledTenders.includes(method))setMethod(enabledTenders[0]);},[enabledTenders?.join(',')]);const [verification,setVerification]=useState('manual');useEffect(()=>{if(!allowMock)setVerification('manual');},[allowMock]);const [working,setWorking]=useState(false);const due=paymentDue(invoice);const reserved=invoice.payments.filter(p=>['pending','unknown'].includes(p.status)).reduce((n,p)=>n+p.amount,0);
 const available=Math.max(0,due-reserved);
 const [entry,setEntry]=useState('');
 const [choice,setChoice]=useState('tip');
 const [partial,setPartial]=useState(false);
 const [status,setStatus]=useState('succeeded');
 const [problem,setProblem]=useState('');
 const received=Math.round(Number(entry)*100)||0;
 const amount=Math.min(received,available);
 const extra=Math.max(0,received-amount);
 const cash=method==='Cash';
 const canTip=method!=='Pluxee'&&!reserved&&status==='succeeded'&&verification==='manual';
 const tip=canTip&&choice==='tip'?extra:0;
 const change=cash&&choice==='change'?extra:0;
 const canSettle=!reserved&&status==='succeeded'&&verification==='manual'&&!invoice.credits?.length;
 const discount=amount>0&&amount<available&&canSettle&&!partial?available-amount:0;
 const valid=amount>0&&received<=10000000000&&extra===tip+change;
 const enter=(value:string)=>{setEntry(value);setChoice('tip');setProblem('');};
 return <>
 <div className="payment-overview">
  <div>Actual bill<strong>{money(invoice.total)}</strong></div>
  <div>Already paid<strong>{money(paid(invoice))}</strong></div>
  <div>Balance due<strong>{money(due)}</strong></div>
 </div>
 {settlementDiscount(invoice)>0&&<p>Settlement discount {money(settlementDiscount(invoice))} · Bill closed</p>}
 {reserved>0&&<p>{money(reserved)} pending confirmation. Available to collect {money(available)}.</p>}
 {available>0&&<form className="form-stack payment-entry" onSubmit={async e=>{
  e.preventDefault();if(working||!valid)return;
  const f=new FormData(e.currentTarget);
  setWorking(true);setProblem('');
  try{
   const id=crypto.randomUUID();
   let reference=String(f.get('reference')||'');
   if(verification==='mock')reference=(await new MockPaymentProvider().collect({idempotencyKey:id,amount,method})).reference;
   const saved=await send('pay',{invoiceId:invoice.id,method,verification,amount,received,tip,reference,status,...(discount?{orderId:invoice.orderId,settlementDiscount:discount,reason:"Settlement discount"}:{})},id);
   if(!saved)setProblem('Payment not confirmed. Check the bill and payment history before retrying.');
  }catch(e){setProblem(hubMessage(e));}finally{setWorking(false);}
 }}>
 <fieldset disabled={working}>
 <div className="tender-grid">{(enabledTenders||['Cash','UPI','Card','Pluxee'] as Tender[]).map(m=><button type="button" key={m} className={method===m?'active':''} onClick={()=>{setMethod(m);setStatus("succeeded");setVerification("manual");setChoice("tip");}}>{m}</button>)}</div>
 <div className="payment-inputs">
  <Field label="Customer pays (₹)"><input name="received" type="number" min="0.01" step="0.01" value={entry} placeholder="0.00" onChange={e=>enter(e.target.value)} required/></Field>
  <button type="button" onClick={()=>enter((available/100).toFixed(2))}>Exact amount</button>
 </div>
 <Field label="Settlement amount (₹)"><input name="amount" type="number" step="0.01" min="0.01" max={available/100} value={extra?(amount/100).toFixed(2):entry} placeholder="Enter a partial payment here" onChange={e=>enter(e.target.value)} required/></Field>
 {amount>0&&amount<available&&canSettle&&<div className="payment-extra">
  <label><input type="radio" name="short" checked={!partial} onChange={()=>setPartial(false)}/> Close bill with {money(available-amount)} discount</label>
  <label><input type="radio" name="short" checked={partial} onChange={()=>setPartial(true)}/> Split payment · keep {money(available-amount)} due</label>
 </div>}
 {extra>0&&<div className="payment-extra">
  <strong>Extra received {money(extra)}</strong>
  {canTip&&<label><input type="radio" name="extra" checked={choice==='tip'} onChange={()=>setChoice('tip')}/> Record {money(extra)} as tip</label>}
  {cash&&<label><input type="radio" name="extra" checked={choice==='change'} onChange={()=>setChoice('change')}/> Return {money(extra)} as change</label>}
  {!cash&&!canTip&&<span>Enter no more than {money(available)} for this payment.</span>}
 </div>}
 {!cash&&<><Field label="Recording workflow"><select value={verification} onChange={e=>setVerification(e.target.value)}><option value="manual">Manual · not provider-verified</option>{allowMock&&<option value="mock">Mock provider · simulated</option>}</select></Field><Field label="External reference"><input name="reference" required={verification==='manual'} placeholder="Transaction / terminal reference"/></Field><Field label="Payment status"><select name="status" value={status} onChange={e=>{setStatus(e.target.value);setChoice("tip")}}><option value="succeeded">Recorded success</option><option value="pending">Pending</option><option value="failed">Failed</option><option value="unknown">Unknown</option></select></Field></>}
 <div className="payment-breakdown" aria-live="polite">
  {discount>0&&<span>Settlement discount <b>−{money(discount)}</b></span>}
  <span>Applied to bill <b>{money(status==='succeeded'?amount:0)}</b></span>
  <span>Tip <b>{money(tip)}</b></span>
  {cash&&<span>Change to return <b>{money(change)}</b></span>}
  <span>Remaining balance <b>{money(due-discount-(status==='succeeded'?amount:0))}</b></span>
  {!discount&&amount>0&&amount<available&&status==='succeeded'&&<small>Partial payment. The bill stays open for the remaining balance.</small>}
 </div>
 {problem&&<p role="alert">{problem}</p>}
 </fieldset>
 {method==='Pluxee'&&<p className="demo-note">Eligible item amount: {money(invoice.lines.filter(l=>l.eligible).reduce((n,l)=>n+l.total,0))}. Real acceptance requires merchant onboarding and a supported integration.</p>}<Button disabled={!valid||working}>{discount?'Settle bill':'Record '+method+' payment'} · {money(amount+tip)} <Check size={16}/></Button></form>}{invoice.payments.map(p=><div className="list-row" key={p.id}><span><b>{p.method} · {money(p.amount)}</b><small>{p.status} · {p.verification} · {p.settlement}{!!p.tip&&' · tip '+money(p.tip)}{p.change>0&&` · change ${money(p.change)}`}</small><small>{p.reference}</small></span><CheckCheck size={17}/></div>)}<Button variant="secondary" onClick={onReceipt}>View receipt <ReceiptText size={16}/></Button></>;
}
function CloudLogin(){const [message,setMessage]=useState('');const [authenticated,setAuthenticated]=useState(false);const url=import.meta.env.VITE_SUPABASE_URL,key=import.meta.env.VITE_SUPABASE_ANON_KEY;return authenticated?<Reports state={sCloud()} cloud/>:<form className="form-stack" onSubmit={async e=>{e.preventDefault();if(!url||!key){setMessage('Cloud credentials are not configured. Local demo remains available.');return;}const f=new FormData(e.currentTarget);const {error}=await cloudClient(url,key).auth.signInWithPassword({email:String(f.get('email')),password:String(f.get('password'))});setMessage(error?error.message:'Owner authenticated.');if(!error)setAuthenticated(true);}}><Field label="Owner email"><input name="email" type="email" required/></Field><Field label="Password"><input name="password" type="password" required/></Field><Button variant="secondary">Sign in to Supabase</Button>{message&&<p className="muted">{message}</p>}<small>Local staff accounts are demo-only and separate from cloud owner identity.</small></form>;}


function sCloud():State{return {tenantId:'',outletId:'',revision:0,menu:[],tables:[],orders:[],tickets:[],jobs:[],invoices:[],shifts:[],settings:{restaurant:'Cloud reports',taxBps:0,discountBps:0,kitchenPrinter:'',counterPrinter:''},events:[],outbox:[],commands:{},audit:[]};}





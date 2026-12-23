import {useEffect,useState} from 'react';
import {useQueryClient} from '@tanstack/react-query';
import {Bell,Download} from 'lucide-react';
import {Dialog} from './ui';
type Prompt=Event&{prompt:()=>Promise<void>};
let pending:Prompt|undefined;
if(import.meta.env.MODE==='owner')window.addEventListener('appinstalled',()=>{pending=undefined});
if(import.meta.env.MODE==='owner'){
 window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();pending=e as Prompt;});
 if('serviceWorker' in navigator)void navigator.serviceWorker.register('/owner-sw.js',{updateViaCache:'none'}).catch(()=>{});
}
export function OwnerPwa({scope}:{scope:string}){
 const client=useQueryClient();
 const [state,set]=useState(navigator.onLine?'':'Offline · showing last available data');
 const [install,open]=useState(false);
 const [notices,read]=useState(false);
 const [alerts,update]=useState<string[]>([]);
 const [seen,mark]=useState('');
 useEffect(()=>{
  let timer=0;
  const reconnect=()=>{
   clearTimeout(timer);
   set('Back online · refreshing');
   void client.invalidateQueries({type:'active'});
   timer=window.setTimeout(()=>set(''),3500);
  };
  const offline=()=>{clearTimeout(timer);set('Offline · showing last available data')};
  addEventListener('offline',offline);addEventListener('online',reconnect);
  let start:number|undefined;
  function begin(e:TouchEvent){
   start=scrollY<=0&&e.touches.length===1&&e.target instanceof Element&&e.target.closest('.owner-content .od')&&!e.target.closest('input,button,select,a')?e.touches[0].clientY:undefined;
  }
  function end(e:TouchEvent){
   if(start!==undefined&&e.changedTouches[0].clientY-start>88&&scrollY<=0&&navigator.onLine){
    set('Refreshing');
    void client.invalidateQueries({type:'active'}).finally(()=>set(''));
   }
   start=undefined;
  }
  document.addEventListener('touchstart',begin,{passive:true});
  document.addEventListener('touchend',end);
  const check=()=>update(Array.from(document.querySelectorAll('.owner-main [role=alert],.owner-main [role=status],.subscription-toast'),el=>el.textContent||'').filter(Boolean));
  const observer=new MutationObserver(check);
  const main=document.querySelector('.owner-main');
  const header=document.querySelector('.owner-top');
  const resize=new ResizeObserver(([e])=>document.documentElement.style.setProperty('--owner-header',(e.target.getBoundingClientRect().height+14)+'px'));
  if(header)resize.observe(header);
  if(main)observer.observe(main,{childList:true,subtree:true,characterData:true});
  check();
  return ()=>{document.removeEventListener('touchstart',begin);document.removeEventListener('touchend',end);resize.disconnect();observer.disconnect();clearTimeout(timer);removeEventListener('offline',offline);removeEventListener('online',reconnect)};
 },[client,scope]);
 const standalone=matchMedia('(display-mode: standalone)').matches;
 return <>
  {state&&<div className="network" role="status">{state}</div>}
  {!standalone&&<button aria-label="Install DineDesk Owner" onClick={()=>{if(pending){void pending.prompt().catch(()=>open(true));pending=undefined}else open(true)}}><Download size={18}/></button>}
  <button aria-label="Notifications" className={alerts.length&&alerts.join()!==seen?'unread':''} onClick={()=>{read(true);mark(alerts.join())}}><Bell size={18}/></button>
  {notices&&<Dialog open title="Notifications" onClose={()=>read(false)}>{alerts.length?alerts.map((a,i)=><p key={i}>{a}</p>):<p>No current alerts.</p>}</Dialog>}
  {install&&<Dialog open title="Install DineDesk Owner" onClose={()=>open(false)}><p>On iPhone, open in Safari, tap Share, then Add to Home Screen. On Android, open the browser menu and choose Install app or Add to Home screen.</p></Dialog>}
 </>;
}

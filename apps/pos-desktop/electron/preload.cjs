const {contextBridge,ipcRenderer}=require('electron');
function invoke(channel,...args){
 return ipcRenderer.invoke(channel,...args).catch(error=>{
  const message=String(error?.message||'The local hub is unavailable.')
   .replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')
   .replace(/^TypeError: fetch failed$/,'Cannot reach the local hub. Check the connection and retry.');
  throw new Error(message);
 });
}
contextBridge.exposeInMainWorld('dinedesk',{staffControl:(path,body)=>invoke('staff:control',path,body),activation:input=>invoke('pos:activation',input),printers:()=>invoke('printers:list'),hubStatus:()=>invoke('hub:status'),setupPairing:()=>invoke('waiter:setup'),pairing:create=>invoke('waiter:pairing',create),importBusiness:(envelope,dryRun)=>invoke('business:import',envelope,dryRun),reports:query=>invoke('reports:read',query),staffDirectory:()=>invoke('staff:directory'),getSession:()=>invoke('staff:session'),signOut:()=>invoke('staff:logout'),signIn:(staff,pin)=>invoke('staff:login',staff,pin),read:()=>invoke('state:read'),execute:command=>invoke('command:execute',command)});


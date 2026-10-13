const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('dinedesk',{read:()=>ipcRenderer.invoke('state:read'),execute:command=>ipcRenderer.invoke('command:execute',command)});

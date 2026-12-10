'use strict';
const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('gateway',Object.freeze({
 read:()=>ipcRenderer.invoke('gateway:read'),
 write:data=>ipcRenderer.invoke('gateway:write',data),
 importBackup:()=>ipcRenderer.invoke('gateway:import'),
 exportBackup:()=>ipcRenderer.invoke('gateway:export')
}));

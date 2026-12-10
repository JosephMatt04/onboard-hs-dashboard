'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {app,BrowserWindow,ipcMain,dialog}=require('electron');
const MAX_BYTES=100*1024*1024;
const file=()=>path.join(app.getPath('userData'),'gateway-records.json');
const empty=()=>({contractors:[],permits:[],inductions:[]});
function validate(data){
 if(!data||typeof data!=='object'||!['contractors','permits','inductions'].every(k=>Array.isArray(data[k])&&data[k].length<=10000))throw Error('Invalid Contractor Gateway data');
 for(const k of ['contractors','permits','inductions'])for(const record of data[k]){
  if(!record||typeof record!=='object'||typeof record.id!=='string'||record.id.length>150)throw Error('Invalid '+k+' record');
 }
 if(Buffer.byteLength(JSON.stringify(data),'utf8')>MAX_BYTES)throw Error('Contractor Gateway records exceed the size limit');
 return data;
}
function importPayload(payload){
 const source=payload&&typeof payload==='object'&&payload.data&&typeof payload.data==='object'?payload.data:payload;
 const result={...empty(),contractors:source?.contractors,permits:source?.permits,inductions:source?.inductions||[]};
 return validate(result);
}
function read(){
 try{return {ok:true,data:validate(JSON.parse(fs.readFileSync(file(),'utf8')))}}catch(e){
  if(e.code==='ENOENT')return {ok:true,data:empty()};
  return {ok:false,error:'Could not read gateway records: '+e.message};
 }
}
function write(data){
 try{
  validate(data);
  const target=file();fs.mkdirSync(path.dirname(target),{recursive:true});
  const temp=target+'.tmp';
  if(fs.existsSync(target))fs.copyFileSync(target,target+'.previous.json');
  try{fs.writeFileSync(temp,JSON.stringify(data),{mode:0o600});fs.renameSync(temp,target)}
  finally{if(fs.existsSync(temp))fs.unlinkSync(temp)}
  return {ok:true};
 }catch(e){return {ok:false,error:'Save failed: '+e.message}}
}
let window;
app.whenReady().then(()=>{
 ipcMain.handle('gateway:read',()=>read());
 ipcMain.handle('gateway:write',(_event,data)=>write(data));
 ipcMain.handle('gateway:import',async()=>{
  const selected=await dialog.showOpenDialog(window,{title:'Import Onboard H&S backup (copy only)',filters:[{name:'JSON backup',extensions:['json']}],properties:['openFile']});
  if(selected.canceled||!selected.filePaths?.length)return {cancelled:true};
  try{
   const source=selected.filePaths[0],size=fs.statSync(source).size;
   if(size>MAX_BYTES)throw Error('Backup too large');
   const incoming=importPayload(JSON.parse(fs.readFileSync(source,'utf8')));
   const existing=read();
   if(!existing.ok)throw Error(existing.error);
   if(existing.data.contractors.length||existing.data.permits.length||existing.data.inductions.length)return {ok:false,error:'Gateway already has records. Export the current data before importing; importing will replace gateway data. Use a fresh installation or an approved migration procedure.'};
   const result=write(incoming);
   if(!result.ok)throw Error(result.error);
   return {ok:true,counts:{contractors:incoming.contractors.length,permits:incoming.permits.length,inductions:incoming.inductions.length}};
  }catch(e){return {ok:false,error:e.message}}
 });
 ipcMain.handle('gateway:export',async()=>{
  const records=read();if(!records.ok)return records;
  const selected=await dialog.showSaveDialog(window,{title:'Export Contractor Gateway backup',defaultPath:'Onboard-Contractor-Gateway-Backup.json',filters:[{name:'JSON backup',extensions:['json']}]});
  if(selected.canceled||!selected.filePath)return {cancelled:true};
  try{fs.writeFileSync(selected.filePath,JSON.stringify({app:'Onboard Contractor Gateway',exportedAt:new Date().toISOString(),data:records.data},null,2));return {ok:true}}
  catch(e){return {ok:false,error:e.message}}
 });
 window=new BrowserWindow({width:1280,height:840,minWidth:900,minHeight:600,backgroundColor:'#14191a',
  title:'Onboard Corrugated — Contractor Gateway',
  webPreferences:{preload:path.join(__dirname,'preload.js'),sandbox:true,contextIsolation:true,nodeIntegration:false,webSecurity:true}});
 window.setMenuBarVisibility(false);
 window.webContents.setWindowOpenHandler(()=>({action:'deny'}));
 const allowed=require('node:url').pathToFileURL(path.join(__dirname,'app','index.html')).href;
 window.webContents.on('will-navigate',(event,url)=>{if(url!==allowed)event.preventDefault()});
 window.loadFile(path.join(__dirname,'app','index.html'));
});
app.on('window-all-closed',()=>{if(process.platform!=='darwin')app.quit()});
module.exports={validate,importPayload,empty};

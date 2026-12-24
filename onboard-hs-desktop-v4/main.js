'use strict';
const {app, BrowserWindow, ipcMain, dialog, shell, Menu, session, clipboard} = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const MAX_DATA_BYTES = 300 * 1024 * 1024;
let mainWindow;
const dbFile = () => path.join(app.getPath('userData'), 'records.json');
function result(ok, data, error) { return {ok, data, error}; }
function readRecords() {
  try {
    if (!fs.existsSync(dbFile())) return result(true, null);
    const value = fs.readFileSync(dbFile(), 'utf8');
    const parsed = JSON.parse(value);
    if (!parsed || typeof parsed !== 'object' || !['risk','ssow','ppe','incidents','assets'].every(k => Array.isArray(parsed[k]))) {
      throw new Error('Saved records have an unexpected structure.');
    }
    return result(true, parsed);
  } catch(e) { return result(false, null, 'Could not read saved data: ' + e.message + '. Your files have not been changed.'); }
}
function writeRecords(data) {
  try {
    if (!data || typeof data !== 'object' || !['risk','ssow','ppe','incidents','assets'].every(k => Array.isArray(data[k])) || ((data.ppeStock !== undefined && !Array.isArray(data.ppeStock)) || (data.training !== undefined && !Array.isArray(data.training)))) throw new Error('Invalid register data');
    const text = JSON.stringify(data);
    if (Buffer.byteLength(text, 'utf8') > MAX_DATA_BYTES) throw new Error('Data file exceeds 300 MB');
    const directory = path.dirname(dbFile());
    fs.mkdirSync(directory, {recursive:true});
    const temp = dbFile() + '.tmp';
    const previous = dbFile() + '.previous.json';
    try {
      fs.writeFileSync(temp, text, {encoding:'utf8', flag:'w'});
      if (fs.existsSync(dbFile())) {
        const older = dbFile() + '.older.json';
        if (fs.existsSync(previous)) fs.copyFileSync(previous, older);
        fs.copyFileSync(dbFile(), previous);
      }
      fs.renameSync(temp, dbFile());
    } finally { if (fs.existsSync(temp)) fs.unlinkSync(temp); }
    makeBackup(data);
    return result(true);
  } catch(e) { return result(false, null, 'Could not save records: ' + e.message); }
}


/* Optional automatic backups into an IT-approved folder, including company OneDrive. */
const backupSettingsFile=()=>path.join(app.getPath('userData'),'backup-settings.json');
let backupFolder='';
let lastBackupAt='';
let lastBackupError='';
function loadBackupPreferences(){
 try {
  const saved=JSON.parse(fs.readFileSync(backupSettingsFile(),'utf8'));
  if(typeof saved.folder==='string')backupFolder=saved.folder;
 }catch{ /* No configured folder yet */ }
}
function backupStatus(){
 return {supported:true,folder:backupFolder,connected:Boolean(backupFolder&&fs.existsSync(backupFolder)),lastSuccess:lastBackupAt,lastError:lastBackupError};
}
function makeBackup(data){
 if(!backupFolder)return;
 try{
  if(!fs.existsSync(backupFolder)||!fs.statSync(backupFolder).isDirectory())throw new Error('Backup folder no longer exists');
  const payload=JSON.stringify({app:'Onboard Corrugated H&S Dashboard',version:2,exportedAt:new Date().toISOString(),data},null,2);
  const date=new Date().toISOString().slice(0,10);
  for(const name of ['onboard-hs-latest.json','onboard-hs-'+date+'.json']){
   const target=path.join(backupFolder,name);
   const tmp=target+'.tmp';
   fs.writeFileSync(tmp,payload,'utf8');
   fs.renameSync(tmp,target);
  }
  lastBackupAt=new Date().toISOString();lastBackupError='';
 }catch(e){lastBackupError=e.message}
}
async function chooseBackupFolder(){
 const choice=await dialog.showOpenDialog(mainWindow,{title:'Choose approved company OneDrive backup folder',properties:['openDirectory','createDirectory']});
 if(choice.canceled||!choice.filePaths?.length)return backupStatus();
 const dir=choice.filePaths[0];
 if(!fs.statSync(dir).isDirectory())throw Error('Please select a folder');
 backupFolder=dir;
 fs.mkdirSync(path.dirname(backupSettingsFile()),{recursive:true});
 fs.writeFileSync(backupSettingsFile(),JSON.stringify({folder:backupFolder},null,2),'utf8');
 const read=readRecords();
 if(read.ok&&read.data)makeBackup(read.data);
 return backupStatus();
}
function backupNow(){
 const read=readRecords();
 if(!read.ok||!read.data)return {...backupStatus(),lastError:'No saved dashboard records to back up'};
 if(!backupFolder)return {...backupStatus(),lastError:'Select an approved company folder first'};
 makeBackup(read.data);return backupStatus();
}

const {createSectionPin} = require('./section-pin');
const sectionPin=createSectionPin(path.join(app.getPath('userData'),'section-pin.json'));
const {createUpdates} = require('./updates');
const updates = createUpdates({app, dialog, getWindow:()=>mainWindow, settingsFile:path.join(app.getPath('userData'),'private-update-settings.json')});
const {createGithubDirectUpdates}=require('./github-direct-updates');
const githubUpdates=createGithubDirectUpdates({app,updateEngine:updates});
const {createLiveUiUpdates}=require('./live-ui-updates');
const bundledUi=path.join(__dirname,'app','index.html');
const liveUiUpdates=createLiveUiUpdates({app,getWindow:()=>mainWindow,bundledUi});
const {createOfficePreview}=require('./office-preview');
const previewSavedOfficeAttachment=createOfficePreview({readRecords,tempDirectory:()=>app.getPath('temp')});
const {createPadCapture}=require('./pad-capture');
const padCapture=createPadCapture({clipboard});
// Only the local dashboard's top-level renderer may arm or receive a signature.
function validPadSender(event){
 if(!mainWindow||mainWindow.isDestroyed()||event.sender!==mainWindow.webContents||event.senderFrame!==mainWindow.webContents.mainFrame)return false;
 const {pathToFileURL}=require('node:url');
 return [bundledUi,liveUiUpdates.liveFile].map(p=>pathToFileURL(p).href).includes(event.senderFrame.url);
}


async function savePermitPDF(html,reference){
 if(typeof html!=='string'||html.length>1000000||!html.startsWith('<!doctype html>'))throw Error('Invalid permit document');
 const safeName=String(reference||'permit').replace(/[^a-zA-Z0-9_-]/g,'-').slice(0,60);
 const choice=await dialog.showSaveDialog(mainWindow,{title:'Save permit as PDF',defaultPath:'Onboard-Permit-'+safeName+'.pdf',filters:[{name:'PDF document',extensions:['pdf']}]});
 if(choice.canceled||!choice.filePath)return {cancelled:true};
 const pdfWindow=new BrowserWindow({show:false,width:850,height:1100,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,webSecurity:true}});
 try{
  await pdfWindow.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent(html));
  const bytes=await pdfWindow.webContents.printToPDF({printBackground:true,pageSize:'A4'});
  fs.writeFileSync(choice.filePath,bytes);
  return {saved:true};
 }finally{if(!pdfWindow.isDestroyed())pdfWindow.destroy()}
}


/* Open a temporary viewing copy of a saved attachment in its Windows-associated app.
   No arbitrary paths or renderer-supplied bytes are accepted. Edits to this copy do
   not change the approved file stored in dashboard records. */
const previewCopyDir=()=>path.join(app.getPath('temp'),'Onboard-HS-Attachment-Views');
async function openSavedAttachment(section,id,index){
 try{
  if(typeof section!=='string'||typeof id!=='string'||!Number.isSafeInteger(index)||index<0)throw Error('Invalid attachment selection');
  const saved=readRecords();if(!saved.ok||!saved.data)throw Error('Saved attachments are unavailable');
  const record=Array.isArray(saved.data[section])?saved.data[section].find(item=>item.id===id):null;
  const attachment=record?.attachments?.[index];
  if(!attachment||typeof attachment.name!=='string'||typeof attachment.data!=='string')throw Error('Attachment not found');
  const ext=path.extname(attachment.name).toLowerCase();
  if(!['.pdf','.doc','.docx','.xls','.xlsx','.xlsm','.xlsb','.csv','.ods','.jpg','.jpeg','.png','.txt'].includes(ext))throw Error('Unsupported attachment format');
  const match=/^data:[^,]*;base64,([a-zA-Z0-9+/=]+)$/.exec(attachment.data);
  if(!match)throw Error('Invalid attachment encoding');
  const bytes=Buffer.from(match[1],'base64');
  if(bytes.length===0||bytes.length>15*1024*1024)throw Error('Attachment size is invalid');
  const dir=previewCopyDir();fs.mkdirSync(dir,{recursive:true});
  const filename='Onboard-view-'+require('node:crypto').randomUUID()+ext;
  const target=path.join(dir,filename);
  fs.writeFileSync(target,bytes,{flag:'wx',mode:0o600});
  const error=await shell.openPath(target);
  if(error)throw Error(error);
  return {ok:true,note:'Opened a temporary copy. Changes made in the external application will not update the dashboard attachment.'};
 }catch(e){return {ok:false,error:e.message}}
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width:1350, height:880, minWidth:850, minHeight:600,
    title:'Onboard Corrugated — Health & Safety Dashboard',
    icon:path.join(__dirname,'build','icon.png'),
    backgroundColor:'#f7f9f7',
    webPreferences:{preload:path.join(__dirname,'preload.js'),contextIsolation:true,nodeIntegration:false,sandbox:true,webSecurity:true}
  });
  mainWindow.setMenuBarVisibility(false);
  // Electron does not supply a default right-click menu for editable fields.
  // Offer native spelling suggestions without automatically changing safety wording.
  mainWindow.webContents.on('context-menu', (_event, params) => {
    if (!params.isEditable) return;
    const suggestions = (params.dictionarySuggestions || []).slice(0, 8);
    const entries = suggestions.map(word => ({
      label: word,
      click: () => mainWindow.webContents.replaceMisspelling(word)
    }));
    if (params.misspelledWord) {
      if (!suggestions.length) entries.push({label:'No spelling suggestions',enabled:false});
      entries.push({type:'separator'});
      entries.push({
        label:'Add to dictionary',
        click:() => mainWindow.webContents.session.addWordToSpellCheckerDictionary(params.misspelledWord)
      });
      entries.push({type:'separator'});
    }
    entries.push(
      {role:'undo'}, {role:'redo'}, {type:'separator'},
      {role:'cut'}, {role:'copy'}, {role:'paste'}, {role:'selectAll'}
    );
    Menu.buildFromTemplate(entries).popup({window:mainWindow});
  });
  mainWindow.webContents.setWindowOpenHandler(() => ({action:'deny'}));
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const allowed=new Set([require('node:url').pathToFileURL(bundledUi).href,require('node:url').pathToFileURL(liveUiUpdates.liveFile).href]);
    if(!allowed.has(url))event.preventDefault();
  });
  const padOwner=mainWindow.webContents.id;
  mainWindow.webContents.on('did-start-navigation',(_event,_url,_inPlace,isMainFrame)=>{if(isMainFrame)padCapture.cancelOwner(padOwner)});
  mainWindow.webContents.once('destroyed',()=>padCapture.cancelOwner(padOwner));
  mainWindow.loadFile(liveUiUpdates.activeUi());
  // Recovery shortcut if a refreshed interface fails: Ctrl+Shift+Alt+B restores the bundled UI.
  mainWindow.webContents.on('before-input-event',(_event,input)=>{
    if(input.type==='keyDown'&&input.control&&input.shift&&input.alt&&input.key.toLowerCase()==='b')liveUiUpdates.restore().catch(()=>{});
  });
}
app.whenReady().then(() => {
  // British English spelling, including in dynamically created dashboard forms.
  session.defaultSession.setSpellCheckerLanguages(['en-GB']);
  loadBackupPreferences();
  ipcMain.on('pin:status',(event)=>{event.returnValue=sectionPin.status()});
  ipcMain.handle('pin:verify',(_event,pin)=>sectionPin.verify(pin));
  ipcMain.handle('pin:configure',(_event,pin,sections,currentPin)=>sectionPin.configure(pin,sections,currentPin));
  ipcMain.handle('pin:lock',()=>{if(mainWindow&&!mainWindow.isDestroyed())padCapture.cancelOwner(mainWindow.webContents.id);return sectionPin.lock()});
  ipcMain.handle('pad:start',event=>validPadSender(event)&&mainWindow.isFocused()?padCapture.start(event.sender.id):{ok:false,error:'Open and focus the dashboard before capturing a signature.'});
  ipcMain.handle('pad:poll',(event,token)=>validPadSender(event)?mainWindow.isFocused()?padCapture.poll(event.sender.id,token):{ok:true,pending:true}:{ok:false,done:true,error:'Capture unavailable.'});
  ipcMain.handle('pad:cancel',(event,token)=>validPadSender(event)?padCapture.cancel(event.sender.id,token):{ok:false});
  ipcMain.handle('backup:status',()=>backupStatus());
  ipcMain.handle('backup:choose',()=>chooseBackupFolder());
  ipcMain.handle('backup:now',()=>backupNow());
  ipcMain.handle('permit:savepdf',(_event,html,reference)=>savePermitPDF(html,reference));
  ipcMain.handle('attachments:open',(_event,section,id,index)=>openSavedAttachment(section,id,index));
  ipcMain.handle('attachments:preview-pdf',async(_event,section,id,index)=>{
    try {
      const response=await previewSavedOfficeAttachment(section,id,index);
      return {...response, engineVersion:app.getVersion()};
    } catch (error) {
      return {ok:false,error:'Preview engine error: '+String(error?.message||error),engineVersion:app.getVersion()};
    }
  });
  ipcMain.on('records:read', (event) => {event.returnValue = readRecords();});
  ipcMain.on('records:write', (event, data) => {event.returnValue = writeRecords(data);});
  ipcMain.handle('records:location', () => path.dirname(dbFile()));
  app.on('web-contents-created', (_e, wc) => {wc.on('will-attach-webview',e=>e.preventDefault());});
  createWindow();
  // Interface updates now use the explicit Refresh dashboard button. Keep the
  // full Windows installer updater available on demand for native/runtime changes,
  // without offering installers for routine interface-only releases.
  ipcMain.handle('github-updates:status',()=>githubUpdates.status());
  ipcMain.handle('live-ui:status',()=>liveUiUpdates.status());
  ipcMain.handle('live-ui:refresh',()=>liveUiUpdates.refresh());
  ipcMain.handle('live-ui:restore',()=>liveUiUpdates.restore());
  ipcMain.handle('github-updates:check',()=>githubUpdates.check(true));
  ipcMain.handle('updates:status', () => updates.status());
  ipcMain.handle('updates:check', () => updates.check(true));
  ipcMain.handle('updates:choose', () => updates.chooseFolder());
  app.on('activate',()=>{if(BrowserWindow.getAllWindows().length===0)createWindow();});
});
app.on('window-all-closed',()=>{if(process.platform!=='darwin')app.quit();});

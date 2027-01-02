const { contextBridge, ipcRenderer } = require('electron');
const methods = [
  'books','collections','saveCollection','deleteCollection','setBookCollections','workspaceTabs','saveWorkspaceTabs','setRead','discover','autoCheck','setAutoCheck','detail','setShelfMembership','deleteBook','sample','updateBook','bookCover','fillBookMetadata','choose','chooseFolder','importPicked','releaseBatch','importFile','previewFile','previewWeb','openPreview','commit',
  'chapter','preload','enqueue','jobs','jobAction','refresh','addEdition','previewEdition','switchEdition','clearDownloads',
  'progress','style','saveStyle','ttsSettings','saveTtsSettings','ttsVoices','ttsSynthesize','ttsCancel','ttsPowerSave','search','marks','addMark','updateMark','exportMarks','deleteMark','readTime','copyText',
  'sources','sourceDefinition','saveSources','importSources','importSourceLink','searchWeb','savePreviewSource','exportSources','sourceEnabled','setSourcesEnabled','disableUnusableSources','deleteSources','restoreBuiltinSource','testSource','searchOnline','startOnlineSearch','cancelOnlineSearch','previewSource','cancelSourcePreview',
  'backup','restore','automaticBackups','openAutomaticBackups','restoreAutomaticBackup','exportBook','openLink','fullscreen','dataLocation','openDataLocation','testStatus'
];
const pendingWrites=new Set();
const writes=new Set(['progress','readTime','saveStyle','saveTtsSettings','saveWorkspaceTabs','setRead','addMark','updateMark','deleteMark','restore','restoreAutomaticBackup','setShelfMembership','openPreview']);
let beforeClose;
ipcRenderer.on('reader:prepare-close',async (_event,request)=>{
  try {
    await beforeClose?.();
    while(pendingWrites.size)await Promise.all([...pendingWrites]);
    ipcRenderer.send('reader:close-result',request,'');
  } catch(error) {ipcRenderer.send('reader:close-result',request,String(error?.message||error));}
});
contextBridge.exposeInMainWorld('readerApi', {
  ...Object.fromEntries(methods.map(name=>[name,(...args)=>{
    const work=ipcRenderer.invoke('reader:'+name,...args);
    if(writes.has(name)) {
      pendingWrites.add(work);
      work.then(()=>pendingWrites.delete(work),()=>pendingWrites.delete(work));
    }
    return work;
  }])),
  onOnlineSearch:callback=>{
    const listener=(_event,update)=>callback(update);
    ipcRenderer.on('reader:online-search',listener);
    return ()=>ipcRenderer.removeListener('reader:online-search',listener);
  },
  onBeforeClose:callback=>{
    beforeClose=callback;
    return ()=>{if(beforeClose===callback)beforeClose=undefined;};
  }
});

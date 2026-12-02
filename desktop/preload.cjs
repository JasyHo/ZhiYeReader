const { contextBridge, ipcRenderer } = require('electron');
const methods = [
  'books','collections','saveCollection','deleteCollection','setBookCollections','workspaceTabs','saveWorkspaceTabs','setRead','discover','autoCheck','setAutoCheck','detail','deleteBook','sample','updateBook','bookCover','fillBookMetadata','choose','chooseFolder','importPicked','releaseBatch','importFile','previewFile','previewWeb','commit',
  'chapter','enqueue','jobs','jobAction','refresh','addEdition','switchEdition','clearDownloads',
  'progress','style','saveStyle','search','marks','addMark','deleteMark','readTime',
  'sources','sourceDefinition','saveSources','importSources','importSourceLink','searchWeb','savePreviewSource','exportSources','sourceEnabled','setSourcesEnabled','deleteSources','restoreBuiltinSource','testSource','searchOnline','previewSource',
  'backup','restore','exportBook','openLink','fullscreen','dataLocation','openDataLocation','testStatus'
];
contextBridge.exposeInMainWorld('readerApi', Object.fromEntries(
  methods.map(name => [name, (...args) => ipcRenderer.invoke('reader:' + name, ...args)])
));

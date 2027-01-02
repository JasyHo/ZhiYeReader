const { app, BrowserWindow, ipcMain, dialog, shell, Menu, net, Notification, clipboard, powerSaveBlocker, screen } = require('electron');
const { join, basename } = require('node:path');
const { readFile, writeFile, stat, mkdir } = require('node:fs/promises');
const { randomUUID } = require('node:crypto');
const { setGlobalProxyFromEnv } = require('node:http');
const { Library } = require('./store.cjs');
const { localBook, readBook, booksInFolder } = require('./local-import.cjs');
const { makeEpub } = require('./epub.cjs');
const { sampleBook } = require('./sample.cjs');
const { createFetcher, inputUrl } = require('./sources.cjs');
const { coverData, fetchCover } = require('./book-metadata.cjs');
const { Downloads } = require('./downloads.cjs');
const { discover } = require('./discover.cjs');
const { SourceRegistry, DEFAULT_ID } = require('./book-sources.cjs');
const { MAX_SOURCE_JSON } = require('./source-link.cjs');
const { searchWeb } = require('./web-search.cjs');
const {AutomaticBackups}=require('./automatic-backups.cjs');
const { EDGE_VOICES, synthesizeSpeech, validTtsSettings } = require('./tts.cjs');

let window;
let library;
let downloads;
let sourceRegistry;
let automaticBackups;
let restoring=false;
let autoTimer;
let checking=false;
let closeApproved=false;
let closeRequest=null;
let closeTimer;
let boundsTimer;
const pending = new Map();
const editionPreviews = new Map();
const onlineSearches=new Map();
const onlinePreviews=new Map();
const ttsRequests=new Map();
let ttsSleepBlockerId=null;
const pickedBatches = new Map();
const name = '纸页阅读器';
const testing = !app.isPackaged && process.env.ZHIYE_TEST === '1';
const dataOverride = (testing && process.env.ZHIYE_TEST_DATA) || app.commandLine.getSwitchValue('user-data-dir');
if (dataOverride) app.setPath('userData', dataOverride);
app.setName(name);

const envProxy = Boolean(process.env.HTTPS_PROXY || process.env.HTTP_PROXY || process.env.https_proxy || process.env.http_proxy);
if (!process.env.ZHIYE_TEST_ORIGIN && envProxy) setGlobalProxyFromEnv?.();
const fetchHtml = createFetcher({
  localOrigin: testing ? process.env.ZHIYE_TEST_ORIGIN : undefined,
  request: testing || envProxy ? fetch : (...args) => net.fetch(...args)
});

function safeName(value) { return String(value).replace(/[<>:"/\\|?*\u0000-\u001f]/gu, '_').slice(0,110) || '图书'; }

function importPreview(token,title,author) {
  const manifest=pending.get(token);
  if (!manifest) throw new Error('导入预览已过期，请重新打开文件或链接。');
  return {...manifest,title:String(title||manifest.title).trim().slice(0,160)||manifest.title,
    author:String(author||manifest.author).trim().slice(0,120)};
}

async function withSourceDeadline(task,parent,timeout=25000) {
  const deadline=AbortSignal.timeout(timeout);
  const signal=parent?AbortSignal.any([parent,deadline]):deadline;
  const fetchPage=(url,options)=>{
    signal.throwIfAborted();
    return sourceRegistry.fetchPage(url,{...options,signal});
  };
  let onAbort;
  try {
    signal.throwIfAborted();
    return await Promise.race([task(fetchPage,signal),new Promise((_,reject)=>{
      onAbort=()=>reject(signal.reason);
      signal.addEventListener('abort',onAbort,{once:true});
    })]);
  } catch(error) {
    if(deadline.aborted&&!parent?.aborted)throw new Error('书源响应超时，请重试或选择其他书源。');
    throw error;
  } finally {
    if(onAbort)signal.removeEventListener('abort',onAbort);
  }
}

async function openSourcePreview(requestId,task) {
  const controller=new AbortController();
  if(requestId)onlinePreviews.set(requestId,controller);
  try {return await withSourceDeadline(task,controller.signal);}
  finally {if(onlinePreviews.get(requestId)===controller)onlinePreviews.delete(requestId);}
}

async function preview(manifest, sample, definition, signal) {
  const cover=withSourceDeadline(fetchPage=>fetchCover(manifest.coverUrl,fetchPage),signal,5000).catch(()=> '');
  const first = manifest.chapters[0];
  let paragraphs = sample || first.paragraphs || [];
  let warning = '';
  if (first.url && !sample) {
    try {
      const chapter=await withSourceDeadline(fetchPage=>sourceRegistry.chapter({
        sourceId:manifest.sourceId,url:first.url,nextUrl:manifest.chapters[1]?.url
      },fetchPage),signal,5000);
      paragraphs=chapter.paragraphs;
    }
    catch (error) { warning = '首章预览失败：' + error.message; }
  }
  manifest.cover||=await cover;
  signal?.throwIfAborted();
  const token = randomUUID();
  pending.set(token, manifest);
  if (pending.size > 10) pending.delete(pending.keys().next().value);
  return {
    token, title: manifest.title, author: manifest.author, source: manifest.source, url: manifest.url,
    description: manifest.description, warning,
    generatedSource: definition ? { name: definition.bookSourceName, searchable: Boolean(definition.searchUrl) } : null,
    chapters: manifest.chapters.map(({ title }) => title), sample: paragraphs.slice(0,4)
  };
}

function batchSelection(paths) {
  if (!paths.length) throw new Error('这个文件夹里没有 TXT 或 EPUB。');
  const token=randomUUID();
  pickedBatches.set(token,paths);
  if (pickedBatches.size>10) pickedBatches.delete(pickedBatches.keys().next().value);
  return { kind:'batch', token, names:paths.map(path=>basename(path)) };
}

async function pickFiles(filters) {
  const result = await dialog.showOpenDialog(window, { properties: ['openFile'], filters });
  return result.canceled ? null : result.filePaths[0];
}

async function saveFile(filename, extension, bytes) {
  const result = await dialog.showSaveDialog(window, { defaultPath: filename, filters: [{ name: extension.toUpperCase(), extensions: [extension] }] });
  if (result.canceled || !result.filePath) return null;
  await writeFile(result.filePath, bytes);
  return result.filePath;
}

async function restoreWithSafetyCopy(load, title, message) {
  if (restoring) throw new Error('正在恢复书库，请稍候。');
  restoring = true;
  try {
    const snapshot = await load();
    if (snapshot === undefined) return false;
    library.validateBackup(snapshot);
    const choice = await dialog.showMessageBox(window, {
      type: 'warning', buttons: ['取消', '备份当前书库并恢复'], defaultId: 0, cancelId: 0,
      title, message, detail: '恢复前会先备份当前书库，可在设置里的升级自动备份中找回。'
    });
    if (choice.response !== 1) return false;
    const ensureIdle = () => {
      if (downloads.active.size || checking) throw new Error('请等待下载和更新检查完成后再恢复。');
    };
    ensureIdle();
    const before = library.get('SELECT total_changes() AS count').count;
    try {
      await automaticBackups.snapshot('restore', app.getVersion(), app.getVersion());
    } catch (error) {
      throw new Error('无法备份当前书库，已取消恢复：' + error.message);
    }
    ensureIdle();
    if (library.get('SELECT total_changes() AS count').count !== before) throw new Error('备份期间书库有变化，请重新恢复。');
    library.restore(snapshot);
    return true;
  } finally {
    restoring = false;
  }
}

async function autoUpdate() {
  if (checking || !library?.getSetting('auto-update',false)) return 0;
  checking=true;
  let count=0;
  try {
    const books=library.books().filter(book=>book.source==='web');
    for(const book of books) {
      if (!library) break;
      try {
        const catalog=await sourceRegistry.catalogForBook(book);
        if (library) count+=library.refresh(book.id,catalog);
      } catch { /* The next scheduled check can retry an unavailable source. */ }
    }
    if (count && !testing && Notification.isSupported()) {
      new Notification({title:'纸页阅读器',body:'书架上有 '+count+' 个新章节。'}).show();
    }
    return count;
  } finally { checking=false; }
}

function handlers() {
  return {
    books: includeOffShelf => library.books(includeOffShelf===true),
    collections: () => library.collections(),
    saveCollection: (id,name) => library.saveCollection(id,name),
    deleteCollection: id => library.deleteCollection(id),
    setBookCollections: (book,ids) => library.setBookCollections(book,ids),
    workspaceTabs: () => library.workspaceTabs(),
    saveWorkspaceTabs: ids => library.putSetting('reading-tabs',library.workspaceTabs(ids)),
    setRead: (book,chapter,isRead) => library.setRead(book,chapter,isRead),
    discover: kind => {
      sourceRegistry.one(DEFAULT_ID,true);
      return discover(kind,fetchHtml,testing ? process.env.ZHIYE_TEST_ORIGIN : undefined);
    },
    sources: () => sourceRegistry.summary(),
    sourceDefinition: id => sourceRegistry.definition(id),
    saveSources: (text,id) => sourceRegistry.import(text,id),
    importSources: async () => {
      const file=await pickFiles([{name:'阅读 JSON 书源',extensions:['json','txt']}]);
      if(!file)return null;
      if((await stat(file)).size>MAX_SOURCE_JSON)throw new Error('书源 JSON 超过 32 MB。');
      return sourceRegistry.import(await readFile(file,'utf8'));
    },
    importSourceLink: (url, filter) => sourceRegistry.importLink(url, filter),
    searchWeb: keyword => searchWeb(keyword, fetchHtml,
      testing && process.env.ZHIYE_TEST_WEB_SEARCH ? [process.env.ZHIYE_TEST_WEB_SEARCH] : undefined),
    savePreviewSource: token => {
      const manifest = pending.get(token);
      if (!manifest?.sourceDefinition) throw new Error('没有可保存的书源，请重新解析网页。');
      const entry = sourceRegistry.saveGenerated(manifest.sourceDefinition);
      manifest.sourceId = entry.id;
      return entry;
    },
    exportSources: async id => {
      const entries=id?[sourceRegistry.definition(id)]:sourceRegistry.entries().map(item=>sourceRegistry.definition(item.id));
      return saveFile('纸页-阅读书源.json','json',JSON.stringify(entries,null,2));
    },
    sourceEnabled: (id,enabled) => sourceRegistry.toggle(id,enabled),
    setSourcesEnabled: (ids,enabled) => sourceRegistry.setEnabled(ids,enabled),
    disableUnusableSources: () => sourceRegistry.disableUnusable(),
    deleteSources: ids => sourceRegistry.remove(ids),
    restoreBuiltinSource: () => sourceRegistry.restoreBuiltin(),
    testSource: (id,key) => sourceRegistry.test(id,key),
    searchOnline: (keyword,page,id) => sourceRegistry.search(keyword,page,id),
    startOnlineSearch: async (requestId,keyword,page,id,ids) => {
      if(typeof requestId!=='string'||requestId.length>80||!requestId)throw new Error('搜索请求无效。');
      if(ids!==undefined&&(!Array.isArray(ids)||ids.some(value=>typeof value!=='string')))throw new Error('请选择有效的搜索书源。');
      for(const controller of onlineSearches.values())controller.abort();
      onlineSearches.clear();
      const controller=new AbortController();
      onlineSearches.set(requestId,controller);
      const notify=update=>{
        if(window&&!window.isDestroyed()&&!window.webContents.isDestroyed())window.webContents.send('reader:online-search',{requestId,...update});
      };
      try {
        await sourceRegistry.search(keyword,page,id||null,{signal:controller.signal,ids,
          onStart:sources=>notify({type:'start',sources}),onResult:result=>notify({type:'source',result})});
      } finally {
        if(onlineSearches.get(requestId)===controller)onlineSearches.delete(requestId);
        notify({type:'done',cancelled:controller.signal.aborted});
      }
    },
    cancelOnlineSearch: requestId => {onlineSearches.get(requestId)?.abort();},
    previewSource: (result,requestId) => openSourcePreview(requestId,async(fetchPage,signal)=>
      preview(await sourceRegistry.catalog(result,false,fetchPage),undefined,undefined,signal)),
    cancelSourcePreview: requestId => {onlinePreviews.get(requestId)?.abort();},
    autoCheck: () => library.getSetting('auto-update',false),
    setAutoCheck: enabled => {
      library.putSetting('auto-update',Boolean(enabled));
      return enabled ? autoUpdate() : 0;
    },
    detail: id => library.detail(id),
    setShelfMembership: (id,shelved) => library.setShelfMembership(id,shelved),
    deleteBook: id => library.deleteBook(id),
    sample: () => library.add(sampleBook()),
    bookCover: id => library.bookCover(id),
    fillBookMetadata: async id => {
      const {book}=library.detail(id);
      if(book.source!=='web'||book.description&&book.has_cover&&!book.synopsis_placeholder&&!book.catalog_incomplete)return false;
      const details=await sourceRegistry.catalogForBook(book,!book.catalog_incomplete);
      const cover=book.has_cover?'':await fetchCover(details.coverUrl,fetchHtml);
      if(book.catalog_incomplete) {
        library.refresh(id,{...details,cover});
        return true;
      }
      return library.transaction(()=>library.fillBookMetadata(id,{description:details.description,cover}));
    },
    updateBook: (id,changes,image) => {
      const cover=coverData(image);
      if(image&&!cover)throw new Error('封面请选择 2 MB 以内的 JPG、PNG、WebP 或 GIF 图片。');
      return library.updateBook(id,changes,cover);
    },
    choose: async () => {
      const result=await dialog.showOpenDialog(window,{properties:['openFile','multiSelections'],filters:[{name:'电子书',extensions:['txt','epub']}]});
      if (result.canceled||!result.filePaths.length) return null;
      if (result.filePaths.length===1) return {kind:'single',preview:await preview(await readBook(result.filePaths[0]))};
      return batchSelection(result.filePaths);
    },
    chooseFolder: async () => {
      const result=await dialog.showOpenDialog(window,{properties:['openDirectory']});
      if (result.canceled||!result.filePaths[0]) return null;
      return batchSelection(await booksInFolder(result.filePaths[0]));
    },
    importPicked: async (token,index) => {
      const paths=pickedBatches.get(token);
      if (!Number.isInteger(index)||!paths?.[index]) throw new Error('文件选择已过期，请重新选择。');
      return library.add(await readBook(paths[index]));
    },
    releaseBatch: token => {pickedBatches.delete(token);},
    importFile: (filename,bytes) => library.add(localBook(filename,bytes)),
    previewFile: (filename, bytes) => preview(localBook(filename,bytes)),
    previewWeb: (url,requestId) => openSourcePreview(requestId,async(fetchPage,signal)=>{
      const { manifest, sample, definition } = await sourceRegistry.inspect(url,fetchPage);
      return preview(manifest,sample,definition,signal);
    }),
    openPreview: (token,title,author) => {
      const manifest=importPreview(token,title,author);
      if (manifest.source!=='web') throw new Error('此选项仅适用于在线搜书。');
      const result=library.add(manifest,{toShelf:false});
      pending.delete(token);
      return result;
    },
    commit: (token, from, to, title, author) => {
      const manifest=importPreview(token,title,author);
      const first = Math.max(0, Math.floor(Number(from) || 1) - 1);
      const end = Math.min(manifest.chapters.length, Math.floor(Number(to) || 0));
      const selected = manifest.chapters.slice(first, end);
      if (!selected.length) throw new Error('请至少选中一章。');
      const body = manifest.source === 'web' ? manifest : { ...manifest, chapters: selected };
      const result=library.add(body);
      if (manifest.source === 'web') {
        const urls = new Set(selected.map(chapter => chapter.url));
        downloads.enqueue(result.id, library.detail(result.id).chapters.filter(chapter => urls.has(chapter.url)).map(chapter => chapter.id));
      }
      pending.delete(token);
      return result;
    },
    chapter: (id, fetchMissing) => fetchMissing ? downloads.open(id) : library.chapter(id),
    preload: (book,chapter,count) => {void downloads.preload(book,chapter,count).catch(()=>{});},
    enqueue: (id, ids) => downloads.enqueue(id, ids),
    jobs: () => downloads.list(),
    jobAction: (action, id) => downloads.change(action, id),
    refresh: async id => {
      const book = library.detail(id).book;
      if (book.source !== 'web') return 0;
      return library.refresh(id, await sourceRegistry.catalogForBook(book));
    },
    addEdition: (id, url) => withSourceDeadline(async(fetchPage,signal)=>{
      const catalog=await sourceRegistry.catalogForUrl(url,fetchPage);
      signal.throwIfAborted();
      return library.addEdition(id,catalog);
    }),
    previewEdition: (id, target) => withSourceDeadline(async(fetchPage,signal)=>{
      const url=typeof target==='string'?target:null;
      const source=url?library.editionReference(id,url):null;
      const catalog=url
        ? source ? await sourceRegistry.catalogForSource({url},source,false,fetchPage) : await sourceRegistry.catalogForUrl(url,fetchPage)
        : await sourceRegistry.catalog(target,false,fetchPage);
      signal.throwIfAborted();
      const {comparison}=library.editionPlan(id,catalog);
      const token=randomUUID();
      editionPreviews.set(token,{id,catalog,comparison,expires:Date.now()+5*60*1000});
      if (editionPreviews.size>10) editionPreviews.delete(editionPreviews.keys().next().value);
      return {...comparison,token};
    }),
    switchEdition: (id, token) => {
      const entry=editionPreviews.get(token);
      if (!entry || entry.id!==id || entry.expires<Date.now()) throw new Error('对照预览已失效，请重新查看。');
      const result=library.switchEdition(id,entry.catalog,entry.comparison);
      editionPreviews.delete(token);
      return result;
    },
    clearDownloads: id => {downloads.cancelPreload(id);return library.clearDownloads(id);},
    progress: (id, chapter, anchor) => { library.saveProgress(id, chapter, anchor); },
    style: id => library.getStyle(id),
    saveStyle: (id, style) => library.putStyle(id, style),
    ttsSettings: () => {
      const saved = library.getSetting('tts', null);
      if (!saved && testing && !process.env.ZHIYE_TEST_EDGE_WS) {
        return validTtsSettings({ engine: 'system' });
      }
      return library.getTts();
    },
    saveTtsSettings: settings => library.putTts(settings),
    ttsVoices: () => EDGE_VOICES,
    ttsSynthesize: async (text, override, requestId) => {
      const merged = validTtsSettings(override ? { ...library.getTts(), ...override } : library.getTts());
      if (testing && merged.engine === 'edge' && !process.env.ZHIYE_TEST_EDGE_WS) {
        throw new Error('测试环境未启用外网 Edge 语音服务。');
      }
      const controller = new AbortController();
      if (requestId) {
        ttsRequests.get(requestId)?.abort();
        ttsRequests.set(requestId, controller);
      }
      try {
        return await synthesizeSpeech(text, merged, {
          signal: controller.signal,
          endpoint: testing && process.env.ZHIYE_TEST_EDGE_WS ? process.env.ZHIYE_TEST_EDGE_WS : undefined,
          fetch: testing || envProxy ? fetch : (...args) => net.fetch(...args)
        });
      } finally {
        if (requestId && ttsRequests.get(requestId) === controller) ttsRequests.delete(requestId);
      }
    },
    ttsCancel: requestId => {
      if (requestId) {
        ttsRequests.get(requestId)?.abort();
        ttsRequests.delete(requestId);
      } else {
        for (const controller of ttsRequests.values()) controller.abort();
        ttsRequests.clear();
      }
    },
    ttsPowerSave: active => {
      if (active) {
        if (ttsSleepBlockerId === null || !powerSaveBlocker.isStarted(ttsSleepBlockerId)) {
          ttsSleepBlockerId = powerSaveBlocker.start('prevent-app-suspension');
        }
        return true;
      }
      if (ttsSleepBlockerId !== null && powerSaveBlocker.isStarted(ttsSleepBlockerId)) {
        powerSaveBlocker.stop(ttsSleepBlockerId);
      }
      ttsSleepBlockerId = null;
      return false;
    },
    search: (book, term) => library.find(book, term),
    marks: book => library.marks(book),
    addMark: (book, chapter, paragraph, note, quote, color, kind) => library.addMark(book, chapter, paragraph, note, quote, color, kind),
    updateMark: (book, id, changes) => library.updateMark(book, id, changes),
    exportMarks: async bookId => {
      const book = library.detail(bookId).book;
      const markdown = library.formatMarksMarkdown(bookId);
      return saveFile(safeName(book.title) + '-读书笔记.md', 'md', markdown);
    },
    copyText: text => clipboard.writeText(String(text).slice(0,500000)),
    deleteMark: (book, id) => {
      library.run('DELETE FROM marks WHERE book_id=? AND id=?', book, id);
      return library.marks(book);
    },
    readTime: (book, seconds) => {
      if (Number.isInteger(seconds) && seconds > 0 && seconds <= 60 && library.get('SELECT 1 FROM books WHERE id=?', book)) {
        library.run('INSERT INTO reading VALUES(?,?) ON CONFLICT(book_id) DO UPDATE SET seconds=seconds+excluded.seconds', book, seconds);
      }
    },
    backup: async () => saveFile('纸页书库备份.json', 'json', JSON.stringify(library.backup())),
    automaticBackups: () => automaticBackups.list(),
    openAutomaticBackups: async () => {
      await mkdir(automaticBackups.folder,{recursive:true});return shell.openPath(automaticBackups.folder);
    },
    restoreAutomaticBackup: id => restoreWithSafetyCopy(
      () => automaticBackups.read(id), '恢复自动备份', '用这份自动备份替换当前书库？'
    ),
    restore: () => restoreWithSafetyCopy(async () => {
      const file = await pickFiles([{ name: '纸页备份', extensions: ['json'] }]);
      if (!file) return;
      if ((await stat(file)).size > 256 * 1024 * 1024) throw new Error('备份文件超过 256 MB。');
      try { return JSON.parse(await readFile(file, 'utf8')); }
      catch (error) {
        if (error instanceof SyntaxError) throw new Error('备份文件不是有效的 JSON。');
        throw error;
      }
    }, '恢复书库', '用选中的 JSON 备份替换当前书库？'),
    exportBook: async (bookId, format) => {
      const book = library.detail(bookId).book;
      if (!['txt','epub'].includes(format)) throw new Error('请选择 TXT 或 EPUB。');
      const chapters = library.all('SELECT title,body FROM chapters WHERE book_id=? AND body IS NOT NULL ORDER BY ordinal', bookId)
        .map(chapter => ({ title: chapter.title, paragraphs: JSON.parse(chapter.body) }));
      if (!chapters.length) throw new Error('请先下载至少一个章节。');
      const data = format === 'epub' ? makeEpub(book, chapters) :
        '\ufeff' + book.title + '\r\n' + chapters.map(chapter => chapter.title + '\r\n\r\n' + chapter.paragraphs.join('\r\n\r\n')).join('\r\n\r\n');
      return saveFile(safeName(book.title) + '.' + format, format, data);
    },
    openLink: value => shell.openExternal(inputUrl(value).href),
    fullscreen: target => {
      const next = typeof target === 'boolean' ? target : !window.isFullScreen();
      if (window.isFullScreen() !== next) window.setFullScreen(next);
      return window.isFullScreen();
    },
    dataLocation: () => app.getPath('userData'),
    openDataLocation: () => shell.openPath(app.getPath('userData')),
    testStatus: () => testing
  };
}

function validWindowBounds(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const width = Math.round(Number(raw.width));
  const height = Math.round(Number(raw.height));
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 680 || height < 540 || width > 7680 || height > 4320) return null;
  const x = Number.isFinite(Number(raw.x)) ? Math.round(Number(raw.x)) : null;
  const y = Number.isFinite(Number(raw.y)) ? Math.round(Number(raw.y)) : null;
  if (x !== null && y !== null) {
    const visible = screen.getAllDisplays().some(({ workArea }) => {
      const overlapX = Math.min(x + width, workArea.x + workArea.width) - Math.max(x, workArea.x);
      const overlapY = Math.min(y + height, workArea.y + workArea.height) - Math.max(y, workArea.y);
      return overlapX >= 120 && overlapY >= 80;
    });
    if (!visible) return { width, height, maximized: Boolean(raw.maximized) };
    return { x, y, width, height, maximized: Boolean(raw.maximized) };
  }
  return { width, height, maximized: Boolean(raw.maximized) };
}

function saveWindowBounds() {
  if (testing || !window || window.isDestroyed() || !library) return;
  try {
    const normal = window.getNormalBounds();
    library.putSetting('window-bounds', {
      x: normal.x, y: normal.y, width: normal.width, height: normal.height,
      maximized: window.isMaximized()
    });
  } catch { /* Ignore if database is closing. */ }
}

function createWindow() {
  const saved = testing ? null : validWindowBounds(library?.getSetting('window-bounds', null));
  const options = {
    width: saved?.width ?? 1320,
    height: saved?.height ?? 850,
    minWidth: 680,
    minHeight: 540,
    show: false,
    title: name,
    backgroundColor: '#f3f5fb',
    webPreferences: { preload: join(__dirname,'preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false }
  };
  if (saved?.x !== undefined && saved?.y !== undefined) {
    options.x = saved.x;
    options.y = saved.y;
  }
  window = new BrowserWindow(options);
  window.once('ready-to-show', () => {
    if (saved?.maximized) window.maximize();
    window.show();
  });
  const scheduleBoundsSave = () => {
    if (testing) return;
    clearTimeout(boundsTimer);
    boundsTimer = setTimeout(saveWindowBounds, 400);
  };
  window.on('resize', scheduleBoundsSave);
  window.on('move', scheduleBoundsSave);
  window.on('maximize', scheduleBoundsSave);
  window.on('unmaximize', scheduleBoundsSave);
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', event => event.preventDefault());
  window.on('close',event=>{
    saveWindowBounds();
    if(closeApproved)return;
    event.preventDefault();
    prepareClose();
  });
  window.loadFile(join(__dirname,'..','dist','index.html'));
}

function prepareClose() {
  if(closeRequest||!window||window.isDestroyed())return;
  closeRequest=randomUUID();
  window.webContents.send('reader:prepare-close',closeRequest);
  closeTimer=setTimeout(()=>{
    closeRequest=null;
    dialog.showMessageBox(window,{type:'warning',title:'阅读记录尚未保存',message:'保存等待时间较长，窗口已保留。请稍后重试关闭。',buttons:['返回阅读器']});
  },10000);
}

ipcMain.on('reader:close-result',(event,request,problem)=>{
  if(event.sender!==window?.webContents||!request||request!==closeRequest)return;
  clearTimeout(closeTimer);
  closeRequest=null;
  if(problem) {
    void dialog.showMessageBox(window,{type:'error',title:'阅读记录保存失败',message:'窗口已保留，请重试关闭。',detail:String(problem).slice(0,300),buttons:['返回阅读器']});
    return;
  }
  closeApproved=true;
  window.close();
});

const lock = testing || app.requestSingleInstanceLock();
if (!lock) app.quit();
else app.whenReady().then(async () => {
  await mkdir(app.getPath('userData'), { recursive: true });
  automaticBackups=new AutomaticBackups(app.getPath('userData'));
  await automaticBackups.prepareUpgrade(app.getVersion());
  library = new Library(join(app.getPath('userData'),'library.sqlite'));
  await automaticBackups.recordVersion(app.getVersion());
  sourceRegistry = new SourceRegistry(library,fetchHtml);
  downloads = new Downloads(library, fetchHtml, testing ? 20 : 400,item=>sourceRegistry.chapter(item));
  Object.entries(handlers()).forEach(([key, handler]) => {
    ipcMain.handle('reader:' + key, (event, ...args) => {
      if (!event.senderFrame?.url.startsWith('file:') || event.sender !== window?.webContents) throw new Error('该页面无法访问书库。');
      return handler(...args);
    });
  });
  Menu.setApplicationMenu(null);
  createWindow();
  void downloads.pump();
  autoTimer=setInterval(()=>void autoUpdate(),30*60*1000);
  app.on('second-instance', () => {
    if (window && !window.isDestroyed()) { if (window.isMinimized()) window.restore(); window.focus(); }
  });
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
}).catch(error => { console.error(error);dialog.showErrorBox('书库打开失败',error.message+'\n未能完成书库保护或初始化，请保留数据目录后重试。');app.exit(1); });
app.on('window-all-closed', () => app.quit());
app.on('before-quit',event=>{
  if(window&&!window.isDestroyed()&&!closeApproved) {event.preventDefault();prepareClose();}
});
app.on('will-quit',()=>{
  for(const controller of onlineSearches.values())controller.abort();
  onlineSearches.clear();
  for(const controller of onlinePreviews.values())controller.abort();
  onlinePreviews.clear();
  for(const controller of ttsRequests.values())controller.abort();
  ttsRequests.clear();
  if(ttsSleepBlockerId!==null&&powerSaveBlocker.isStarted(ttsSleepBlockerId))powerSaveBlocker.stop(ttsSleepBlockerId);
  ttsSleepBlockerId=null;
  clearInterval(autoTimer);clearTimeout(closeTimer);clearTimeout(boundsTimer);downloads?.close();library?.close();library=null;
});

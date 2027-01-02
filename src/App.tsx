import { useEffect,useState,type MouseEvent } from 'react';
import { ArrowDownToLine, ArrowRight, BookOpen, ChevronDown, ChevronUp, Compass, Download, Folder, HardDrive, LibraryBig, List, Moon, Pin, Play, Plus, Radio, RefreshCw, Search, Settings2, Sun, X } from 'lucide-react';
import { BookPage } from './BookPage';
import { ImportDialog } from './ImportDialog';
import { Reader, type BackgroundTts } from './Reader';
import { OnlineSearch } from './OnlineSearch';
import { SourceManager } from './SourceManager';
import { ReadingTabs } from './ReadingTabs';
import { CollectionManager } from './Collections';
import { ContextMenu, type MenuAction } from './ContextMenu';
import { Cover, Empty, formatDate, formatSize, StyleControls, StyleLivePreview } from './components';
import { api, defaultStyle,errorText,sourceLabel,type AutomaticBackup,type Book,type Collection,type Job,type JobAction,type OnlineBook,type Preview,type Style } from './types';

type Page='shelf'|'discover'|'online'|'sources'|'downloads'|'settings';
type Filter='all'|'updates'|Book['state'];
const navigation=[
  {id:'shelf',label:'书架',icon:BookOpen},
  {id:'discover',label:'发现',icon:Compass},
  {id:'online',label:'在线搜书',icon:Search},
  {id:'sources',label:'书源管理',icon:Radio},
  {id:'downloads',label:'下载与更新',icon:ArrowDownToLine},
  {id:'settings',label:'设置',icon:Settings2}
] as const;
const filters=[['all','全部'],['reading','在读'],['updates','有更/未追平'],['later','待读'],['finished','已读完']] as const;
const jobLabel={queued:'排队中',running:'下载中',paused:'已暂停',failed:'失败',done:'已保存'};
const sampleLink='https://www.suduguu.com/157/txt.html#dir';

function bookUnreadCount(book: Book) {
  if (book.total <= 0) return 0;
  return book.current_ordinal !== null
    ? Math.max(0, book.total - book.current_ordinal - 1)
    : Math.max(0, book.total - book.read_count);
}

function BookTile({book,open,read,openNew,onContext}:{book:Book;open:()=>void;read:()=>void;openNew:()=>void;onContext:(event:MouseEvent)=>void}) {
  const progressRatio = book.total > 0
    ? book.current_ordinal !== null
      ? Math.min(100, Math.round(((book.current_ordinal + 1) / book.total) * 100))
      : book.read_count > 0
        ? Math.min(100, Math.round((book.read_count / book.total) * 100))
        : 0
    : 0;
  const unreadCount = bookUnreadCount(book);
  const statusText = book.current_ordinal !== null
    ? (unreadCount > 0 ? `剩 ${unreadCount} 章 · ${progressRatio}%` : `已追平 · ${book.total} 章`)
    : (book.source === 'web' ? `${book.saved}/${book.total} 章离线` : `${book.total} 章 · 可离线`);
  return <div className="book-tile-wrap" onContextMenu={onContext}>
    <button className="book-tile" onClick={open} aria-label={'打开作品 '+book.title}>
      <div className="tile-cover-box">
        <Cover book={book}/>
        {Boolean(book.pinned)&&<span className="tile-pin-badge" title="已置顶" aria-label="已置顶"><Pin size={12}/></span>}
        {progressRatio > 0 && <div className="tile-progress-bar" aria-hidden="true"><span style={{ width: progressRatio + '%' }}/></div>}
      </div>
      <span className="tile-name" title={book.title}>{book.title}</span>
      <small className="tile-author">{book.author||sourceLabel[book.source]}</small>
      <small className="tile-status" title={book.current_title ? '读至 ' + book.current_title : undefined}>{statusText}</small>
    </button>
    <div className="tile-floating-actions">
      {Boolean(book.new_chapters)&&<button type="button" className="new-chapters-badge" title="跳到本次更新的第一章" onClick={openNew}>新增 {book.new_chapters} 章</button>}
      <button type="button" className="tile-quick-read" aria-label={'直接阅读 '+book.title} title={book.chapter_id?'直接继续阅读':'直接开始阅读'} onClick={read}><Play size={12}/>{book.chapter_id?'续读':'阅读'}</button>
    </div>
  </div>;
}

function DownloadsPage({books,report,changed}:{books:Book[];report:(message:string)=>void;changed:()=>void}) {
  const [jobs,setJobs]=useState<Job[]>([]);
  const [busy,setBusy]=useState(false);
  const [filter,setFilter]=useState<'all'|Job['state']>('all');
  const [recent,setRecent]=useState<{id:string;title:string;count:number|string}[]>([]);
  useEffect(()=>{
    let live=true;
    const load=()=>void api.jobs().then(data=>{if(live)setJobs(data);}).catch(error=>{if(live)report(errorText(error));});
    load();
    const interval=window.setInterval(load,550);
    return()=>{live=false;clearInterval(interval);};
  },[report]);
  async function action(op:JobAction,book?:string) {
    try {setJobs(await api.jobAction(op,book));changed();}
    catch(error){report(errorText(error));}
  }
  async function updates() {
    setBusy(true);setRecent([]);
    for (const book of books.filter(row=>row.source==='web')) {
      let count:number|string;
      try {count=await api.refresh(book.id);}
      catch(error){count=errorText(error);}
      setRecent(previous=>[...previous,{id:book.id,title:book.title,count}]);
    }
    setBusy(false);changed();
  }
  const active=jobs.filter(job=>['queued','running'].includes(job.state)).length;
  const done=jobs.filter(job=>job.state==='done').length;
  const failed=jobs.filter(job=>job.state==='failed').length;
  const byBook=Array.from(jobs.reduce((map,job)=>{
    const entry=map.get(job.book_id)??{bookId:job.book_id,title:job.book_title,active:0,queued:0,paused:0,done:0,failed:0};
    if(job.state==='queued'||job.state==='running') {
      entry.active++;
      if(job.state==='queued')entry.queued++;
    }
    else if(job.state==='paused')entry.paused++;
    else if(job.state==='done')entry.done++;
    else if(job.state==='failed')entry.failed++;
    map.set(job.book_id,entry);
    return map;
  },new Map<string,{bookId:string;title:string;active:number;queued:number;paused:number;done:number;failed:number}>()).values());
  return <section className="content">
    <div className="page-heading"><h1>下载与更新</h1><p>查看离线任务和网络小说的新章节。</p></div>
    <div className="download-counters"><div><b>{active}</b>进行中</div><div><b>{done}</b>已保存</div><div><b>{failed}</b>失败</div></div>
    <div className="section-head"><h2>下载任务</h2><div className="actions">
      <button className="secondary" disabled={!jobs.some(item=>item.state==='queued')} onClick={()=>void action('pause')}>暂停队列</button>
      <button className="secondary" disabled={!jobs.some(item=>item.state==='paused')} onClick={()=>void action('resume')}>继续下载</button>
      <button className="secondary" disabled={!failed} onClick={()=>void action('retry')}>重试失败</button>
      <button className="plain" disabled={!done} onClick={()=>void action('clear')}>清除已完成</button>
    </div></div>
    {!!byBook.length&&<div className="download-book-groups" aria-label="按作品管理下载">{byBook.map(group=><div key={group.bookId} className="download-book-row">
      <div><b>{group.title}</b><small>进行中 {group.active} · 已保存 {group.done} · 失败 {group.failed}{group.paused?' · 暂停 '+group.paused:''}</small></div>
      <div className="actions">
        {group.queued>0&&<button type="button" className="secondary" onClick={()=>void action('pause',group.bookId)}>暂停本书</button>}
        {group.paused>0&&<button type="button" className="secondary" onClick={()=>void action('resume',group.bookId)}>继续本书</button>}
        {group.failed>0&&<button type="button" className="secondary" onClick={()=>void action('retry',group.bookId)}>重试本书失败</button>}
      </div>
    </div>)}</div>}
    <div className="sub-filter"><label>状态<select value={filter} onChange={event=>setFilter(event.target.value as typeof filter)}>
      <option value="all">全部</option>{Object.entries(jobLabel).map(([key,label])=><option key={key} value={key}>{label}</option>)}
    </select></label></div>
    {!jobs.some(job=>filter==='all'||job.state===filter)&&<Empty title="没有匹配的下载任务" description="从作品目录或导入窗口选择需要离线保存的章节。"/>}
    <div className="job-list">{jobs.filter(job=>filter==='all'||job.state===filter).map(job=><div key={job.chapter_id} className="job">
      <Download size={17}/><div><b>{job.title}</b><small>{job.book_title}{job.error?' · '+job.error:''}</small></div><span data-state={job.state}>{jobLabel[job.state]}</span>
    </div>)}</div>
    <div className="section-head updates-title"><h2>连载更新</h2>
      <button className="secondary" disabled={busy||!books.some(book=>book.source==='web')} onClick={()=>void updates()}><RefreshCw size={16}/>{busy?'正在检查…':'检查书架更新'}</button></div>
    {recent.map(item=><div className="update-row" key={item.id}><b>{item.title}</b><span>{typeof item.count==='number'?(item.count?'新增 '+item.count+' 章':'暂无新章'):item.count}</span></div>)}
    {recent.length===0&&<p className="muted">更新会补充目录。你可以在作品页选择新的章节下载。</p>}
  </section>;
}

function OnlineDiscovery({open}:{open:(url:string)=>void}) {
  const [kind,setKind]=useState<'latest'|'complete'|null>(null);
  const [online,setOnline]=useState<OnlineBook[]>([]);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  async function find(next:'latest'|'complete') {
    setBusy(true);setKind(next);setError('');setOnline([]);
    try {setOnline(await api.discover(next));}
    catch(problem) {setError(errorText(problem));}
    finally {setBusy(false);}
  }
  return <section className="online-discovery">
    <div className="section-head"><h2>速读谷书城</h2><div className="actions">
      <button className={kind==='latest'?'primary':'secondary'} disabled={busy} onClick={()=>void find('latest')}>最近更新</button>
      <button className={kind==='complete'?'primary':'secondary'} disabled={busy} onClick={()=>void find('complete')}>完本作品</button>
    </div></div>
    {!kind&&<p className="muted">打开一个栏目查看在线作品。</p>}
    {busy&&<p role="status">正在读取书源…</p>}
    {error&&<p className="error" role="alert">{error}</p>}
    <div className="online-list">{online.map(book=><button key={book.url} onClick={()=>open(book.url)}>
      <BookOpen size={16}/><span><b>{book.title}</b><small>{book.author||book.category||'速读谷'}</small></span><ArrowRight size={16}/>
    </button>)}</div>
  </section>;
}

function SettingsPage({books,report,reload,restored}:{books:Book[];report:(message:string)=>void;reload:()=>void;restored:()=>void}) {
  const [style,setStyle]=useState(defaultStyle);
  const [folder,setFolder]=useState('');
  const [automatic,setAutomatic]=useState(false);
  const [snapshots,setSnapshots]=useState<AutomaticBackup[]>([]);
  const [busy,setBusy]=useState(false);
  useEffect(()=>{
    void api.style(null).then(value=>setStyle(value.style)).catch(error=>report(errorText(error)));
    void api.dataLocation().then(setFolder).catch(error=>report(errorText(error)));
    void api.autoCheck().then(setAutomatic).catch(error=>report(errorText(error)));
    void api.automaticBackups().then(setSnapshots).catch(error=>report(errorText(error)));
  },[report]);
  function update(next:Style) {
    setStyle(next);void api.saveStyle(null,next).catch(error=>report(errorText(error)));
  }
  async function refreshAfterRestore() {
    const [savedStyle,autoCheck,backups]=await Promise.all([api.style(null),api.autoCheck(),api.automaticBackups()]);
    setStyle(savedStyle.style);
    setAutomatic(autoCheck);
    setSnapshots(backups);
    restored();
    report('书库已恢复，恢复前的书库也已自动备份');
  }
  async function backup(restore:boolean) {
    setBusy(true);
    try {
      if(restore) {
        if(await api.restore())await refreshAfterRestore();
      } else if(await api.backup()) report('书库备份已保存');
    } catch(error) {report(errorText(error));}
    finally {setBusy(false);}
  }
  async function changeAuto(enabled:boolean) {
    setAutomatic(enabled);
    try {
      const count=await api.setAutoCheck(enabled);
      if (count) report('新增 '+count+' 章');
      reload();
    } catch(error) {report(errorText(error));}
  }
  const seconds=books.reduce((sum,book)=>sum+book.seconds,0);
  async function restoreSnapshot(id:string) {
    setBusy(true);
    try {
      if(await api.restoreAutomaticBackup(id))await refreshAfterRestore();
    } catch(error) {report(errorText(error));}
    finally {setBusy(false);}
  }
  const bytes=books.reduce((sum,book)=>sum+book.bytes,0);
  return <section className="content">
    <div className="page-heading"><h1>设置</h1><p>调整默认排版，管理本机书库。</p></div>
    <div className="setting-columns">
      <section className="paper-card"><h2>默认阅读样式</h2><StyleLivePreview value={style}/><StyleControls value={style} change={update} reset={()=>update(defaultStyle)}/></section>
      <div className="stack">
        <section className="paper-card"><h2>书库与备份</h2><p className="muted break">{folder}</p>
          <div className="actions"><button className="secondary" onClick={()=>void api.openDataLocation().then(message=>{if(message)report(message);}).catch(error=>report(errorText(error)))}><Folder size={17}/>打开数据目录</button>
          <button className="secondary" disabled={busy} onClick={()=>void backup(false)}>备份书库</button>
          <button className="secondary" disabled={busy} onClick={()=>void backup(true)}>恢复书库</button></div>
        </section>
        <section className="paper-card automatic-backups"><h2>升级自动备份</h2>
          <p className="muted">新版首次打开已有书库前自动备份，保留最近 5 份。恢复前也会保存当前书库。</p>
          <button className="secondary" onClick={()=>void api.openAutomaticBackups().then(message=>{if(message)report(message);}).catch(error=>report(errorText(error)))}>打开自动备份目录</button>
          {!snapshots.length&&<p className="muted">暂无自动备份。首次建立的新书库无需升级备份，也可随时手动备份。</p>}
          {snapshots.map(item=><div className="automatic-backup" key={item.id}>
            <div><b>{item.reason==='upgrade'?'升级前备份':'恢复前备份'}</b><small>{new Date(item.created).toLocaleString('zh-CN',{hour12:false})} · {formatSize(item.size)}</small>
              <small>{item.fromVersion||'原版本未记录'} → {item.toVersion}</small></div>
            <button className="secondary" disabled={busy} onClick={()=>void restoreSnapshot(item.id)}>恢复此备份</button>
          </div>)}
        </section>
        <section className="paper-card"><h2>阅读记录</h2><div className="setting-stats"><p><HardDrive size={17}/>离线正文 <b>{formatSize(bytes)}</b></p><p><BookOpen size={17}/>累计阅读 <b>{Math.floor(seconds/60)} 分 {seconds%60} 秒</b></p><p><LibraryBig size={17}/>书架藏书 <b>{books.length} 本</b></p></div></section>
        <section className="paper-card"><h2>连载更新</h2>
          <label className="check"><input type="checkbox" checked={automatic} onChange={event=>void changeAuto(event.target.checked)}/>自动检查更新</label>
          <p className="muted">开启时先检查一次，之后每 30 分钟检查。发现新章时可收到系统通知。</p></section>
        <section className="paper-card"><h2>阅读快捷键</h2><dl className="keys">
          <div><dt>上一章／下一章，逐屏模式下翻页</dt><dd><kbd>←</kbd><kbd>→</kbd></dd></div>
          <div><dt>向下阅读一屏</dt><dd><kbd>空格</kbd></dd></div>
          <div><dt>上下阅读一屏</dt><dd><kbd>PgUp</kbd><kbd>PgDn</kbd></dd></div>
          <div><dt>切换正在阅读的书</dt><dd><kbd>Ctrl</kbd><kbd>Tab</kbd></dd></div>
          <div><dt>开启或暂停自动滚动</dt><dd><kbd>A</kbd></dd></div>
          <div><dt>开启或暂停听书朗读</dt><dd><kbd>R</kbd></dd></div>
          <div><dt>沉浸阅读（隐藏顶底栏）</dt><dd><kbd>I</kbd></dd></div>
          <div><dt>一键切换日间／夜间模式</dt><dd><kbd>N</kbd></dd></div>
          <div><dt>书内搜索</dt><dd><kbd>Ctrl</kbd><kbd>F</kbd></dd></div>
          <div><dt>关闭侧栏／退出沉浸／退出全屏</dt><dd><kbd>Esc</kbd></dd></div>
          <div><dt>全屏</dt><dd><kbd>F</kbd></dd></div>
        </dl></section>
      </div>
    </div>
  </section>;
}

export function App() {
  const [uiTheme,setUiTheme]=useState<'light'|'dark'>(()=>localStorage.getItem('ui-theme')==='dark'?'dark':'light');
  useEffect(()=>{
    document.documentElement.dataset.uiTheme=uiTheme;
    localStorage.setItem('ui-theme',uiTheme);
  },[uiTheme]);
  function toggleUiTheme() {
    setUiTheme(current=>{
      const next=current==='dark'?'light':'dark';
      localStorage.setItem('ui-theme',next);
      localStorage.setItem('ui-theme-intent',next);
      window.dispatchEvent(new CustomEvent('zhiye:ui-theme',{detail:next}));
      return next;
    });
  }
  const [featureCompact,setFeatureCompact]=useState(()=>localStorage.getItem('shelf-feature-compact')==='1');
  function toggleFeatureCompact() {
    setFeatureCompact(current=>{
      const next=!current;
      localStorage.setItem('shelf-feature-compact',next?'1':'0');
      return next;
    });
  }
  const [knownBooks,setKnownBooks]=useState<Book[]>([]);
  const books=knownBooks.filter(book=>book.shelved);
  const [ready,setReady]=useState(false);
  const [page,setPage]=useState<Page>('shelf');
  const [detail,setDetail]=useState<string|null>(null);
  const [tocOrder,setTocOrder]=useState<'asc'|'desc'>(()=>localStorage.getItem('toc-order')==='desc'?'desc':'asc');
  function changeTocOrder(order:'asc'|'desc') {
    setTocOrder(order);
    localStorage.setItem('toc-order',order);
  }
  const [reading,setReading]=useState<{bookId:string;chapterId?:string}|null>(null);
  const [bgReading,setBgReading]=useState<{bookId:string;chapterId?:string}|null>(null);
  const [bgTts,setBgTts]=useState<BackgroundTts|null>(null);
  const [tabIds,setTabIds]=useState<string[]>([]);
  const [collections,setCollections]=useState<Collection[]>([]);
  const [collectionId,setCollectionId]=useState('');
  const [manageCollections,setManageCollections]=useState(false);
  const [tabsLoaded,setTabsLoaded]=useState(false);
  const [importUrl,setImportUrl]=useState<string|null>(null);
  const [sourcePreview,setSourcePreview]=useState<Preview|null>(null);
  const [query,setQuery]=useState('');
  const [filter,setFilter]=useState<Filter>('all');
  const [sort,setSort]=useState('recent');
  const [list,setList]=useState(false);
  const [tag,setTag]=useState('');
  const [origin,setOrigin]=useState('');
  const [message,setMessage]=useState('');
  const [counter,setCounter]=useState(0);
  const [checkingShelf,setCheckingShelf]=useState(false);
  const [shelfMenu,setShelfMenu]=useState<{x:number;y:number;book:Book}|null>(null);
  const report=useState(()=> (text:string)=>{setMessage(text);setCounter(value=>value+1);})[0];
  const reload=useState(()=>()=>void api.books(true).then(rows=>{setKnownBooks(rows);setReady(true);}).catch(error=>{setReady(true);report(errorText(error));}))[0];

  const reloadCollections=useState(()=>()=>void api.collections().then(setCollections).catch(error=>report(errorText(error))))[0];
  useEffect(reload,[reload]);
  useEffect(reloadCollections,[reloadCollections]);
  const selectedCollection=collections.find(item=>item.id===collectionId);
  useEffect(()=>{
    void api.workspaceTabs().then(ids=>setTabIds(existing=>Array.from(new Set([...ids,...existing]))))
      .catch(error=>report(errorText(error))).finally(()=>setTabsLoaded(true));
  },[report]);
  useEffect(()=>{
    if(tabsLoaded) void api.saveWorkspaceTabs(tabIds).catch(error=>report(errorText(error)));
  },[tabIds,tabsLoaded,report]);

  useEffect(()=>{
    if(!reading&&bgReading&&!bgTts) {
      setBgReading(null);
    }
  },[reading,bgReading,bgTts]);

  function openReading(bookId:string,chapterId?:string) {
    setTabIds(ids=>ids.includes(bookId)?ids:[...ids,bookId]);
    if(bgReading&&bgReading.bookId===bookId) {
      setBgReading(null);
      setReading({bookId,chapterId});
      return;
    }
    if(bgReading&&bgReading.bookId!==bookId) {
      setBgReading(null);
      setBgTts(null);
    }
    setReading({bookId,chapterId});
  }
  function leaveReading(target:'shelf'|'detail') {
    const current=reading;
    if(!current)return;
    if(bgTts&&bgTts.bookId===current.bookId) {
      setBgReading(current);
    } else {
      setBgReading(null);
    }
    setReading(null);
    if(target==='detail') {
      setDetail(current.bookId);
      reload();
    } else {
      navigate('shelf');
    }
  }
  function closeTab(id:string) {
    const index=tabIds.indexOf(id);
    setTabIds(ids=>ids.filter(item=>item!==id));
    if(bgReading?.bookId===id) {
      bgTts?.stop();
      setBgReading(null);
      setBgTts(null);
    }
    if(reading?.bookId!==id) return;
    const next=tabIds[index+1]??tabIds[index-1];
    if(next) setReading({bookId:next});
    else setReading(null);
    reload();
  }
  function restoreLibrary() {
    bgTts?.stop();
    setBgReading(null);
    setBgTts(null);
    reload();reloadCollections();setCollectionId('');
    void api.workspaceTabs().then(setTabIds).catch(error=>report(errorText(error)));
  }
  useEffect(()=>{
    if(!message)return;
    const timer=window.setTimeout(()=>setMessage(''),4700);
    return()=>clearTimeout(timer);
  },[message,counter]);

  const navigate=(next:Page)=>{setPage(next);setDetail(null);setQuery('');reload();};
  const addSample=async()=>{
    try {const result=await api.sample();reload();setDetail(result.id);report(result.existing?'示例小说已在书架':'已添加示例小说');}
    catch(error){report(errorText(error));}
  };
  const done=(id:string,existing:boolean)=>{
    setImportUrl(null);setSourcePreview(null);setPage('shelf');setDetail(id);reload();report(existing?'已合并到书架中的图书':'已加入书架');
  };
  const openedPreview=(id:string,directRead=false)=>{
    setImportUrl(null);setSourcePreview(null);
    if(directRead) openReading(id);
    else setDetail(id);
    reload();
  };
  async function checkShelfUpdates() {
    const webBooks=books.filter(book=>book.source==='web');
    if(!webBooks.length||checkingShelf)return;
    setCheckingShelf(true);
    let totalAdded=0;
    let failedCount=0;
    for(const book of webBooks) {
      try {totalAdded+=await api.refresh(book.id);}
      catch {failedCount++;}
    }
    setCheckingShelf(false);
    reload();
    if(totalAdded>0)report(`检查完成，共发现 ${totalAdded} 个新章节${failedCount?`（${failedCount} 本书源检查失败）`:''}`);
    else if(failedCount>0)report(`检查完成，${failedCount} 本书源暂时无法连接`);
    else report('书架上的网络小说均已是最新');
  }
  const shelfMenuActions:MenuAction[]=shelfMenu?[
    {label:shelfMenu.book.chapter_id?'直接继续阅读':'开始阅读',run:()=>openReading(shelfMenu.book.id)},
    {label:'查看书籍详情',run:()=>setDetail(shelfMenu.book.id)},
    {label:shelfMenu.book.pinned?'取消置顶':'置顶图书',run:()=>void api.updateBook(shelfMenu.book.id,{pinned:shelfMenu.book.pinned?0:1}).then(()=>{reload();report(shelfMenu.book.pinned?'已取消置顶':'已置顶《'+shelfMenu.book.title+'》');}).catch(error=>report(errorText(error)))},
    {label:shelfMenu.book.state==='finished'?'标记为在读':'标记为已读完',run:()=>void api.updateBook(shelfMenu.book.id,{state:shelfMenu.book.state==='finished'?'reading':'finished'}).then(()=>{reload();report('已更新阅读状态');}).catch(error=>report(errorText(error)))},
    {label:'移出书架（保留记录）',run:()=>void api.setShelfMembership(shelfMenu.book.id,false).then(()=>{reload();report('已移出书架，阅读记录仍保留');}).catch(error=>report(errorText(error)))}
  ]:[];
  const trialBooks=knownBooks.filter(book=>!book.shelved).sort((a,b)=>(b.last_read??b.updated??b.created)-(a.last_read??a.updated??a.created));
  async function addTrialToShelf(book:Book) {
    try {await api.setShelfMembership(book.id,true);reload();report('已将《'+book.title+'》加入书架');}
    catch(error){report(errorText(error));}
  }
  const active=books.filter(book=>book.last_read).sort((a,b)=>(b.last_read??0)-(a.last_read??0))[0]??books[0];
  const term=query.trim().toLocaleLowerCase();
  const matches=books.filter(book=>!term||[book.title,book.author,book.categories].some(word=>word.toLocaleLowerCase().includes(term)));
  const members=selectedCollection&&new Set(selectedCollection.bookIds);
  const shelf=matches.filter(book=>{
    if(members&&!members.has(book.id))return false;
    if(filter==='all')return true;
    if(filter==='updates')return Boolean(book.new_chapters)||bookUnreadCount(book)>0;
    return book.state===filter;
  });
  shelf.sort((a,b)=>b.pinned-a.pinned||(sort==='title'?a.title.localeCompare(b.title,'zh'):sort==='update'?b.updated-a.updated:(b.last_read??b.created)-(a.last_read??a.created)));
  const tags=Array.from(new Set(books.map(book=>book.categories).filter(Boolean)));
  const found=matches.filter(book=>(!tag||book.categories===tag)&&(!origin||book.source===origin));

  const opened=tabIds.map(id=>({id,title:knownBooks.find(book=>book.id===id)?.title??'正在打开的图书'}));

  const activeReader=reading??bgReading;
  const readerInBackground=Boolean(!reading&&bgReading);

  const hasMiniBar=Boolean(bgTts&&bgReading);

  return <>
    {activeReader&&<Reader key={activeReader.bookId} bookId={activeReader.bookId} startId={activeReader.chapterId}
      report={report} tocOrder={tocOrder} changeTocOrder={changeTocOrder}
      setUiTheme={setUiTheme} background={readerInBackground} onTtsStatus={setBgTts}
      tabs={opened} selectTab={openReading} closeTab={closeTab}
      exit={()=>leaveReading('shelf')}
      showDetail={()=>leaveReading('detail')}/>}
    {!reading&&<div className={'workspace'+(hasMiniBar?' has-mini-bar':'')}>
    <aside className="app-sidebar">
      <div className="brand"><span><BookOpen size={23}/></span><div>纸页<small>桌面阅读器</small></div></div>
      <button className="primary import-button" onClick={()=>setImportUrl('')}><Plus size={19}/>导入图书</button>
      <nav aria-label="主导航">{navigation.map(({id,label,icon:Icon})=><button key={id} className={page===id?'active':''} onClick={()=>navigate(id)}>
        <Icon size={19}/><span>{label}</span>{page===id&&<i/>}
      </button>)}</nav>
      <div className="sidebar-bottom">
        <button type="button" className="sidebar-theme-toggle" aria-pressed={uiTheme==='dark'}
          onClick={toggleUiTheme}>
          {uiTheme==='dark'?<Sun size={16}/>:<Moon size={16}/>}<span>{uiTheme==='dark'?'切换日间外观':'切换夜间外观'}</span>
        </button>
        <div className="sidebar-foot"><span className="small-dot"/><span>本机书库<small>{books.length} 本图书</small></span></div>
      </div>
    </aside>
    <main className="main">
      <div>
      <header className="topbar">
        <form className="global-search" onSubmit={event=>{event.preventDefault();setDetail(null);setPage('shelf');}}>
          <Search size={19}/><input type="search" aria-label="搜索书架" placeholder="搜索书名、作者或标签" value={query} onChange={event=>{setQuery(event.target.value);if(detail||(page!=='shelf'&&page!=='discover')){setDetail(null);setPage('shelf');}}}/>
        </form>
        <span className="topbar-note"><span className="small-dot"/> 书籍保存在此电脑</span>
      </header>
      <ReadingTabs tabs={opened} select={openReading} close={closeTab}/>
      </div>
      <div className="screen" key={detail??page}>
      {detail ? <BookPage key={detail} id={detail} back={()=>{setDetail(null);reload();}} report={report} tocOrder={tocOrder} changeTocOrder={changeTocOrder}
        deleted={()=>{
          if(bgReading?.bookId===detail) {bgTts?.stop();setBgReading(null);setBgTts(null);}
          setTabIds(ids=>ids.filter(id=>id!==detail));setDetail(null);setPage('shelf');setQuery('');reload();reloadCollections();
        }}
        read={chapterId=>openReading(detail,chapterId)} collections={collections} collectionsChanged={setCollections} shelfChanged={reload}/>:
      page==='shelf'?<section className="content shelf-page">
        <div className="page-heading shelf-heading"><div><h1>我的书架</h1><p>{books.length} 本图书{books.length?'，随时接着读。':'，等你加入第一本。'}</p></div>
          <div className="actions">
            {books.some(book=>book.source==='web')&&<button type="button" className="secondary" disabled={checkingShelf} onClick={()=>void checkShelfUpdates()}><RefreshCw size={16} className={checkingShelf?'spin':undefined}/>{checkingShelf?'正在查更…':'检查更新'}</button>}
            {!!books.length&&<button className="icon view-toggle" aria-label={list?'切换封面视图':'切换列表视图'} onClick={()=>setList(!list)}>{list?<LibraryBig size={21}/>:<List size={22}/>}</button>}
          </div>
        </div>
        {!books.length && !term && !selectedCollection ? (
          <section className="shelf-empty-hero">
            <div className="shelf-empty-icon" aria-hidden="true"><BookOpen size={34} strokeWidth={1.5}/></div>
            <h2>{ready?'给故事留一页':'正在打开书库'}</h2>
            <p>{ready?'导入一本本地 TXT / EPUB，或打开随软件附带的短篇开始阅读。':'请稍候，正在读取本机书库…'}</p>
            {ready&&<div className="actions">
              <button className="primary" onClick={()=>void addSample()}>添加示例小说<ArrowRight size={17}/></button>
              <button className="secondary" onClick={()=>setImportUrl('')}>导入自己的书</button>
            </div>}
          </section>
        ) : <>
          {!term&&!selectedCollection&&active&&<div className={'continue-feature'+(featureCompact?' compact':'')}>
            {!featureCompact&&<div className="feature-cover"><Cover book={active}/></div>}
            <div className="feature-info">
              <p className="feature-eyebrow">{active.chapter_id?'继续阅读':'最近加入'}</p>
              <h2 title={active.title}>{active.title}</h2>
              <span className="feature-meta" title={active.current_title??undefined}>{active.current_title??(active.author||sourceLabel[active.source])}{active.total>0&&active.current_ordinal!==null?` · ${active.current_ordinal+1}/${active.total} 章`:''}</span>
            </div>
            <div className="feature-actions">
              <button className="feature-button" onClick={()=>openReading(active.id)}>{active.chapter_id?'继续阅读':'开始阅读'}<ArrowRight size={16}/></button>
              <button type="button" className="icon feature-collapse" aria-label={featureCompact?'展开续读卡':'收起续读卡'} title={featureCompact?'展开续读卡':'收起为单行续读条'} onClick={toggleFeatureCompact}>
                {featureCompact?<ChevronDown size={17}/>:<ChevronUp size={17}/>}
              </button>
            </div>
          </div>}
          <div className="shelf-toolbar">
            <div className="filters" aria-label="书架筛选">
              {filters.map(([id,label])=><button className={filter===id?'active':''} key={id} onClick={()=>setFilter(id)}>{label}</button>)}
            </div>
            <div className="shelf-toolbar-right">
              <label className="toolbar-select">书单<select aria-label="按书单筛选" value={selectedCollection?.id??''} onChange={event=>setCollectionId(event.target.value)}>
                <option value="">所有图书</option>{collections.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
              </select></label>
              <button className="plain toolbar-manage" onClick={()=>setManageCollections(true)}>管理书单</button>
              <label className="toolbar-select sort-label">排序<select aria-label="书架排序" value={sort} onChange={event=>setSort(event.target.value)}>
                <option value="recent">最近阅读</option><option value="update">最近更新</option><option value="title">按书名</option></select></label>
            </div>
          </div>
          {shelf.length ? <div className={'book-grid '+(list?'list-view':'')}>{shelf.map(book=><BookTile key={book.id} book={book} open={()=>setDetail(book.id)} read={()=>openReading(book.id)} openNew={()=>openReading(book.id,book.first_new_chapter_id??undefined)} onContext={event=>{event.preventDefault();setShelfMenu({x:event.clientX,y:event.clientY,book});}}/>)}</div>:
            <Empty title={ready?(selectedCollection?'这个书单里没有符合条件的书':term?'没有匹配的书':'没有符合筛选条件的书'):'正在打开书库'}
              description={selectedCollection?'从作品页把图书加入这个书单。':term?'换一个书名、作者或标签试试。':'切换其他筛选条件，或导入新书。'} />}
        </>}
        {!term&&!selectedCollection&&!!trialBooks.length&&<section className="recent-trials" aria-label="最近试读">
          <div className="section-head"><h2>最近试读</h2><small className="muted">{trialBooks.length} 本未入架，已保留阅读进度</small></div>
          <div className="trial-list">{trialBooks.map(book=><div key={book.id} className="trial-item">
            <button type="button" className="trial-main" onClick={()=>setDetail(book.id)}>
              <Cover book={book}/>
              <span>
                <b>{book.title}</b>
                <small>{[book.author||sourceLabel[book.source],book.current_title?'读至 '+book.current_title:'尚未开始阅读'].filter(Boolean).join(' · ')}</small>
              </span>
            </button>
            <div className="actions">
              <button type="button" className="secondary" onClick={()=>openReading(book.id)}>{book.chapter_id?'继续试读':'开始试读'}</button>
              <button type="button" className="plain" onClick={()=>void addTrialToShelf(book)}>加入书架</button>
            </div>
          </div>)}</div>
        </section>}
      </section>:page==='discover'?<section className="content">
        <div className="page-heading"><h1>发现</h1><p>浏览已收录的图书，或从网页导入新作品。</p></div>
        <div className="discover-box"><Compass size={29}/><div><h2>从网页导入</h2><p>支持速读谷作品、章节、TXT 下载页面，以及具有静态目录的常见小说站。</p></div>
          <button className="primary" onClick={()=>setImportUrl(sampleLink)}>试用速读谷链接<ArrowRight size={17}/></button></div>
        {!term&&<OnlineDiscovery open={setImportUrl}/>}
        <div className="section-head"><h2>{term?'搜索结果':'已收录图书'}</h2><div className="actions">
          <select aria-label="按分类筛选" value={tag} onChange={event=>setTag(event.target.value)}><option value="">所有分类</option>{tags.map(value=><option key={value}>{value}</option>)}</select>
          <select aria-label="按来源筛选" value={origin} onChange={event=>setOrigin(event.target.value)}><option value="">所有来源</option>{Object.entries(sourceLabel).map(([key,label])=><option value={key} key={key}>{label}</option>)}</select>
        </div></div>
        {found.length?<div className="discover-list">{found.map(book=><button key={book.id} onClick={()=>setDetail(book.id)}><Cover book={book}/><div><strong>{book.title}</strong><small>{book.author||sourceLabel[book.source]}</small><span>{book.categories||sourceLabel[book.source]}</span></div><small>收录于 {formatDate(book.created)}</small></button>)}</div>:<Empty title="暂未找到符合条件的书" description="修改筛选条件，或导入一本图书。"/>}
      </section>:page==='online'?<OnlineSearch knownBooks={knownBooks} preview={setSourcePreview} manage={()=>navigate('sources')}/>:
      page==='sources'?<SourceManager report={report}/>:
      page==='downloads'?<DownloadsPage books={books} report={report} changed={reload}/>:
      <SettingsPage books={books} report={report} reload={reload} restored={restoreLibrary}/>}
      </div>
    </main>
    {manageCollections&&<CollectionManager items={collections} changed={setCollections} close={()=>setManageCollections(false)}/>}
    {shelfMenu&&<ContextMenu x={shelfMenu.x} y={shelfMenu.y} actions={shelfMenuActions} close={()=>setShelfMenu(null)}/>}
    {(importUrl!==null||sourcePreview)&&<ImportDialog initialUrl={importUrl??''} initialPreview={sourcePreview} close={()=>{setImportUrl(null);setSourcePreview(null);}} done={done} opened={openedPreview}
      batchDone={()=>{setPage('shelf');setDetail(null);setCollectionId('');setFilter('all');setQuery('');reload();}}/>}
    </div>}
    {message&&<div className="toast" role="status">{message}<button className="icon" onClick={()=>setMessage('')} aria-label="关闭提示"><X size={16}/></button></div>}
  </>;
}

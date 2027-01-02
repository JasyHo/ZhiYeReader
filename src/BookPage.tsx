import {useEffect,useRef,useState} from 'react';
import {ArrowLeft, BookOpen, Circle, CircleCheck, Download, ExternalLink, Pencil, RefreshCw, Trash2} from 'lucide-react';
import {Cover,Dialog,TocOrderSelect,formatSize} from './components';
import {BookCollections} from './Collections';
import {EditionSearch} from './EditionSearch';
import {api,errorText,sourceLabel,type Chapter,type Collection,type Detail,type EditionComparison,type TocOrder} from './types';

function ChapterComparisonList({title,chapters}:{title:string;chapters:string[]}) {
  const [limit,setLimit]=useState(30);
  if(!chapters.length)return null;
  return <details className="edition-chapters">
    <summary>{title} · {chapters.length} 章</summary>
    <ul>{chapters.slice(0,limit).map((chapter,index)=><li key={index}>{chapter}</li>)}</ul>
    {limit<chapters.length&&<button className="plain" onClick={()=>setLimit(limit+30)}>再显示 {Math.min(30,chapters.length-limit)} 章</button>}
  </details>;
}

export function BookPage({id,back,deleted,read,report,collections,collectionsChanged,shelfChanged,tocOrder,changeTocOrder}:{tocOrder:TocOrder;changeTocOrder:(order:TocOrder)=>void;id:string;back:()=>void;deleted:()=>void;read:(id?:string)=>void;report:(message:string)=>void;collections:Collection[];collectionsChanged:(items:Collection[])=>void;shelfChanged:()=>void}) {
  const [detail,setDetail]=useState<Detail>();
  const [error,setError]=useState('');
  const [query,setQuery]=useState('');
  const [readFilter,setReadFilter]=useState<'all'|'read'|'unread'>('all');
  const [page,setPage]=useState(1);
  const [edit,setEdit]=useState(false);
  const [title,setTitle]=useState('');
  const [author,setAuthor]=useState('');
  const [tag,setTag]=useState('');
  const [description,setDescription]=useState('');
  const [coverFile,setCoverFile]=useState<File>();
  const metadataAttempted=useRef(false);
  const [source,setSource]=useState('');
  const [sourceOpen,setSourceOpen]=useState(false);
  const [comparison,setComparison]=useState<EditionComparison|null>(null);
  const [busy,setBusy]=useState(false);
  const [confirm,setConfirm]=useState(false);
  const [confirmDelete,setConfirmDelete]=useState(false);
  const [exportDialog,setExportDialog]=useState(false);
  const [collectionDialog,setCollectionDialog]=useState(false);
  useEffect(()=>{
    let alive=true;
    const load=()=>void api.detail(id).then(item=>{if(alive)setDetail(item);}).catch(e=>{if(alive)setError(errorText(e));});
    load();
    const timer=window.setInterval(load,1250);
    return()=>{alive=false;clearInterval(timer);};
  },[id]);
  useEffect(()=>{
    const book=detail?.book;
    if(!book||book.source!=='web'||book.description&&book.has_cover&&!book.synopsis_placeholder&&!book.catalog_incomplete||metadataAttempted.current)return;
    metadataAttempted.current=true;
    void api.fillBookMetadata(id).catch(()=>{});
  },[detail?.book,id]);
  async function perform<T>(task:()=>Promise<T>,message?:(result:T)=>string) {
    setBusy(true);setError('');
    try {
      const result=await task();
      if(message) {const label=message(result);if(label)report(label);}
      setDetail(await api.detail(id));
    } catch(e) {setError(errorText(e));}
    finally {setBusy(false);}
  }
  async function removeBook() {
    setBusy(true);setError('');
    try {
      await api.deleteBook(id);
      report('已删除书籍');
      deleted();
    } catch(e) {setError(errorText(e));}
    finally {setBusy(false);}
  }
  if(!detail) return <section className="content"><button className="plain" onClick={back}><ArrowLeft size={17}/>返回书架</button><p role={error?'alert':'status'}>{error||'正在打开作品…'}</p></section>;
  const {book,chapters,editions}=detail;
  const synopsis=book.synopsis_placeholder?'':book.description;
  const list=chapters.filter(row=>row.title.includes(query.trim())&&(readFilter==='all'||Boolean(row.read_at)===(readFilter==='read')));
  if(tocOrder==='desc')list.reverse();
  const chapterText=(row:Chapter)=>row.state==='ready'?'已离线':row.state==='failed'?'待重试':'在线';
  const next=chapters.find(row=>!row.read_at);

  const bookCollections=collections.filter(item=>item.bookIds.includes(id));

  return <section className="content book-page">
    <button className="plain back-link" onClick={back}><ArrowLeft size={17}/>返回</button>
    <div className="book-hero">
      <Cover book={book} large/>
      <div className="book-description">
        <p className="book-source">{sourceLabel[book.source]}{book.categories&&' / '+book.categories}</p>
        <h1>{book.title}</h1><p className="byline">{book.author||'作者未填写'}</p>
        {!!bookCollections.length&&<div className="book-meta-chips" aria-label="所属书单">
          {bookCollections.map(item=><span className="collection-chip" key={item.id}>{item.name}</span>)}
        </div>}
        <div className="book-synopsis"><h2>简介</h2>
          <p className={'synopsis'+(synopsis?'':' muted')}>{synopsis||'暂无简介，可在「编辑书籍」补充。'}</p>
        </div>
        <p className="muted">{book.total} 章 · {book.saved} 章已离线 · {formatSize(book.bytes)}</p>
        {book.current_ordinal!==null&&<p className="chapter-read-count">继续读 {book.current_title} · 目录第 {book.current_ordinal+1} / {book.total} 项 · 本章 {Math.round(book.percent??0)}%</p>}
        <p className="muted"><span>已读 {book.read_count} / {book.total} 章</span>{book.seconds>0&&<span>{` · 累计阅读 ${book.seconds>=3600?Math.floor(book.seconds/3600)+' 小时 '+Math.floor((book.seconds%3600)/60)+' 分':Math.floor(book.seconds/60)+' 分 '+(book.seconds%60)+' 秒'}`}</span>}</p>
        <div className="actions">
          <button className="primary" onClick={()=>read()}><BookOpen size={18}/>{book.chapter_id?'继续阅读':'开始阅读'}</button>
          <button className={book.shelved?'danger':'secondary'} disabled={busy}
            title={book.shelved?'移出后保留阅读进度、书签和离线章节':undefined}
            onClick={()=>void perform(()=>api.setShelfMembership(id,!book.shelved),()=>{
              shelfChanged();
              return book.shelved?'已移出书架，阅读记录仍保留':'已加入书架';
            })}>{book.shelved?'移出书架':'加入书架'}</button>
          {book.source==='web'&&<>
            <button className="secondary" disabled={busy||book.saved===book.total} onClick={()=>void perform(()=>api.enqueue(id),()=> '待下载章节已加入队列')}><Download size={17}/>下载剩余章节</button>
            <button className="secondary" disabled={busy} onClick={()=>void perform(()=>api.refresh(id),count=>count?'新增 '+count+' 章':'目录已是最新')}><RefreshCw size={17}/>检查更新</button>
          </>}
        </div>
      </div>
    </div>
    <div className="book-tools">
      {Boolean(book.shelved)&&<button className="plain" onClick={()=>setCollectionDialog(true)}>加入书单</button>}
      <label>阅读状态<select value={book.state} onChange={event=>void perform(()=>api.updateBook(id,{state:event.target.value as typeof book.state}))}>
        <option value="reading">在读</option><option value="later">待读</option><option value="finished">已读完</option>
      </select></label>
      {Boolean(book.shelved)&&<button className="plain" onClick={()=>void perform(()=>api.updateBook(id,{pinned:book.pinned?0:1}))}>{book.pinned?'取消置顶':'置顶'}</button>}
      <button className="plain" onClick={()=>{setTitle(book.title);setAuthor(book.author);setTag(book.categories);setDescription(synopsis);setCoverFile(undefined);setError('');setEdit(true);}}><Pencil size={15}/>编辑书籍</button>
      {book.source==='web'&&(!synopsis||!book.has_cover)&&<button className="plain" disabled={busy}
        onClick={()=>void perform(()=>api.fillBookMetadata(id),added=>added?'已补充书籍资料':'该书源没有提供更多可用资料')}>补全书籍资料</button>}
      <button className="plain" disabled={!book.saved} onClick={()=>setExportDialog(true)}>导出</button>
      <button className="plain book-delete" disabled={busy} onClick={()=>{setError('');setConfirmDelete(true);}}><Trash2 size={15}/>删除书籍</button>
      {book.url&&<><button className="plain" onClick={()=>void perform(()=>api.openLink(book.url))}><ExternalLink size={15}/>打开原站</button>
        <button className="plain" onClick={()=>{setError('');setSourceOpen(true);}}>更换书源</button><button className="plain" disabled={!book.saved} onClick={()=>setConfirm(true)}>清理缓存</button></>}
    </div>
    {error&&<p className="error" role="alert">{error}</p>}
    <section className="catalog">
      <div className="section-head"><div><h2>章节目录</h2>{next&&<button className="plain jump" onClick={()=>read(next.id)}>打开第一章未读</button>}</div>
      <div className="actions"><input type="search" placeholder="搜索章节" aria-label="搜索目录" value={query} onChange={event=>{setQuery(event.target.value);setPage(1);}}/>
      <select aria-label="章节阅读状态" value={readFilter} onChange={event=>{setReadFilter(event.target.value as typeof readFilter);setPage(1);}}>
        <option value="all">全部章节</option><option value="unread">未读章节</option><option value="read">已读章节</option>
      </select>
      <TocOrderSelect value={tocOrder} change={order=>{changeTocOrder(order);setPage(1);}}/></div></div>
      {!list.length&&<p className="muted">没有匹配的章节。</p>}
      <div className="chapter-list">{list.slice(0,page*70).map(row=><div key={row.id}>
        <button className="chapter-open" onClick={()=>read(row.id)}><span>{row.title}</span><small className={row.state==='ready'?'ready':'muted'}>{chapterText(row)}{row.read_at?' · 已读':''}</small></button>
        <button className="icon chapter-mark" disabled={busy} aria-pressed={Boolean(row.read_at)}
          aria-label={(row.read_at?'标为未读 ':'标为已读 ')+row.title} title={row.read_at?'标为未读':'标为已读'}
          onClick={()=>void perform(()=>api.setRead(id,row.id,!row.read_at))}>{row.read_at?<CircleCheck size={17}/>:<Circle size={17}/>}</button>
        {row.url&&row.state!=='ready'&&<button className="icon" aria-label={'下载 '+row.title} title="下载本章" onClick={()=>void perform(()=>api.enqueue(id,[row.id]),()=> '已加入下载')}><Download size={16}/></button>}
      </div>)}</div>
      {list.length>page*70&&<button className="secondary more" onClick={()=>setPage(page+1)}>显示更多章节</button>}
    </section>
    {collectionDialog&&<BookCollections book={id} items={collections} changed={collectionsChanged} close={()=>setCollectionDialog(false)}/>}
    {edit&&<Dialog title="编辑书籍" close={()=>{if(!busy)setEdit(false);}}>
      <div className="stack"><label className="stack">书名<input value={title} onChange={event=>setTitle(event.target.value)}/></label>
      <label className="stack">作者<input value={author} onChange={event=>setAuthor(event.target.value)}/></label>
      <label className="stack">分类<input value={tag} onChange={event=>setTag(event.target.value)}/></label>
      <label className="stack">简介<textarea rows={4} maxLength={2000} value={description} onChange={event=>setDescription(event.target.value)}/></label>
      <label className="stack">更换封面<input type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={event=>setCoverFile(event.target.files?.[0])}/></label>
      {error&&<p className="error" role="alert">{error}</p>}</div>
      <div className="dialog-actions"><button className="primary" disabled={busy||!title.trim()} onClick={()=>void perform(async()=>{
        if(coverFile&&coverFile.size>2*1024*1024)throw new Error('封面文件超过 2 MB。');
        const image=coverFile?new Uint8Array(await coverFile.arrayBuffer()):undefined;
        await api.updateBook(id,{title,author,categories:tag,description},image);
        setEdit(false);
      },()=> '已保存书籍信息')}>保存</button></div>
    </Dialog>}
    {sourceOpen&&<Dialog title={comparison?'换源对照':'更换书源'} close={()=>{if(!busy){setSourceOpen(false);setComparison(null);setError('');}}}>
      {comparison&&<div className="edition-comparison">
        <p className="muted break" title={comparison.targetUrl}>备用来源 {new URL(comparison.targetUrl).host}</p>
        <dl className="edition-summary">
          <div><dt>匹配</dt><dd>{comparison.matched.length} 章</dd></div>
          <div><dt>备用源新增</dt><dd>{comparison.added.length} 章</dd></div>
          <div><dt>原源未匹配</dt><dd>{comparison.unmatched.length} 章</dd></div>
        </dl>
        <section className="edition-position">
          <strong>续读位置</strong>
          {comparison.progress
            ?<p>{comparison.progress.targetTitle
              ?`第 ${comparison.progress.ordinal} 项 · ${comparison.progress.targetTitle} · 第 ${comparison.progress.paragraph} 段`
              :`未匹配「${comparison.progress.title}」`}</p>
            :<p>当前没有阅读进度</p>}
        </section>
        {comparison.blocker&&<p className="error" role="alert">{comparison.blocker}</p>}
        <ChapterComparisonList title="已匹配" chapters={comparison.matched.map(row=>row.from===row.to?row.from:row.from+' → '+row.to)}/>
        <ChapterComparisonList title="备用源新增" chapters={comparison.added}/>
        <ChapterComparisonList title="原源未匹配" chapters={comparison.unmatched.map(row=>row.reasons.length?row.title+'（'+row.reasons.join('、')+'）':row.title)}/>
        <div className="dialog-actions">
          <button className="secondary" disabled={busy} onClick={()=>{setComparison(null);setError('');}}>返回书源列表</button>
          <button className="primary" disabled={busy||Boolean(comparison.blocker)} onClick={()=>void perform(
            ()=>api.switchEdition(id,comparison.token),()=>{setComparison(null);return '已切换当前书源';}
          )}>确认切换</button>
        </div>
      </div>}
      <div hidden={Boolean(comparison)}>
        <p className="muted">当前来源</p><p className="break">{book.url}</p>
        <EditionSearch detail={detail} busy={busy} select={candidate=>void perform(async()=>setComparison(await api.previewEdition(id,candidate)))}/>
        {!!editions.length&&<h3>已保存的书源</h3>}
        {editions.map(edition=><div className="source-item" key={edition.url}><span className="break">{edition.label}<small>{edition.url}</small></span>
          <button className="secondary" disabled={busy} onClick={()=>void perform(
            async()=>setComparison(await api.previewEdition(id,edition.url))
          )}>预览章节对照</button></div>)}
        {busy&&<p className="muted" role="status">正在读取书源目录…</p>}
        <form className="stack" onSubmit={event=>{event.preventDefault();void perform(()=>api.addEdition(id,source),()=>{setSource('');return '已添加备用书源';});}}>
          <label className="stack">备用目录链接<input type="url" required value={source} onChange={event=>setSource(event.target.value)}/></label>
          <button className="primary" disabled={busy||!source}>验证并添加</button>
        </form>
      </div>
      {error&&<p className="error" role="alert">{error}</p>}
    </Dialog>}
    {confirm&&<Dialog title="清理离线正文" close={()=>setConfirm(false)}>
      <p>清理这本书下载的章节正文？书架、书签和进度会继续保留。</p>
      <div className="dialog-actions"><button className="secondary" onClick={()=>setConfirm(false)}>取消</button><button className="danger" onClick={()=>{setConfirm(false);void perform(()=>api.clearDownloads(id),count=>'已清理 '+count+' 章');}}>清理</button></div>
    </Dialog>}
    {confirmDelete&&<Dialog title="删除书籍" close={()=>{if(!busy)setConfirmDelete(false);}}>
      <p>从书架删除《{book.title}》？该书的本地正文、下载任务、书签和阅读进度会一并删除。</p>
      {error&&<p className="error" role="alert">{error}</p>}
      <div className="dialog-actions"><button className="secondary" disabled={busy} onClick={()=>setConfirmDelete(false)}>取消</button>
        <button className="danger" disabled={busy} onClick={()=>void removeBook()}>确认删除</button></div>
    </Dialog>}
    {exportDialog&&<Dialog title="导出已离线章节" close={()=>setExportDialog(false)}>
      <p>当前保存了 {book.saved} / {book.total} 章。请选择适合的格式。</p>
      <div className="dialog-actions">{(['txt','epub'] as const).map(format=><button className="secondary" key={format} disabled={busy}
        onClick={()=>{setExportDialog(false);void perform(()=>api.exportBook(id,format),file=>file?'已导出 '+format.toUpperCase():'');}}>导出 {format.toUpperCase()}</button>)}</div>
    </Dialog>}
  </section>;
}

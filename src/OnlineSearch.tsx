import {useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {ArrowRight, BookOpen, Globe, Search} from 'lucide-react';
import {Empty} from './components';
import {groupBooks,matchLabel,rankBooks,sameWork} from '../shared/search.mjs';
import {recallSearch,rememberSearch,searchHistory,saveHistory,type SearchScene} from './search-session';
import {api,errorText,type Book,type Preview,type SearchSourceResult,type SourceItem,type SourceResult,type WebSearchResult} from './types';

export function OnlineSearch({knownBooks,preview,manage}:{knownBooks:Book[];preview:(item:Preview)=>void;manage:()=>void}) {
  const [saved]=useState(recallSearch);
  const [keyword,setKeyword]=useState(saved?.keyword??'');
  const [sourceId,setSourceId]=useState(saved?.sourceId??'');
  const [history,setHistory]=useState(searchHistory);
  const root=useRef<HTMLElement>(null);
  const resultsList=useRef<HTMLDivElement>(null);
  const resultPosition=useRef<{key:string;top:number}|null>(null);
  const scene=useRef<SearchScene|undefined>(undefined);
  const [sources,setSources]=useState<SourceItem[]>([]);
  const [result,setResult]=useState<SearchSourceResult[]|null>(saved?.result??null);
  const [arrival,setArrival]=useState<string[]>(saved?.arrival??[]);
  const [stopped,setStopped]=useState(saved?.stopped??false);
  const active=useRef<string|null>(null);
  const generation=useRef(0);
  const retryIds=useRef<string[]|undefined>(undefined);
  const live=useRef(true);
  const [searched,setSearched]=useState(saved?.searched);
  const [busy,setBusy]=useState(false);
  const [web,setWeb]=useState<{keyword:string;entries:WebSearchResult[]}|null>(saved?.web??null);
  const [webBusy,setWebBusy]=useState(false);
  const pendingPreview=useRef<string|null>(null);
  const [opening,setOpening]=useState(false);
  const [error,setError]=useState('');
  scene.current={keyword,sourceId,result,arrival,stopped:stopped||busy,searched,web,scroll:0};
  useLayoutEffect(()=>{
    const screen=root.current?.closest('.screen');
    if(screen)screen.scrollTop=saved?.scroll??0;
    return()=>{if(scene.current)rememberSearch({...scene.current,scroll:screen?.scrollTop??0,
      result:scene.current.result?.map(item=>['queued','searching'].includes(item.state??'')?{...item,state:'stopped'}:item)??null});};
  },[saved]);
  function preserveResultPosition() {
    const screen=root.current?.closest('.screen'),list=resultsList.current;
    if(!screen||!list||resultPosition.current)return;
    const viewport=screen.getBoundingClientRect();
    // When viewing the controls, leave the top of the list free to show new matches.
    if(list.getBoundingClientRect().top>=viewport.top)return;
    const row=Array.from(list.children).find(child=>child.getBoundingClientRect().bottom>viewport.top) as HTMLElement|undefined;
    if(row?.dataset.resultKey)resultPosition.current={key:row.dataset.resultKey,top:row.getBoundingClientRect().top};
  }
  useLayoutEffect(()=>{
    const anchor=resultPosition.current;
    resultPosition.current=null;
    const screen=root.current?.closest('.screen');
    if(!anchor||!screen)return;
    const row=Array.from(resultsList.current?.children??[]).find(child=>(child as HTMLElement).dataset.resultKey===anchor.key);
    if(row)screen.scrollTop+=row.getBoundingClientRect().top-anchor.top;
  });
  useEffect(()=>{
    live.current=true;
    void api.sources().then(items=>{if(live.current){
      setSources(items);
      const allowed=new Set(items.filter(item=>item.enabled&&item.searchable&&!item.warning).map(item=>item.id));
      setSourceId(value=>value&&!allowed.has(value)?'':value);
      setResult(rows=>rows?.filter(row=>allowed.has(row.id))??null);
    }}).catch(problem=>{if(live.current)setError(errorText(problem));});
    const unsubscribe=api.onOnlineSearch(update=>{
      if(update.requestId!==active.current)return;
      if(update.type==='start') {
        setResult(previous=>retryIds.current?
          [...(previous??[]).filter(row=>!update.sources.some(item=>item.id===row.id)),...update.sources]:update.sources);
      } else if(update.type==='source') {
        const item=update.result;
        if(item.books.length)preserveResultPosition();
        setResult(previous=>previous?.some(row=>row.id===item.id)?previous.map(row=>row.id===item.id?item:row):[...(previous??[]),item]);
        if(item.state==='done'||item.state==='failed')setArrival(previous=>previous.includes(item.id)?previous:[...previous,item.id]);
      } else {
        setBusy(false);setStopped(update.cancelled);
        if(update.cancelled)setResult(previous=>previous?.map(item=>['queued','searching'].includes(item.state??'')?{...item,state:'stopped'}:item)??null);
      }
    });
    return()=>{
      live.current=false;++generation.current;
      if(active.current)void api.cancelOnlineSearch(active.current).catch(()=>{});
      if(pendingPreview.current)void api.cancelSourcePreview(pendingPreview.current).catch(()=>{});
      pendingPreview.current=null;
      active.current=null;unsubscribe();
    };
  },[]);
  const enabled=sources.filter(item=>item.enabled&&item.searchable&&!item.warning);
  function cancelCurrent() {
    if(active.current)void api.cancelOnlineSearch(active.current).catch(()=>{});
    active.current=null;
  }
  function stop() {
    cancelCurrent();setBusy(false);setStopped(true);
    setResult(previous=>previous?.map(item=>['queued','searching'].includes(item.state??'')?{...item,state:'stopped'}:item)??null);
  }
  async function search(page=1,query=keyword,source=sourceId,ids?:string[]) {
    const term=query.trim().slice(0,120);
    if(!term||opening)return;
    if(page===1&&!ids)setHistory(previous=>{const next=[term,...previous.filter(value=>value!==term)].slice(0,20);saveHistory(next);return next;});
    cancelCurrent();++generation.current;
    const requestId=crypto.randomUUID();active.current=requestId;retryIds.current=ids;
    setBusy(true);setStopped(false);setWebBusy(false);setWeb(null);setError('');
    setSearched({keyword:term,page,source});
    setResult(previous=>ids?previous?.map(item=>ids.includes(item.id)?{...item,error:'',books:[],state:'queued'}:item)??[]:[]);
    setArrival(previous=>ids?previous.filter(id=>!ids.includes(id)):[]);
    try {await api.startOnlineSearch(requestId,term,page,source||undefined,ids);}
    catch(problem){
      if(live.current&&active.current===requestId) {
        setBusy(false);setError(errorText(problem));
        setResult(previous=>previous?.map(item=>['queued','searching'].includes(item.state??'')?{...item,state:'stopped'}:item)??null);
      }
    }
  }
  async function searchWebsite() {
    const term=keyword.trim();
    if(!term||opening)return;
    cancelCurrent();const ticket=++generation.current;
    setBusy(false);setWebBusy(true);setWeb(null);setResult(null);setError('');
    try {const entries=await api.searchWeb(term);if(live.current&&ticket===generation.current)setWeb({keyword:term,entries});}
    catch(problem){if(live.current&&ticket===generation.current)setError(errorText(problem));}
    finally {if(live.current&&ticket===generation.current)setWebBusy(false);}
  }
  function cancelPreview() {
    if(pendingPreview.current)void api.cancelSourcePreview(pendingPreview.current).catch(()=>{});
    pendingPreview.current=null;
    setOpening(false);
  }
  async function openPreview(load:(id:string)=>Promise<Preview>,source:string) {
    if(pendingPreview.current)return;
    const id=crypto.randomUUID();
    pendingPreview.current=id;
    setOpening(true);setError('');
    try {const item=await load(id);if(pendingPreview.current===id)preview(item);}
    catch(problem) {if(pendingPreview.current===id)setError(source+' · '+errorText(problem));}
    finally {if(pendingPreview.current===id){pendingPreview.current=null;setOpening(false);}}
  }
  const count=result?.reduce((sum,item)=>sum+item.books.length,0)??0;
  const completed=result?.filter(item=>item.state==='done'||item.state==='failed').length??0;
  const failed=result?.filter(item=>item.error)??[];
  const books=arrival.flatMap(id=>result?.find(item=>item.id===id)?.books??[]);
  const groups=useMemo(()=>groupBooks(books,searched?.keyword??''),[result,arrival,searched?.keyword]);
  const rankedWeb=useMemo(()=>web?rankBooks(web.entries,web.keyword):[],[web]);
  function bookStatus(book:SourceResult):'shelved'|'trial'|null {
    const matched=knownBooks.filter(item=>item.url===book.url||sameWork(item,book));
    if(!matched.length)return null;
    return matched.some(item=>item.shelved)?'shelved':'trial';
  }
  function statusBadge(status:'shelved'|'trial'|null) {
    if(!status)return null;
    return <span className={'search-status-badge status-'+status}>{status==='shelved'?'已在书架':'试读过'}</span>;
  }
  function bookButton(book:SourceResult,groupKey?:string) {
    const elapsed=result?.find(item=>item.id===book.sourceId)?.elapsedMs;
    const label=groupKey?matchLabel(book,searched?.keyword??''):'';
    const status=groupKey?bookStatus(book):null;
    return <button key={groupKey??book.sourceId+(book.request??book.url)} data-result-key={groupKey} type="button" disabled={opening} onClick={()=>void openPreview(id=>api.previewSource(book,id),book.sourceName)}>
      <span className="online-book-icon"><BookOpen size={22}/></span>
      <span><span className="online-book-title"><b>{book.title}</b>{statusBadge(status)}</span><small>{[label,book.author,book.kind,book.lastChapter].filter(Boolean).join(' · ')}</small></span>
      <small className="source-pill">{book.sourceName}{elapsed===undefined?'':' · '+(elapsed/1000).toFixed(1)+'秒'}</small><ArrowRight size={17}/>
    </button>;
  }
  return <section ref={root} className="content online-search-page">
    <div className="page-heading"><h1>在线搜书</h1><p>按书名或作者搜索。网页搜索无需配置书源，选中网页后可以尝试解析目录与样章。</p></div>
    <form className="online-search-form" onSubmit={event=>{event.preventDefault();if(enabled.length)void search();else void searchWebsite();}}>
      <label className="stack">书名或作者<input type="search" value={keyword} maxLength={120} placeholder="输入书名或作者" onChange={event=>setKeyword(event.target.value)}/></label>
      <label className="stack">搜索范围<select value={sourceId} onChange={event=>setSourceId(event.target.value)}>
        <option value="">全部已启用书源</option>{enabled.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      <button className="primary" disabled={!keyword.trim()||Boolean(opening)}>{enabled.length?<><Search size={17}/>{busy?'重新搜索':'搜索图书'}</>:<><Globe size={17}/>{webBusy?'重新搜索网页':'搜索网页'}</>}</button>
    </form>
    {!!history.length&&<div className="search-history" aria-label="最近搜索"><span>最近搜索</span>{history.map(term=><button key={term} type="button" onClick={()=>{setKeyword(term);void search(1,term);}}>{term}</button>)}<button className="plain" onClick={()=>{setHistory([]);saveHistory([]);}}>清空搜索历史</button></div>}
    <div className="source-search-meta"><p>{enabled.length} 个可搜索书源</p><div className="actions">
      {busy&&<button className="secondary" onClick={stop}>停止搜索</button>}
      {!!enabled.length&&<button className="secondary" disabled={!keyword.trim()||Boolean(opening)} onClick={()=>void searchWebsite()}><Globe size={16}/>{webBusy?'重新搜索网页':'搜索网页'}</button>}
      <button className="plain" onClick={manage}>管理搜索书源</button></div></div>
    {error&&<p className="error" role="alert">{error}</p>}
    {opening&&<div className="source-search-meta"><p className="muted" role="status">正在解析作品目录和样章…</p><button className="secondary" onClick={cancelPreview}>取消预览</button></div>}
    {web&&<>
      <div className="section-head"><h2>「{web.keyword}」网页结果</h2><small className="muted">必应 · {web.entries.length} 条</small></div>
      {!web.entries.length&&<Empty title="没有找到相关网页" description="试试完整书名，或加上作者名。"/>}
      <div className="online-search-results">
        {rankedWeb.map(hit=><button key={hit.url} type="button" disabled={opening} onClick={()=>void openPreview(id=>api.previewWeb(hit.url,id),hit.host)}>
          <span className="online-book-icon"><Globe size={20}/></span>
          <span><b>{hit.title}</b><small>{hit.snippet}</small></span><small className="source-pill">{hit.host}</small><ArrowRight size={17}/>
        </button>)}
      </div>
    </>}
    {result&&searched&&<>
      <div className="online-search-progress" role="status" aria-live="polite">
        <span>{busy?'正在搜索':stopped?'搜索已停止':'搜索结束'} · 已完成 {completed} / {result.length} 个书源 · 找到 {count} 条结果</span>
        <progress aria-label="书源搜索进度" max={Math.max(1,result.length)} value={completed}/>
      </div>
      {!!result.length&&<details className="search-source-progress"><summary>查看各书源进度</summary><ul>
        {result.map(item=><li key={item.id}><span>{item.name}{(item.health?.consecutiveFailures??0)>=3&&' · 近期反复失败'}</span><small>{item.state==='queued'?'等待中':item.state==='searching'?'搜索中':item.state==='failed'?'失败':item.state==='stopped'?'已停止':item.books.length+' 条结果'}{item.elapsedMs!==undefined?' · '+(item.elapsedMs/1000).toFixed(1)+' 秒':''}</small></li>)}
      </ul></details>}
      <div className="section-head"><h2>「{searched.keyword.trim()}」{count} 条结果</h2>
        <div className="actions"><button className="secondary" disabled={busy||Boolean(opening)||searched.page<=1} onClick={()=>void search(searched.page-1,searched.keyword,searched.source)}>上一页</button>
          <span className="muted">第 {searched.page} 页</span><button className="secondary" disabled={busy||Boolean(opening)||!count} onClick={()=>void search(searched.page+1,searched.keyword,searched.source)}>下一页</button></div></div>
      {!!failed.length&&<details className="source-errors"><summary>{failed.length} 个书源搜索失败</summary>
        <ul>{failed.map(item=><li key={item.id}>{item.name} · {item.error}</li>)}</ul>
        <button className="secondary" disabled={busy||Boolean(opening)} onClick={()=>void search(searched.page,searched.keyword,searched.source,failed.map(item=>item.id))}>重试失败书源</button>
      </details>}
      {!count&&!busy&&!error&&<Empty title={stopped?'搜索已停止':'没有找到图书'} description={stopped?'可以更换关键词重新搜索，或调整搜索范围。':'试试完整书名、作者名，或者更换搜索书源。'}/>}
      <div className="online-search-results" ref={resultsList}>
        {groups.map(group=>group.editions.length===1?bookButton(group.book,group.key):<details className="book-source-group" key={group.key} data-result-key={group.key}>
          <summary><BookOpen size={22}/><span><span className="online-book-title"><b>{group.book.title}</b>{statusBadge(bookStatus(group.book))}</span><small>{[matchLabel(group.book,searched.keyword),group.book.author].filter(Boolean).join(' · ')}</small></span><small>{new Set(group.editions.map(item=>item.sourceId)).size} 个书源 · 展开选择</small></summary>
          <div className="group-editions">{group.editions.map(book=>bookButton(book))}</div>
        </details>)}
      </div>
    </>}
  </section>;
}

import {useEffect,useRef,useState} from 'react';
import {ArrowRight, BookOpen, Globe, Search} from 'lucide-react';
import {Empty} from './components';
import {api,errorText,type Preview,type SearchSourceResult,type SourceItem,type SourceResult,type WebSearchResult} from './types';

export function OnlineSearch({preview,manage}:{preview:(item:Preview)=>void;manage:()=>void}) {
  const [keyword,setKeyword]=useState('');
  const [sourceId,setSourceId]=useState('');
  const [sources,setSources]=useState<SourceItem[]>([]);
  const [result,setResult]=useState<SearchSourceResult[]|null>(null);
  const [arrival,setArrival]=useState<string[]>([]);
  const [stopped,setStopped]=useState(false);
  const active=useRef<string|null>(null);
  const generation=useRef(0);
  const retryIds=useRef<string[]|undefined>(undefined);
  const live=useRef(true);
  const [searched,setSearched]=useState<{keyword:string;page:number;source:string}>();
  const [busy,setBusy]=useState(false);
  const [web,setWeb]=useState<{keyword:string;entries:WebSearchResult[]}|null>(null);
  const [webBusy,setWebBusy]=useState(false);
  const [opening,setOpening]=useState<string|null>(null);
  const [error,setError]=useState('');
  useEffect(()=>{
    live.current=true;
    void api.sources().then(items=>{if(live.current)setSources(items);}).catch(problem=>{if(live.current)setError(errorText(problem));});
    const unsubscribe=api.onOnlineSearch(update=>{
      if(update.requestId!==active.current)return;
      if(update.type==='start') {
        setResult(previous=>retryIds.current?
          [...(previous??[]).filter(row=>!update.sources.some(item=>item.id===row.id)),...update.sources]:update.sources);
      } else if(update.type==='source') {
        const item=update.result;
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
  async function openWebsite(hit:WebSearchResult) {
    setOpening(hit.url);setError('');
    try {const item=await api.previewWeb(hit.url);if(live.current)preview(item);}
    catch(problem) {if(live.current)setError(hit.host+' · '+errorText(problem));}
    finally {if(live.current)setOpening(null);}
  }
  async function open(book:SourceResult) {
    setOpening(book.url);setError('');
    try {const item=await api.previewSource(book);if(live.current)preview(item);}
    catch(problem) {if(live.current)setError(errorText(problem));}
    finally {if(live.current)setOpening(null);}
  }
  const count=result?.reduce((sum,item)=>sum+item.books.length,0)??0;
  const completed=result?.filter(item=>item.state==='done'||item.state==='failed').length??0;
  const failed=result?.filter(item=>item.error)??[];
  const books=arrival.flatMap(id=>result?.find(item=>item.id===id)?.books??[]);
  return <section className="content online-search-page">
    <div className="page-heading"><h1>在线搜书</h1><p>按书名或作者搜索。网页搜索无需配置书源，选中网页后可以尝试解析目录与样章。</p></div>
    <form className="online-search-form" onSubmit={event=>{event.preventDefault();if(enabled.length)void search();else void searchWebsite();}}>
      <label className="stack">书名或作者<input type="search" value={keyword} maxLength={120} placeholder="输入书名或作者" onChange={event=>setKeyword(event.target.value)}/></label>
      <label className="stack">搜索范围<select value={sourceId} onChange={event=>setSourceId(event.target.value)}>
        <option value="">全部已启用书源</option>{enabled.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      <button className="primary" disabled={!keyword.trim()||Boolean(opening)}>{enabled.length?<><Search size={17}/>{busy?'重新搜索':'搜索图书'}</>:<><Globe size={17}/>{webBusy?'重新搜索网页':'搜索网页'}</>}</button>
    </form>
    <div className="source-search-meta"><p>{enabled.length} 个可搜索书源</p><div className="actions">
      {busy&&<button className="secondary" onClick={stop}>停止搜索</button>}
      {!!enabled.length&&<button className="secondary" disabled={!keyword.trim()||Boolean(opening)} onClick={()=>void searchWebsite()}><Globe size={16}/>{webBusy?'重新搜索网页':'搜索网页'}</button>}
      <button className="plain" onClick={manage}>管理搜索书源</button></div></div>
    {error&&<p className="error" role="alert">{error}</p>}
    {opening&&<p className="muted" role="status">正在解析作品目录和样章…</p>}
    {web&&<>
      <div className="section-head"><h2>「{web.keyword}」网页结果</h2><small className="muted">必应 · {web.entries.length} 条</small></div>
      {!web.entries.length&&<Empty title="没有找到相关网页" description="试试完整书名，或加上作者名。"/>}
      <div className="online-search-results">
        {web.entries.map(hit=><button key={hit.url} type="button" disabled={Boolean(opening)} onClick={()=>void openWebsite(hit)}>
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
        {result.map(item=><li key={item.id}><span>{item.name}</span><small>{item.state==='queued'?'等待中':item.state==='searching'?'搜索中':item.state==='failed'?'失败':item.state==='stopped'?'已停止':item.books.length+' 条结果'}{item.elapsedMs!==undefined?' · '+(item.elapsedMs/1000).toFixed(1)+' 秒':''}</small></li>)}
      </ul></details>}
      <div className="section-head"><h2>「{searched.keyword.trim()}」{count} 条结果</h2>
        <div className="actions"><button className="secondary" disabled={busy||Boolean(opening)||searched.page<=1} onClick={()=>void search(searched.page-1,searched.keyword,searched.source)}>上一页</button>
          <span className="muted">第 {searched.page} 页</span><button className="secondary" disabled={busy||Boolean(opening)||!count} onClick={()=>void search(searched.page+1,searched.keyword,searched.source)}>下一页</button></div></div>
      {!!failed.length&&<details className="source-errors"><summary>{failed.length} 个书源搜索失败</summary>
        <ul>{failed.map(item=><li key={item.id}>{item.name} · {item.error}</li>)}</ul>
        <button className="secondary" disabled={busy||Boolean(opening)} onClick={()=>void search(searched.page,searched.keyword,searched.source,failed.map(item=>item.id))}>重试失败书源</button>
      </details>}
      {!count&&!busy&&!error&&<Empty title={stopped?'搜索已停止':'没有找到图书'} description={stopped?'可以更换关键词重新搜索，或调整搜索范围。':'试试完整书名、作者名，或者更换搜索书源。'}/>}
      <div className="online-search-results">
        {books.map(book=><button key={book.sourceId+(book.request??book.url)} type="button" disabled={Boolean(opening)} onClick={()=>void open(book)}>
          <span className="online-book-icon"><BookOpen size={22}/></span>
          <span><b>{book.title}</b><small>{[book.author,book.kind,book.lastChapter].filter(Boolean).join(' · ')}</small></span>
          <small className="source-pill">{book.sourceName}</small><ArrowRight size={17}/>
        </button>)}
      </div>
    </>}
  </section>;
}

import {useEffect,useState} from 'react';
import {ArrowRight, BookOpen, Globe, Search} from 'lucide-react';
import {Empty} from './components';
import {api,errorText,type Preview,type SearchSourceResult,type SourceItem,type SourceResult,type WebSearchResult} from './types';

export function OnlineSearch({preview,manage}:{preview:(item:Preview)=>void;manage:()=>void}) {
  const [keyword,setKeyword]=useState('');
  const [sourceId,setSourceId]=useState('');
  const [sources,setSources]=useState<SourceItem[]>([]);
  const [result,setResult]=useState<SearchSourceResult[]|null>(null);
  const [searched,setSearched]=useState<{keyword:string;page:number;source:string}>();
  const [busy,setBusy]=useState(false);
  const [web,setWeb]=useState<{keyword:string;entries:WebSearchResult[]}|null>(null);
  const [webBusy,setWebBusy]=useState(false);
  const [opening,setOpening]=useState<string|null>(null);
  const [error,setError]=useState('');
  useEffect(()=>{
    void api.sources().then(setSources).catch(problem=>setError(errorText(problem)));
  },[]);
  const enabled=sources.filter(item=>item.enabled&&item.searchable&&!item.warning);
  async function search(page=1,query=keyword,source=sourceId) {
    if(!query.trim()||busy)return;
    setBusy(true);setWeb(null);setError('');
    try {setResult(await api.searchOnline(query,page,source||undefined));setSearched({keyword:query,page,source});}
    catch(problem){setResult(null);setError(errorText(problem));}
    finally {setBusy(false);}
  }
  async function searchWebsite() {
    const term=keyword.trim();
    if(!term||busy||webBusy)return;
    setWebBusy(true);setWeb(null);setResult(null);setError('');
    try {setWeb({keyword:term,entries:await api.searchWeb(term)});}
    catch(problem){setError(errorText(problem));}
    finally {setWebBusy(false);}
  }
  async function openWebsite(hit:WebSearchResult) {
    setOpening(hit.url);setError('');
    try {preview(await api.previewWeb(hit.url));}
    catch(problem) {setError(hit.host+' · '+errorText(problem));}
    finally {setOpening(null);}
  }
  async function open(book:SourceResult) {
    setOpening(book.url);setError('');
    try {preview(await api.previewSource(book));}
    catch(problem) {setError(errorText(problem));}
    finally {setOpening(null);}
  }
  const count=result?.reduce((sum,item)=>sum+item.books.length,0)??0;
  return <section className="content online-search-page">
    <div className="page-heading"><h1>在线搜书</h1><p>按书名或作者搜索。网页搜索无需配置书源，选中网页后可以尝试解析目录与样章。</p></div>
    <form className="online-search-form" onSubmit={event=>{event.preventDefault();if(enabled.length)void search();else void searchWebsite();}}>
      <label className="stack">书名或作者<input type="search" value={keyword} placeholder="输入书名或作者" onChange={event=>setKeyword(event.target.value)}/></label>
      <label className="stack">搜索范围<select value={sourceId} onChange={event=>setSourceId(event.target.value)}>
        <option value="">全部已启用书源</option>{enabled.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      <button className="primary" disabled={!keyword.trim()||busy||webBusy||Boolean(opening)}>{enabled.length?<><Search size={17}/>{busy?'正在搜索…':'搜索图书'}</>:<><Globe size={17}/>{webBusy?'正在搜索网页…':'搜索网页'}</>}</button>
    </form>
    <div className="source-search-meta"><p>{enabled.length} 个可搜索书源</p><div className="actions">
      {!!enabled.length&&<button className="secondary" disabled={!keyword.trim()||busy||webBusy||Boolean(opening)} onClick={()=>void searchWebsite()}><Globe size={16}/>{webBusy?'正在搜索网页…':'搜索网页'}</button>}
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
      <div className="section-head"><h2>「{searched.keyword.trim()}」{count} 条结果</h2>
        <div className="actions"><button className="secondary" disabled={busy||Boolean(opening)||searched.page<=1} onClick={()=>void search(searched.page-1,searched.keyword,searched.source)}>上一页</button>
          <span className="muted">第 {searched.page} 页</span><button className="secondary" disabled={busy||Boolean(opening)||!count} onClick={()=>void search(searched.page+1,searched.keyword,searched.source)}>下一页</button></div></div>
      {result.some(item=>item.error)&&<details className="source-errors"><summary>{result.filter(item=>item.error).length} 个书源搜索失败</summary>
        <ul>{result.filter(item=>item.error).map(item=><li key={item.id}>{item.name} · {item.error}</li>)}</ul></details>}
      {!count&&<Empty title="没有找到图书" description="试试完整书名、作者名，或者更换搜索书源。"/>}
      <div className="online-search-results">
        {result.flatMap(item=>item.books).map(book=><button key={book.sourceId+(book.request??book.url)} type="button" disabled={Boolean(opening)} onClick={()=>void open(book)}>
          <span className="online-book-icon"><BookOpen size={22}/></span>
          <span><b>{book.title}</b><small>{[book.author,book.kind,book.lastChapter].filter(Boolean).join(' · ')}</small></span>
          <small className="source-pill">{book.sourceName}</small><ArrowRight size={17}/>
        </button>)}
      </div>
    </>}
  </section>;
}

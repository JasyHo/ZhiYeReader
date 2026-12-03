import {useEffect,useMemo,useState} from 'react';
import {sameWork} from '../shared/search.mjs';
import {api,errorText,type Detail,type SearchSourceResult,type SourceResult} from './types';

export function EditionSearch({detail,busy,select}:{detail:Detail;busy:boolean;select:(result:SourceResult)=>void}) {
  const {book,sourceId}=detail;
  const [attempt,setAttempt]=useState(0);
  const [request,setRequest]=useState<string|null>(null);
  const [sources,setSources]=useState<SearchSourceResult[]>([]);
  const [problem,setProblem]=useState('');
  const [stopped,setStopped]=useState(false);
  useEffect(()=>{
    const id=crypto.randomUUID();
    let live=true;
    setRequest(id);setSources([]);setProblem('');setStopped(false);
    const unsubscribe=api.onOnlineSearch(update=>{
      if(update.requestId!==id)return;
      if(update.type==='start')setSources(update.sources);
      else if(update.type==='source')setSources(previous=>previous.map(row=>row.id===update.result.id?update.result:row));
      else {setRequest(null);setStopped(update.cancelled);}
    });
    void api.startOnlineSearch(id,book.title,1).catch(error=>{
      if(live){setRequest(null);setProblem(errorText(error));}
    });
    return ()=>{live=false;unsubscribe();void api.cancelOnlineSearch(id).catch(()=>{});};
  },[book.title,attempt]);
  const candidates=useMemo(()=>sources.flatMap(source=>source.books.filter(candidate=>
    candidate.sourceId!==sourceId&&(candidate.request||candidate.url!==book.url)&&sameWork(book,candidate))),[sources,book.title,book.author,book.url,sourceId]);
  const completed=sources.filter(row=>row.state==='done'||row.state==='failed').length;
  return <section className="edition-search" aria-label="在线候选书源">
    <div className="source-search-meta">
      <p className="muted" role="status">{request?'正在搜索「'+book.title+'」':stopped?'已停止搜索':'找到 '+candidates.length+' 个候选结果'}{sources.length?' · 已完成 '+completed+' / '+sources.length+' 个书源':''}</p>
      {request
        ?<button className="secondary" onClick={()=>void api.cancelOnlineSearch(request).catch(error=>setProblem(errorText(error)))}>停止搜索</button>
        :<button className="secondary" disabled={busy} onClick={()=>setAttempt(value=>value+1)}>重新搜索</button>}
    </div>
    {problem&&<p className="error" role="alert">{problem}</p>}
    {!request&&!candidates.length&&!problem&&<p className="muted">没有找到其他同名来源。可以尝试手动添加目录链接。</p>}
    {!!candidates.length&&<ul className="edition-candidates">
      {candidates.map(candidate=><li className="source-item" key={candidate.sourceId+'\0'+(candidate.request??candidate.url)}>
        <span className="break"><strong>{candidate.sourceName}</strong><small>{[candidate.author,candidate.lastChapter,new URL(candidate.url).host].filter(Boolean).join(' · ')}</small></span>
        <button className="secondary" disabled={busy} onClick={()=>select(candidate)}>预览章节对照</button>
      </li>)}
    </ul>}
  </section>;
}

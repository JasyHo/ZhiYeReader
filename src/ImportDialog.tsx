import {useState, type DragEvent} from 'react';
import { ArrowLeft, ArrowRight, FileText, FolderOpen, Link2, Plus, Upload } from 'lucide-react';
import { Dialog } from './components';
import { api,errorText,type PickedBatch,type Preview } from './types';

const suduExample='https://www.suduguu.com/157/txt.html#dir';
type Batch = {names:string[]; add:(index:number)=>Promise<{existing:boolean}>; token?:string};
type BatchResult = {state:'added'|'existing'|'failed';error?:string};
type Pick = Preview | {kind:'single';preview:Preview} | PickedBatch | null;
const labels={added:'已导入',existing:'已在书架',failed:'导入失败'};

export function ImportDialog({close,done,opened,batchDone,initialUrl='',initialPreview=null}:{close:()=>void;done:(id:string,existing:boolean)=>void;opened:(id:string,directRead?:boolean)=>void;batchDone:()=>void;initialUrl?:string;initialPreview?:Preview|null}) {
  const [tab,setTab]=useState<'file'|'web'>(initialUrl?'web':'file');
  const [url,setUrl]=useState(initialUrl);
  const [item,setItem]=useState<Preview|null>(initialPreview);
  const [title,setTitle]=useState(initialPreview?.title??'');
  const [author,setAuthor]=useState(initialPreview?.author??'');
  const [start,setStart]=useState(1);
  const [end,setEnd]=useState(initialPreview?Math.min(3,initialPreview.chapters.length):1);
  const [error,setError]=useState('');
  const [savedSource,setSavedSource]=useState('');
  const [busy,setBusy]=useState(false);
  const [batch,setBatch]=useState<Batch|null>(null);
  const [results,setResults]=useState<BatchResult[]>([]);
  const [dragging,setDragging]=useState(false);

  async function preview(promise:()=>Promise<Pick>) {
    setBusy(true);setError('');
    try {
      const chosen=await promise();
      if(chosen&&'kind' in chosen&&chosen.kind==='batch') {
        setResults([]);setBatch({names:chosen.names,token:chosen.token,add:index=>api.importPicked(chosen.token,index)});
        return;
      }
      const result=chosen&&'kind' in chosen?chosen.preview:chosen;
      if(result) {
        setSavedSource('');setItem(result);setTitle(result.title);setAuthor(result.author);setStart(1);
        setEnd(result.source==='web'?Math.min(3,result.chapters.length):result.chapters.length);
      }
    } catch(e) {setError(errorText(e));}
    finally {setBusy(false);}
  }

  async function drop(event:DragEvent) {
    event.preventDefault();setDragging(false);
    const files=Array.from(event.dataTransfer.files);
    if (busy||!files.length) return;
    if (files.length>1) {
      setError('');setResults([]);
      setBatch({names:files.map(file=>file.name),add:async index=>{
        const target=files[index];
        if(target.size>32*1024*1024)throw new Error('文件不能超过 32 MB。');
        return api.importFile(target.name,new Uint8Array(await target.arrayBuffer()));
      }});
      return;
    }
    const [file]=files;
    if (file.size>32*1024*1024) {setError('文件不能超过 32 MB。');return;}
    await preview(async()=>api.previewFile(file.name,new Uint8Array(await file.arrayBuffer())));
  }

  function release() {
    if(batch?.token) void api.releaseBatch(batch.token);
  }
  async function importBatch() {
    if(!batch||busy||results.length)return;
    setBusy(true);
    const current:BatchResult[]=[];
    for(let index=0;index<batch.names.length;index++) {
      try {
        const {existing}=await batch.add(index);
        current.push({state:existing?'existing':'added'});
      } catch(error) { current.push({state:'failed',error:errorText(error)}); }
      setResults([...current]);
    }
    release();
    setBusy(false);
    batchDone();
  }

  async function saveSource() {
    if(!item)return;
    setBusy(true);setError('');
    try {setSavedSource((await api.savePreviewSource(item.token)).name);}
    catch(e) {setError(errorText(e));}
    finally {setBusy(false);}
  }
  async function confirm(intent:'open'|'read'|'add') {
    if(!item) return;
    setBusy(true);setError('');
    try {
      if(intent==='open'||intent==='read') {
        const result=await api.openPreview(item.token,title,author);
        opened(result.id,intent==='read');
      } else {
        const result=await api.commit(item.token,start,end,title,author);
        done(result.id,result.existing);
      }
    } catch(e) {setError(errorText(e));setBusy(false);}
  }

  const finished=Boolean(batch&&results.length===batch.names.length);
  return <Dialog title="导入图书" close={()=>{if(!busy){release();close();}}}>
    {batch?<section className="batch-preview">
      <h3>{finished?'批量导入结果':'批量导入 '+batch.names.length+' 本图书'}</h3>
      <p className="muted" role="status">{finished
        ? '导入 '+results.filter(row=>row.state==='added').length+' 本，已在书架 '+results.filter(row=>row.state==='existing').length+' 本，失败 '+results.filter(row=>row.state==='failed').length+' 本'
        : busy?'已处理 '+results.length+' / '+batch.names.length+' 本':'确认后逐本导入，可查看每个文件的结果。'}</p>
      <ul className="batch-items">{batch.names.map((name,index)=><li key={index}><span>{name}</span>
        <small data-result={results[index]?.state}>{results[index]?labels[results[index].state]:'待导入'}</small>
        {results[index]?.error&&<em>{results[index].error}</em>}</li>)}</ul>
      <div className="dialog-actions">{finished?<button className="primary" onClick={close}>完成</button>:<>
        <button className="secondary" disabled={busy} onClick={()=>{release();setBatch(null);}}>重新选择</button>
        <button className="primary" disabled={busy} onClick={()=>void importBatch()}>开始批量导入</button></>}</div>
    </section>:!item ? <>
      <div className="tabs"><button className={tab==='file'?'active':''} onClick={()=>{setTab('file');setError('');}}><FileText size={17}/>本地文件</button><button className={tab==='web'?'active':''} onClick={()=>{setTab('web');setError('');}}><Link2 size={17}/>小说链接</button></div>
      {tab==='file'?<><button className={'dropzone'+(dragging?' dragging':'')} disabled={busy}
        onDragOver={event=>{event.preventDefault();setDragging(true);}} onDragLeave={()=>setDragging(false)}
        onDrop={event=>void drop(event)} onClick={()=>void preview(api.choose)}>
        <Upload size={25}/><strong>选择文件或拖到这里</strong><small>支持多选 TXT／EPUB，单本不超过 32 MB</small>
      </button><div className="dialog-actions"><button className="secondary" disabled={busy}
        onClick={()=>void preview(api.chooseFolder)}><FolderOpen size={16}/>从文件夹导入</button></div></>:<form className="stack" onSubmit={event=>{event.preventDefault();void preview(()=>api.previewWeb(url));}}>
        <label className="stack">小说链接<input type="url" required placeholder="粘贴作品页、目录页或速读谷 TXT 下载页" value={url} onChange={event=>setUrl(event.target.value)}/></label>
        <div className="dialog-actions"><button className="plain" type="button" onClick={()=>setUrl(suduExample)}>填入示例链接</button><button className="primary" disabled={busy||!url}>解析目录<ArrowRight size={17}/></button></div>
      </form>}
    </>:<>
      <button className="plain back-link" disabled={busy} onClick={()=>{if(initialPreview){close();return;}setItem(null);setError('');}}><ArrowLeft size={16}/>{initialPreview?'返回搜索':'重新选择'}</button>
      <div className="grid-two"><label className="stack">书名<input value={title} onChange={event=>setTitle(event.target.value)}/></label><label className="stack">作者<input value={author} onChange={event=>setAuthor(event.target.value)}/></label></div>
      <section className="import-preview"><h3>已识别 {item.chapters.length} 章</h3>
        <ol>{item.chapters.slice(0,7).map((label,i)=><li key={i}>{label}</li>)}</ol>
        {item.chapters.length>7&&<p className="muted">其余 {item.chapters.length-7} 章可在作品目录中查看。</p>}
        {item.sample.length>0&&<details><summary>预览首章正文</summary>{item.sample.map((line,i)=><p key={i}>{line}</p>)}</details>}
        {item.warning&&<p className="muted">{item.warning}</p>}
      </section>
      {item.generatedSource&&<div className="source-import-status">
        {savedSource?<p role="status">已将 {savedSource} 保存到书源管理。</p>:<>
          <p>{item.generatedSource.searchable?'已验证站内搜书、目录和正文，可保存后继续搜书。':'已识别目录和正文，可保存规则来解析此站的同类目录链接。'}</p>
          <button className="secondary" disabled={busy} onClick={()=>void saveSource()}><Plus size={16}/>保存为书源</button>
        </>}
      </div>}
      {item.source==='web'&&<fieldset className="import-range"><legend>加入书架后下载</legend>
        <label>从第 <input type="number" aria-label="起始章节" min={1} max={item.chapters.length} value={start} onChange={event=>setStart(Number(event.target.value))}/> 章</label>
        <label>到第 <input type="number" aria-label="结束章节" min={start} max={item.chapters.length} value={end} onChange={event=>setEnd(Number(event.target.value))}/> 章</label>
        <button className="secondary" onClick={()=>{setStart(1);setEnd(item.chapters.length);}}>整本</button>
      </fieldset>}
      <div className="dialog-actions">
        {initialPreview&&item.source==='web'&&<>
          <button className="plain" disabled={busy||!title.trim()} onClick={()=>void confirm('read')}>直达首章正文</button>
          <button className="primary" disabled={busy||!title.trim()} onClick={()=>void confirm('open')}>开始阅读<ArrowRight size={17}/></button>
        </>}
        <button className={initialPreview&&item.source==='web'?'secondary':'primary'} disabled={busy||!title.trim()||start<1||end<start||end>item.chapters.length} onClick={()=>void confirm('add')}>加入书架</button>
      </div>
    </>}
    {busy&&!batch&&<p className="muted" role="status">正在处理，请稍候…</p>}
    {error&&<p className="error" role="alert">{error}</p>}
  </Dialog>;
}

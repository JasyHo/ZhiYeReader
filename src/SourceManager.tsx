import {useEffect,useState} from 'react';
import {Download, FileJson, FlaskConical, Link2, Pencil, Plus, Trash2, Upload} from 'lucide-react';
import {Dialog, Empty} from './components';
import {api,errorText,type SourceImport,type SourceItem,type SourceTest} from './types';

const example={
  bookSourceName:'我的小说书源',bookSourceUrl:'https://example.org/',bookSourceType:0,enabled:true,
  searchUrl:'/search?q={{key}}&page={{page}}',
  ruleSearch:{bookList:'.book',name:'.title@text',author:'.author@text',bookUrl:'a@href'},
  ruleBookInfo:{name:'h1@text',intro:'.intro@text',tocUrl:'.toc-link@href'},
  ruleToc:{chapterList:'.chapter-list a',chapterName:'text',chapterUrl:'@href'},
  ruleContent:{content:'.chapter-content@html'}
};

function importLabel(report:SourceImport) {
  return '新增 '+report.added+' 个，更新 '+report.updated+' 个，重复 '+report.skipped+' 个。'
    +(report.disabled?' '+report.disabled+' 个已导入为停用，可按需开启。':'')
    +(report.limited?' '+report.limited+' 个需要当前版本尚未支持的规则。':'');
}

export function SourceManager({report}:{report:(text:string)=>void}) {
  const [sources,setSources]=useState<SourceItem[]>([]);
  const [loaded,setLoaded]=useState(false);
  const [selection,setSelection]=useState<Set<string>>(new Set());
  const [deleting,setDeleting]=useState<SourceItem[]>([]);
  const [query,setQuery]=useState('');
  const [page,setPage]=useState(1);
  const [busy,setBusy]=useState(false);
  const [problem,setProblem]=useState('');
  const [editor,setEditor]=useState<{id:string|null;title:string}|null>(null);
  const [text,setText]=useState('');
  const [linkDialog,setLinkDialog]=useState(false);
  const [link,setLink]=useState('');
  const [linkFilter,setLinkFilter]=useState('');
  const [imported,setImported]=useState<SourceImport|null>(null);
  const [testing,setTesting]=useState<SourceItem|null>(null);
  const [keyword,setKeyword]=useState('');
  const [test,setTest]=useState<SourceTest|null>(null);
  const reload=()=>api.sources().then(items=>{setSources(items);setLoaded(true);}).catch(error=>setProblem(errorText(error)));
  useEffect(()=>{void reload();},[]);

  function accept(data:SourceImport) {
    setSources(data.items);setImported(data);setPage(1);
    if(!data.errors.length)setEditor(null);
  }
  async function importFile() {
    setBusy(true);setProblem('');setImported(null);
    try {const result=await api.importSources();if(result)accept(result);}
    catch(error){setProblem(errorText(error));}
    finally {setBusy(false);}
  }
  async function importLink() {
    setBusy(true);setProblem('');setImported(null);
    try {
      accept(await api.importSourceLink(link,linkFilter));
      setLinkDialog(false);
    } catch(error){setProblem(errorText(error));}
    finally {setBusy(false);}
  }
  async function save() {
    if(!editor)return;
    setBusy(true);setProblem('');setImported(null);
    try {accept(await api.saveSources(text,editor.id));}
    catch(error){setProblem(errorText(error));}
    finally {setBusy(false);}
  }
  async function edit(item:SourceItem) {
    setBusy(true);setProblem('');
    try {
      setText(JSON.stringify(await api.sourceDefinition(item.id),null,2));
      setEditor({id:item.id,title:'编辑 '+item.name});setImported(null);
    } catch(error){setProblem(errorText(error));}
    finally {setBusy(false);}
  }
  function add(paste:boolean) {
    setProblem('');setImported(null);setText(paste?'':JSON.stringify(example,null,2));
    setEditor({id:null,title:paste?'粘贴 JSON 书源':'添加书源'});
  }
  async function toggle(item:SourceItem,enabled:boolean) {
    setBusy(true);setProblem('');
    try {
      const updated=await api.sourceEnabled(item.id,enabled);
      setSources(updated);
      const current=updated.find(source=>source.id===item.id);
      if(testing?.id===item.id&&current)setTesting(current);
      report((enabled?'已启用 ':'已停用 ')+item.name);
    }
    catch(error){setProblem(errorText(error));}
    finally {setBusy(false);}
  }
  async function enableSelected(enabled:boolean) {
    setBusy(true);setProblem('');
    try {
      const result=await api.setSourcesEnabled([...selection],enabled);
      setSources(result.items);
      report('已'+(enabled?'启用 ':'停用 ')+result.changed+' 个书源'
        +(result.blocked?'，'+result.blocked+' 个书源的规则暂不兼容':''));
    } catch(error){setProblem(errorText(error));}
    finally {setBusy(false);}
  }
  async function disableUnusable() {
    setBusy(true);setProblem('');
    try {
      const result=await api.disableUnusableSources();
      setSources(result.items);
      report('已停用 '+result.changed+' 个不可用书源');
    } catch(error){setProblem(errorText(error));}
    finally {setBusy(false);}
  }
  async function removeSelected() {
    setBusy(true);setProblem('');
    const ids=deleting.map(item=>item.id);
    try {
      const result=await api.deleteSources(ids);
      setSources(result.items);setDeleting([]);setImported(null);
      setSelection(previous=>{
        const next=new Set(previous);
        for(const id of ids)next.delete(id);
        return next;
      });
      report('已删除 '+result.changed+' 个书源');
    } catch(error){setProblem(errorText(error));}
    finally {setBusy(false);}
  }
  async function restoreBuiltin() {
    setBusy(true);setProblem('');
    try {setSources(await api.restoreBuiltinSource());report('已恢复内置书源');}
    catch(error){setProblem(errorText(error));}
    finally {setBusy(false);}
  }
  function select(id:string,checked:boolean) {
    setSelection(previous=>{
      const next=new Set(previous);
      if(checked)next.add(id);
      else next.delete(id);
      return next;
    });
  }
  async function saveFile(id?:string) {
    setBusy(true);setProblem('');
    try {if(await api.exportSources(id))report('已导出书源 JSON');}
    catch(error){setProblem(errorText(error));}
    finally {setBusy(false);}
  }
  async function runTest() {
    if(!testing)return;
    setBusy(true);setProblem('');setTest(null);
    try {setTest(await api.testSource(testing.id,keyword));await reload();}
    catch(error){setProblem(errorText(error));}
    finally {setBusy(false);}
  }
  const term=query.trim().toLowerCase();
  const list=sources.filter(item=>[item.name,item.group,item.url].some(value=>String(value).toLowerCase().includes(term)));
  const selected=sources.filter(item=>selection.has(item.id));
  const unusable=sources.filter(item=>item.enabled&&item.unusableReason);
  const allSelected=list.length>0&&list.every(item=>selection.has(item.id));
  const pageSize=40;
  const pages=Math.max(1,Math.ceil(list.length/pageSize));
  const current=Math.min(page,pages);
  const shown=list.slice((current-1)*pageSize,current*pageSize);
  return <section className="content sources-page">
    <div className="page-heading"><h1>书源管理</h1><p>启用的书源会加入在线搜索。支持常见「阅读 3.0」JSON 规则。</p></div>
    <div className="section-head"><div className="actions">
      <button className="primary" disabled={busy} onClick={()=>add(false)}><Plus size={16}/>添加书源</button>
      <button className="secondary" disabled={busy} onClick={()=>void importFile()}><Upload size={16}/>导入 JSON</button>
      <button className="secondary" disabled={busy} onClick={()=>add(true)}><FileJson size={16}/>粘贴 JSON</button>
      <button className="secondary" disabled={busy} onClick={()=>{setLink('');setLinkFilter('');setProblem('');setImported(null);setLinkDialog(true);}}><Link2 size={16}/>链接导入</button>
      <button className="secondary" disabled={busy||!sources.length} onClick={()=>void saveFile()}><Download size={16}/>导出全部</button>
      <button className="secondary" disabled={busy||!unusable.length} onClick={()=>void disableUnusable()}>一键停用不可用书源{unusable.length?'（'+unusable.length+'）':''}</button>
      {loaded&&!sources.some(item=>item.builtin)&&<button className="secondary" disabled={busy} onClick={()=>void restoreBuiltin()}>恢复内置书源</button>}
    </div><div className="actions source-filter">
      <button className="secondary" disabled={busy||!list.length} onClick={()=>setSelection(new Set(allSelected?[]:list.map(item=>item.id)))}>{allSelected?'取消全选':term?'全选筛选结果':'全选书源'}</button>
      <input aria-label="筛选书源" type="search" placeholder="名称、分组或地址" value={query} onChange={event=>{setQuery(event.target.value);setPage(1);setSelection(new Set());}}/>
    </div></div>
    <p className="muted">一键停用依据最近 7 天的失败测试、连续 3 次搜索失败及不兼容规则。未命中测试书名的来源可换词重测。</p>
    {!!selected.length&&<div className="source-selection">
      <span className="muted" aria-live="polite">已选 {selected.length} 个</span>
      <div className="actions">
        <button className="secondary" disabled={busy||!selected.some(item=>!item.enabled&&!item.warning)} onClick={()=>void enableSelected(true)}>启用选中</button>
        <button className="secondary" disabled={busy||!selected.some(item=>item.enabled)} onClick={()=>void enableSelected(false)}>停用选中</button>
        <button className="danger" disabled={busy} onClick={()=>{setProblem('');setDeleting(selected);}}>删除选中</button>
      </div>
    </div>}
    {problem&&!editor&&!testing&&!linkDialog&&!deleting.length&&<p className="error" role="alert">{problem}</p>}
    {imported&&!editor&&<div className="source-import-status" role="status"><p>{importLabel(imported)}</p>
      {!!imported.errors.length&&<ul>{imported.errors.map(err=><li key={err}>{err}</li>)}</ul>}</div>}
    {!list.length&&<Empty title="没有匹配的书源" description="换个关键词，或选择添加书源。"/>}
    <div className="source-list">
      {shown.map(item=><article className={'source-row'+(selection.has(item.id)?' selected':'')} key={item.id}>
        <div className="source-row-main">
          <input type="checkbox" aria-label={'选中 '+item.name} checked={selection.has(item.id)} disabled={busy}
            onChange={event=>select(item.id,event.target.checked)}/>
          <div><h2>{item.name}</h2><p className="muted break">{item.url}{item.group?' · '+item.group:''}</p>
          {!item.searchable&&<p className="muted">支持目录链接和正文解析</p>}
          {item.adapted&&<p className="muted">使用纸页适配规则</p>}
          {item.scripted&&!item.warning&&<p className="muted">包含 JavaScript 规则</p>}
          {item.warning&&<p className="source-warning">{item.warning}</p>}
          {item.unusableReason&&!item.warning&&<p className="source-warning">{item.unusableReason}</p>}
          {item.health&&<p className={item.health.consecutiveFailures>=3?'source-warning':'muted'}>搜索成功 {item.health.successes} / {item.health.attempts} · 平均 {(item.health.averageMs/1000).toFixed(1)} 秒{item.health.consecutiveFailures?' · 连续失败 '+item.health.consecutiveFailures+' 次':''}{item.health.lastSuccess?' · 最近成功 '+new Date(item.health.lastSuccess).toLocaleString('zh-CN'):''}</p>}
          {item.checked&&<p className="muted">{item.checked.ok?(item.searchable?'搜索、目录、正文已通过':'目录、正文已通过'):'上次测试有失败项'} · {new Date(item.checked.when).toLocaleString('zh-CN')}</p>}
          </div>
        </div>
        <div className="actions">
          <label className="check"><input type="checkbox" aria-label={'启用 '+item.name} checked={item.enabled} disabled={busy||Boolean(item.warning)}
            onChange={event=>void toggle(item,event.target.checked)}/>启用</label>
          <button className="secondary" disabled={busy} aria-label={'测试 '+item.name} onClick={()=>{setTesting(item);setKeyword(item.builtin?'文豪1879':'');setTest(item.checked);setProblem('');}}><FlaskConical size={16}/>测试</button>
          {!item.builtin&&<button className="icon" disabled={busy} aria-label={'编辑 '+item.name} onClick={()=>void edit(item)}><Pencil size={17}/></button>}
          <button className="icon" disabled={busy} aria-label={'导出 '+item.name} onClick={()=>void saveFile(item.id)}><Download size={17}/></button>
          <button className="icon source-delete" disabled={busy} aria-label={'删除 '+item.name} title="删除书源" onClick={()=>{setProblem('');setDeleting([item]);}}><Trash2 size={17}/></button>
        </div>
      </article>)}
    </div>
    {pages>1&&<div className="source-search-meta"><p>共 {list.length} 个书源</p><div className="actions">
      <button className="secondary" disabled={current<=1} onClick={()=>setPage(current-1)}>上一页</button>
      <span>第 {current} / {pages} 页</span>
      <button className="secondary" disabled={current>=pages} onClick={()=>setPage(current+1)}>下一页</button>
    </div></div>}
    {!!deleting.length&&<Dialog title="删除书源" close={()=>{if(!busy)setDeleting([]);}}>
      <p>{deleting.length===1?'删除「'+deleting[0].name+'」？':'删除选中的 '+deleting.length+' 个书源？'}</p>
      <p className="muted">已缓存章节仍可读。依赖这些书源的图书可能无法更新目录或下载新章节。</p>
      {problem&&<p className="error" role="alert">{problem}</p>}
      <div className="dialog-actions"><button className="secondary" disabled={busy} onClick={()=>setDeleting([])}>取消</button>
        <button className="danger" disabled={busy} onClick={()=>void removeSelected()}>确认删除</button></div>
    </Dialog>}
    {linkDialog&&<Dialog title="链接导入书源" close={()=>{if(!busy)setLinkDialog(false);}}>
      <form className="stack" onSubmit={event=>{event.preventDefault();void importLink();}}>
        <label className="stack">书源链接<input value={link} required autoFocus spellCheck={false} placeholder="JSON 直链或「阅读」一键导入链接" onChange={event=>setLink(event.target.value)}/></label>
        <label className="stack">只导入匹配的书源（选填）<input type="search" value={linkFilter} placeholder="按名称、网址或分组筛选" onChange={event=>setLinkFilter(event.target.value)}/></label>
        <p className="muted">匹配超过 50 条时，新导入的书源默认停用，可按需开启。链接导入会跳过已有同网址的书源。</p>
        {problem&&<p className="error" role="alert">{problem}</p>}
        <div className="dialog-actions"><button className="primary" disabled={busy||!link.trim()}>{busy?'正在下载书源…':'导入链接'}</button></div>
      </form>
    </Dialog>}
    {editor&&<Dialog title={editor.title} close={()=>{if(!busy)setEditor(null);}}>
      <label className="stack">书源 JSON<textarea className="source-json" rows={14} spellCheck={false} value={text} onChange={event=>setText(event.target.value)}/></label>
      {problem&&<p className="error" role="alert">{problem}</p>}
      {imported&&<div className="source-import-status"><p>{importLabel(imported)}</p><ul>{imported.errors.map(err=><li key={err}>{err}</li>)}</ul></div>}
      <div className="dialog-actions"><button className="primary" disabled={busy||!text.trim()} onClick={()=>void save()}>保存书源</button></div>
    </Dialog>}
    {testing&&<Dialog title={'测试 '+testing.name} close={()=>{if(!busy)setTesting(null);}}>
      <form className="stack" onSubmit={event=>{event.preventDefault();void runTest();}}>
        {testing.searchable?<label className="stack">测试书名或作者<input type="search" value={keyword} onChange={event=>setKeyword(event.target.value)}/></label>:
          <p className="muted">使用生成书源时的作品链接，测试目录和首章正文。</p>}
        <div className="dialog-actions"><button className="primary" disabled={busy||(testing.searchable&&!keyword.trim())}>{busy?'正在测试…':'开始测试'}</button></div>
      </form>
      {problem&&<p className="error" role="alert">{problem}</p>}
      {test&&<div className="source-test-status" role="status"><h3>{test.ok?'完整测试通过':test.inconclusive?'未命中测试词，请换词重测':'测试未通过'}</h3>
        {test.title&&<p>{test.title}</p>}<ol>{test.stages.map(item=><li key={item.stage}>{item.stage} · {item.ok?'通过':'失败'} · {item.detail}</li>)}</ol>
        {test.ok&&!testing.enabled&&<button className="secondary" type="button" disabled={busy} onClick={()=>void toggle(testing,true)}>启用此书源</button>}
      </div>}
    </Dialog>}
  </section>;
}

import {useEffect,useState} from 'react';
import {Download, FileJson, FlaskConical, Pencil, Plus, Upload} from 'lucide-react';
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
    +(report.limited?' '+report.limited+' 个需要当前版本尚未支持的规则。':'');
}

export function SourceManager({report}:{report:(text:string)=>void}) {
  const [sources,setSources]=useState<SourceItem[]>([]);
  const [query,setQuery]=useState('');
  const [busy,setBusy]=useState(false);
  const [problem,setProblem]=useState('');
  const [editor,setEditor]=useState<{id:string|null;title:string}|null>(null);
  const [text,setText]=useState('');
  const [imported,setImported]=useState<SourceImport|null>(null);
  const [testing,setTesting]=useState<SourceItem|null>(null);
  const [keyword,setKeyword]=useState('');
  const [test,setTest]=useState<SourceTest|null>(null);
  const reload=()=>api.sources().then(setSources).catch(error=>setProblem(errorText(error)));
  useEffect(()=>{void reload();},[]);

  function accept(data:SourceImport) {
    setSources(data.items);setImported(data);
    if(!data.errors.length)setEditor(null);
  }
  async function importFile() {
    setBusy(true);setProblem('');setImported(null);
    try {const result=await api.importSources();if(result)accept(result);}
    catch(error){setProblem(errorText(error));}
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
    try {setSources(await api.sourceEnabled(item.id,enabled));}
    catch(error){setProblem(errorText(error));}
    finally {setBusy(false);}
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
  return <section className="content sources-page">
    <div className="page-heading"><h1>书源管理</h1><p>启用的书源会加入在线搜索。支持常见「阅读 3.0」JSON 规则。</p></div>
    <div className="section-head"><div className="actions">
      <button className="primary" disabled={busy} onClick={()=>add(false)}><Plus size={16}/>添加书源</button>
      <button className="secondary" disabled={busy} onClick={()=>void importFile()}><Upload size={16}/>导入 JSON</button>
      <button className="secondary" disabled={busy} onClick={()=>add(true)}><FileJson size={16}/>粘贴 JSON</button>
      <button className="secondary" disabled={busy||!sources.length} onClick={()=>void saveFile()}><Download size={16}/>导出全部</button>
    </div><input aria-label="筛选书源" type="search" placeholder="名称、分组或地址" value={query} onChange={event=>setQuery(event.target.value)}/></div>
    {problem&&!editor&&!testing&&<p className="error" role="alert">{problem}</p>}
    {imported&&!editor&&<div className="source-import-status" role="status"><p>{importLabel(imported)}</p>
      {!!imported.errors.length&&<ul>{imported.errors.map(err=><li key={err}>{err}</li>)}</ul>}</div>}
    {!list.length&&<Empty title="没有匹配的书源" description="换个关键词，或选择添加书源。"/>}
    <div className="source-list">
      {list.map(item=><article className="source-row" key={item.id}>
        <div><h2>{item.name}</h2><p className="muted break">{item.url}{item.group?' · '+item.group:''}</p>
          {item.warning&&<p className="source-warning">{item.warning}</p>}
          {item.checked&&<p className="muted">{item.checked.ok?'搜索、目录、正文已通过':'上次测试有失败项'} · {new Date(item.checked.when).toLocaleString('zh-CN')}</p>}
        </div>
        <div className="actions">
          <label className="check"><input type="checkbox" aria-label={'启用 '+item.name} checked={item.enabled} disabled={busy||Boolean(item.warning)}
            onChange={event=>void toggle(item,event.target.checked)}/>启用</label>
          <button className="secondary" disabled={busy} aria-label={'测试 '+item.name} onClick={()=>{setTesting(item);setKeyword(item.builtin?'文豪1879':'');setTest(item.checked);setProblem('');}}><FlaskConical size={16}/>测试</button>
          {!item.builtin&&<button className="icon" disabled={busy} aria-label={'编辑 '+item.name} onClick={()=>void edit(item)}><Pencil size={17}/></button>}
          <button className="icon" disabled={busy} aria-label={'导出 '+item.name} onClick={()=>void saveFile(item.id)}><Download size={17}/></button>
        </div>
      </article>)}
    </div>
    {editor&&<Dialog title={editor.title} close={()=>{if(!busy)setEditor(null);}}>
      <label className="stack">书源 JSON<textarea className="source-json" rows={14} spellCheck={false} value={text} onChange={event=>setText(event.target.value)}/></label>
      {problem&&<p className="error" role="alert">{problem}</p>}
      {imported&&<div className="source-import-status"><p>{importLabel(imported)}</p><ul>{imported.errors.map(err=><li key={err}>{err}</li>)}</ul></div>}
      <div className="dialog-actions"><button className="primary" disabled={busy||!text.trim()} onClick={()=>void save()}>保存书源</button></div>
    </Dialog>}
    {testing&&<Dialog title={'测试 '+testing.name} close={()=>{if(!busy)setTesting(null);}}>
      <form className="stack" onSubmit={event=>{event.preventDefault();void runTest();}}>
        <label className="stack">测试书名或作者<input type="search" value={keyword} onChange={event=>setKeyword(event.target.value)}/></label>
        <div className="dialog-actions"><button className="primary" disabled={busy||!keyword.trim()}>{busy?'正在测试…':'开始测试'}</button></div>
      </form>
      {problem&&<p className="error" role="alert">{problem}</p>}
      {test&&<div className="source-test-status" role="status"><h3>{test.ok?'完整测试通过':'测试未通过'}</h3>
        {test.title&&<p>{test.title}</p>}<ol>{test.stages.map(item=><li key={item.stage}>{item.stage} · {item.ok?'通过':'失败'} · {item.detail}</li>)}</ol></div>}
    </Dialog>}
  </section>;
}

import {useState} from 'react';
import {List, Pencil, Plus, Trash2} from 'lucide-react';
import {Dialog} from './components';
import {api,errorText,type Collection} from './types';

export function CollectionManager({items,changed,close}:{items:Collection[];changed:(items:Collection[])=>void;close:()=>void}) {
  const [editing,setEditing]=useState<string|null>(null);
  const [deleting,setDeleting]=useState<Collection|null>(null);
  const [name,setName]=useState('');
  const [busy,setBusy]=useState(false);
  const [problem,setProblem]=useState('');
  const reset=()=>{setEditing(null);setDeleting(null);setName('');setProblem('');};
  const handle=async(operation:()=>Promise<Collection[]>)=>{
    setBusy(true);setProblem('');
    try {changed(await operation());reset();}
    catch(error){setProblem(errorText(error));}
    finally {setBusy(false);}
  };
  return <Dialog title="管理书单" close={close}>
    <ul className="collection-list">
      {items.map(item=><li key={item.id}><List size={17}/><span><b>{item.name}</b><small>{item.bookIds.length} 本</small></span>
        <button className="icon" aria-label={'重命名 '+item.name} disabled={busy}
          onClick={()=>{reset();setEditing(item.id);setName(item.name);}}><Pencil size={16}/></button>
        <button className="icon" aria-label={'删除 '+item.name} disabled={busy}
          onClick={()=>{reset();setDeleting(item);}}><Trash2 size={16}/></button></li>)}
    </ul>
    {!items.length&&<p className="muted">创建一个书单，就可以把同主题的书放在一起。</p>}
    {deleting?<div className="collection-confirm">
      <p>删除「{deleting.name}」书单？里面的图书仍保存在书架。</p>
      <div className="dialog-actions"><button className="secondary" onClick={reset} disabled={busy}>取消</button>
        <button className="danger" onClick={()=>void handle(()=>api.deleteCollection(deleting.id))} disabled={busy}>删除书单</button></div>
    </div>:<form className="stack" onSubmit={event=>{event.preventDefault();void handle(()=>api.saveCollection(editing,name));}}>
      <label className="stack">书单名称<input value={name} onChange={event=>setName(event.target.value)} maxLength={40}/></label>
      <div className="dialog-actions">{editing&&<button className="secondary" type="button" onClick={reset}>取消</button>}
        <button className="primary" disabled={busy||!name.trim()}>{editing?'保存名称':<><Plus size={16}/>新建书单</>}</button></div>
    </form>}
    {problem&&<p className="error" role="alert">{problem}</p>}
  </Dialog>;
}

export function BookCollections({book,items,changed,close}:{book:string;items:Collection[];changed:(items:Collection[])=>void;close:()=>void}) {
  const [ids,setIds]=useState(()=>new Set(items.filter(item=>item.bookIds.includes(book)).map(item=>item.id)));
  const [busy,setBusy]=useState(false);
  const [problem,setProblem]=useState('');
  async function save() {
    setBusy(true);setProblem('');
    try {changed(await api.setBookCollections(book,[...ids]));close();}
    catch(error){setProblem(errorText(error));setBusy(false);}
  }
  return <Dialog title="加入书单" close={close}>
    {items.length?<div className="collection-choices">{items.map(item=><label className="check" key={item.id}>
      <input type="checkbox" checked={ids.has(item.id)} onChange={event=>{
        const next=new Set(ids);
        if(event.target.checked)next.add(item.id);else next.delete(item.id);
        setIds(next);
      }}/><span>{item.name}</span><small>{item.bookIds.length} 本</small>
    </label>)}</div>:<p className="muted">可以在「我的书架 → 管理书单」创建书单。</p>}
    {problem&&<p className="error" role="alert">{problem}</p>}
    <div className="dialog-actions"><button className="secondary" onClick={close}>取消</button>
      <button className="primary" disabled={busy||!items.length} onClick={()=>void save()}>保存书单归属</button></div>
  </Dialog>;
}

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { BookOpen, X } from 'lucide-react';
import { api, sourceLabel, type Book, type Style, type TocOrder } from './types';

const coverStyles = ['river','slate','fern','umber','plum'];
const themes = [
  ['paper','暖纸'], ['white','白底'], ['green','浅绿'], ['night','深色']
] as const;

export function Cover({book, large = false}: {book: Book; large?: boolean}) {
  const [image,setImage]=useState<{id:string;src:string}>();
  useEffect(()=>{
    if(!book.has_cover)return;
    let active=true;
    void api.bookCover(book.id).then(src=>{if(active)setImage({id:book.id,src});}).catch(()=>{});
    return()=>{active=false;};
  },[book.id,book.has_cover,book.updated]);
  const src=book.has_cover&&image?.id===book.id?image.src:'';
  const index = Array.from(book.title).reduce((sum, letter) => sum + (letter.codePointAt(0) ?? 0),0);
  const palette = book.source === 'sample' ? 'river' : coverStyles[index % coverStyles.length];
  return <div className={'cover cover-' + palette + (large ? ' cover-large' : '')} aria-hidden="true">
    <div className="cover-orbit" /><span className="cover-name">{book.title}</span>
    <small>{book.author || sourceLabel[book.source]}</small>
    {src&&<img className="cover-image" src={src} alt="" decoding="async" onError={()=>setImage(undefined)}/>}
  </div>;
}

export function TocOrderSelect({value,change}: {value:TocOrder;change:(value:TocOrder)=>void}) {
  return <select aria-label="目录顺序" value={value} onChange={event=>change(event.target.value as TocOrder)}>
    <option value="asc">正序（最早在前）</option>
    <option value="desc">倒序（最新在前）</option>
  </select>;
}

export function Empty({title, description, action}: {title:string;description:string;action?:ReactNode}) {
  return <div className="empty"><BookOpen size={27}/><h3>{title}</h3><p>{description}</p>{action}</div>;
}

export function Dialog({title, close, children}: {title:string;close:()=>void;children:ReactNode}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current;
    el?.showModal();
    return () => el?.close();
  },[]);
  return <dialog ref={dialog} aria-label={title} onCancel={event => {event.preventDefault();close();}} className="modal">
    <header><h2>{title}</h2><button className="icon" type="button" onClick={close} aria-label="关闭"><X size={21}/></button></header>
    <div className="modal-body">{children}</div>
  </dialog>;
}

type RangeField = { key: 'size'|'line'|'gap'|'width'|'scrollSpeed'; label:string; min:number; max:number; step:number; suffix:string };
const fields: RangeField[] = [
  {key:'size',label:'字号',min:14,max:36,step:1,suffix:' px'},
  {key:'line',label:'行距',min:1.3,max:2.7,step:0.05,suffix:' 倍'},
  {key:'gap',label:'段距',min:0,max:2,step:0.05,suffix:' em'},
  {key:'width',label:'正文宽度',min:420,max:1100,step:20,suffix:' px'},
  {key:'scrollSpeed',label:'自动滚动速度',min:12,max:120,step:1,suffix:' px/s'}
];
export function StyleControls({value, change, reset}: {value:Style;change:(style:Style)=>void;reset:()=>void}) {
  return <div className="style-controls">
    <div className="field-group"><span className="field-title">阅读背景</span><div className="swatches">
      {themes.map(([theme,label])=><button key={theme} type="button" className={'swatch swatch-'+theme} aria-pressed={value.theme===theme} onClick={()=>change({...value,theme})}>{label}</button>)}
    </div></div>
    <label className="field-group">字体<select value={value.font} onChange={event=>change({...value,font:event.target.value as Style['font']})}>
      <option value="song">宋体</option><option value="hei">黑体</option><option value="kai">楷体</option><option value="system">系统字体</option>
    </select></label>
    {fields.map(({key,label,min,max,step,suffix})=><label className="field-group" key={key}>
      <span className="field-value">{label}<output>{value[key]}{suffix}</output></span>
      <input type="range" aria-label={label} min={min} max={max} step={step} value={value[key]} onChange={event=>change({...value,[key]:Number(event.target.value)})}/>
    </label>)}
    <label className="check"><input type="checkbox" checked={value.indent} onChange={event=>change({...value,indent:event.target.checked})}/>首行缩进</label>
    <label className="field-group">文字显示<select value={value.script} onChange={event=>change({...value,script:event.target.value as Style['script']})}>
      <option value="original">保留原文</option><option value="simplified">简体中文</option><option value="traditional">繁體中文</option>
    </select></label>
    <label className="field-group">阅读模式<select value={value.mode} onChange={event=>change({...value,mode:event.target.value as Style['mode']})}>
      <option value="scroll">连续滚动</option><option value="page">逐屏翻页</option>
    </select></label>
    <button className="secondary" type="button" onClick={reset}>恢复默认样式</button>
  </div>;
}

export function formatSize(bytes: number) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
}

export function formatDate(stamp: number) {
  return new Intl.DateTimeFormat('zh-CN',{month:'numeric',day:'numeric'}).format(stamp);
}

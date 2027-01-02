import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { BookOpen, X } from 'lucide-react';
import { displayChinese } from '../shared/chinese.mjs';
import { api, sourceLabel, type Book, type Font, type Style, type TocOrder } from './types';

const coverStyles = ['river','slate','fern','umber','plum'];
const themes = [
  ['paper','暖纸'], ['white','白底'], ['green','浅绿'], ['night','深色']
] as const;

const previewFontFamilies: Record<Exclude<Font, 'custom'>, string> = {
  song: '"Noto Serif CJK SC","Source Han Serif SC","Songti SC","STSong","SimSun",Georgia,serif',
  hei: '"Microsoft YaHei","微软雅黑","Noto Sans CJK SC",sans-serif',
  kai: '"LXGW WenKai","Kaiti SC","STKaiti","KaiTi",serif',
  system: 'system-ui,"Microsoft YaHei",sans-serif'
};

type StylePreset = {
  id: string;
  name: string;
  hint: string;
  patch: Partial<Style>;
};

const stylePresets: StylePreset[] = [
  {
    id: 'classic',
    name: '经典纸书',
    hint: '暖纸 · 宋体 · 20px',
    patch: { theme: 'paper', font: 'song', size: 20, line: 1.9, gap: 0.85, indent: true, width: 720, titleSize: 32, titleTop: 48, titleAlign: 'left', letterSpacing: 0.4 }
  },
  {
    id: 'lightnovel',
    name: '轻小说轻快',
    hint: '纸白 · 楷体 · 19px',
    patch: { theme: 'white', font: 'kai', size: 19, line: 1.8, gap: 0.7, indent: true, width: 680, titleSize: 28, titleTop: 36, titleAlign: 'center', letterSpacing: 0.2 }
  },
  {
    id: 'nightcare',
    name: '护眼夜读',
    hint: '深炭 · 黑体 · 21px',
    patch: { theme: 'night', font: 'hei', size: 21, line: 1.95, gap: 0.9, indent: true, width: 740, titleSize: 30, titleTop: 44, titleAlign: 'left', letterSpacing: 0.4 }
  }
];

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
  return <div className={'cover cover-' + palette + (large ? ' cover-large' : '') + (src ? ' has-cover-image' : '')} aria-hidden="true">
    <span className="cover-name">{book.title}</span>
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

type RangeField = { key: 'size'|'line'|'gap'|'width'|'scrollSpeed'|'titleSize'|'titleTop'|'topSize'|'letterSpacing'|'backgroundOpacity'; label:string; min:number; max:number; step:number; suffix:string };
const layoutFields: RangeField[] = [
  {key:'size',label:'字号',min:14,max:36,step:1,suffix:' px'},
  {key:'line',label:'行距',min:1.3,max:2.7,step:0.05,suffix:' 倍'},
  {key:'gap',label:'段距',min:0,max:2,step:0.05,suffix:' em'},
  {key:'width',label:'正文宽度',min:420,max:1100,step:20,suffix:' px'},
  {key:'letterSpacing',label:'正文字间距',min:0,max:5,step:0.2,suffix:' px'},
  {key:'titleSize',label:'章节标题字号',min:18,max:64,step:1,suffix:' px'},
  {key:'titleTop',label:'章节标题距顶部',min:0,max:160,step:4,suffix:' px'},
  {key:'topSize',label:'顶栏章节字号',min:12,max:28,step:1,suffix:' px'}
];
const scrollSpeedField: RangeField = {key:'scrollSpeed',label:'自动滚动速度',min:12,max:120,step:1,suffix:' px/s'};

export function StyleLivePreview({value}: {value: Style}) {
  const [customFont, setCustomFont] = useState<{data: string; family: string}>();
  useEffect(() => {
    if (value.font !== 'custom' || !value.fontData) return;
    let alive = true;
    const family = 'preview-font-' + Math.random().toString(36).slice(2, 8);
    const face = new FontFace(family, `url("${value.fontData}")`);
    void face.load().then(loaded => {
      if (!alive) return;
      document.fonts.add(loaded);
      setCustomFont({data: value.fontData, family});
    }).catch(() => {});
    return () => { alive = false; };
  }, [value.font, value.fontData]);

  const previewFont = value.font === 'custom'
    ? (customFont?.data === value.fontData ? `"${customFont.family}",${previewFontFamilies.song}` : previewFontFamilies.song)
    : previewFontFamilies[value.font];

  const themeClass = 'theme-' + value.theme + (value.theme === 'custom' && value.backgroundTone === 'dark' ? ' theme-custom-dark' : '');
  const css = {
    '--reading-font': previewFont,
    '--reading-size': Math.min(26, value.size) + 'px',
    '--reading-line': value.line,
    '--reading-gap': value.gap + 'em',
    '--reading-indent': value.indent ? '2em' : '0',
    '--reading-letter-spacing': value.letterSpacing + 'px',
    '--chapter-title-size': Math.min(28, Math.max(16, Math.round(value.titleSize * 0.72))) + 'px',
    '--chapter-title-align': value.titleAlign,
    '--reading-background': value.theme === 'custom' && value.backgroundImage ? `url("${value.backgroundImage}")` : 'none',
    '--background-size': value.backgroundFit === 'tile' ? 'auto' : value.backgroundFit,
    '--background-repeat': value.backgroundFit === 'tile' ? 'repeat' : 'no-repeat',
    '--background-mask': (value.backgroundTone === 'dark' ? 'rgba(24,29,39,' : 'rgba(242,234,215,') + value.backgroundOpacity + ')'
  } as CSSProperties;

  return <div className={'style-live-preview ' + themeClass} style={css} aria-label="实时排版预览">
    <span className="style-live-badge">实时预览</span>
    <div className="style-live-page">
      <h3>{displayChinese('第七章 雨落长街', value.script)}</h3>
      <p>{displayChinese('雨丝斜斜掠过青石檐角，书肆木门半掩，柜台上的暖灯把纸页边缘照出一层温柔的琥珀色。', value.script)}</p>
      <p>{displayChinese('他翻开夹着干枯银杏叶的那一页，墨迹与字距都恰好安稳，适合在静夜里慢慢读完这一章。', value.script)}</p>
    </div>
  </div>;
}

export function StyleControls({value, change, reset}: {value:Style;change:(style:Style)=>void;reset:()=>void}) {
  const picker=useRef<HTMLInputElement>(null);
  const fontPicker=useRef<HTMLInputElement>(null);
  const fontUpload=useRef(0);
  const [fontLoading,setFontLoading]=useState(false);
  const [fontProblem,setFontProblem]=useState('');
  const current=useRef(value);
  current.current=value;
  const upload=useRef(0);
  const [loading,setLoading]=useState(false);
  const [problem,setProblem]=useState('');
  useEffect(()=>()=>{++upload.current;++fontUpload.current;},[]);
  async function font(file?:File) {
    if(!file)return;
    const ticket=++fontUpload.current;
    setFontProblem('');
    if(!/\.(?:ttf|otf|woff2?)$/iu.test(file.name)||file.size>20*1024*1024) {
      setFontProblem('请选择 20 MB 以内的 TTF、OTF、WOFF 或 WOFF2 字体。');return;
    }
    setFontLoading(true);
    try {
      const face=new FontFace('upload-check',await file.arrayBuffer());
      await face.load();
      const data=await new Promise<string>((resolve,reject)=>{
        const reader=new FileReader();
        reader.onload=()=>resolve(String(reader.result).split(',')[1]);
        reader.onerror=()=>reject(new Error('读取失败'));
        reader.readAsDataURL(file);
      });
      const extension=file.name.split('.').pop()!.toLowerCase();
      if(ticket===fontUpload.current)change({...current.current,font:'custom',fontData:'data:font/'+extension+';base64,'+data,fontName:file.name});
    } catch {if(ticket===fontUpload.current)setFontProblem('无法加载这份字体，请换一个字体文件。');}
    finally {if(ticket===fontUpload.current)setFontLoading(false);}
  }
  async function background(file?:File) {
    if(!file)return;
    const ticket=++upload.current;
    setProblem('');
    if(!['image/png','image/jpeg','image/webp','image/gif'].includes(file.type)) {setProblem('请选择 PNG、JPG、WebP 或 GIF 图片。');return;}
    if(file.size>5*1024*1024) {setProblem('背景图片不能超过 5 MB。');return;}
    setLoading(true);
    try {
      const src=await new Promise<string>((resolve,reject)=>{
        const reader=new FileReader();
        reader.onload=()=>resolve(String(reader.result));
        reader.onerror=()=>reject(new Error('图片读取失败，请重新选择。'));
        reader.readAsDataURL(file);
      });
      const image=new Image();
      image.src=src;
      await image.decode();
      if(ticket===upload.current)change({...current.current,theme:'custom',backgroundImage:src});
    } catch {if(ticket===upload.current)setProblem('无法读取这张图片，请选择有效的图片文件。');}
    finally {if(ticket===upload.current)setLoading(false);}
  }

  const renderRange = ({key,label,min,max,step,suffix}: RangeField) => (
    <label className="field-group" key={key}>
      <span className="field-value">{label}<output>{value[key]}{suffix}</output></span>
      <input type="range" aria-label={label} min={min} max={max} step={step} value={value[key]} onChange={event=>change({...value,[key]:Number(event.target.value)})}/>
    </label>
  );

  return <div className="style-controls">
    <div className="style-presets" role="group" aria-label="一键排版预设">
      {stylePresets.map(preset => {
        const active = value.theme === preset.patch.theme && value.font === preset.patch.font && value.size === preset.patch.size && Math.abs(value.line - (preset.patch.line ?? 0)) < 0.01;
        return <button key={preset.id} type="button" className={'style-preset-btn' + (active ? ' active' : '')}
          aria-pressed={active} onClick={() => change({...value, ...preset.patch})}>
          <strong>{preset.name}</strong>
          <small>{preset.hint}</small>
        </button>;
      })}
    </div>

    <section className="style-section" aria-label="主题与字体">
      <h3 className="style-section-title">主题与字体</h3>
      <div className="field-group"><span className="field-title">阅读背景</span><div className="swatches">
        {themes.map(([theme,label])=><button key={theme} type="button" className={'swatch swatch-'+theme} aria-pressed={value.theme===theme} onClick={()=>change({...value,theme})}>{label}</button>)}
        <button type="button" className="swatch swatch-custom" aria-pressed={value.theme==='custom'} onClick={()=>value.backgroundImage?change({...value,theme:'custom'}):picker.current?.click()}>自定义</button>
      </div>
        <input ref={picker} type="file" hidden aria-label="背景图片文件" accept="image/png,image/jpeg,image/webp,image/gif" onChange={event=>{void background(event.target.files?.[0]);event.target.value='';}}/>
        <div className="background-actions">
          <button type="button" className="secondary" disabled={loading} onClick={()=>picker.current?.click()}>{loading?'正在读取…':value.backgroundImage?'更换图片':'上传图片'}</button>
          {value.backgroundImage&&<button type="button" className="plain" onClick={()=>change({...value,backgroundImage:'',theme:value.theme==='custom'?'paper':value.theme})}>移除图片</button>}
        </div>
        {value.backgroundImage&&<img className="background-preview" src={value.backgroundImage} alt="自定义阅读背景预览"/>}
        {value.backgroundImage&&<>
          <label className="field-group">背景图片显示<select value={value.backgroundFit} onChange={event=>change({...value,backgroundFit:event.target.value as Style['backgroundFit']})}>
            <option value="cover">铺满裁切</option><option value="contain">完整显示</option><option value="tile">平铺</option>
          </select></label>
          <label className="field-group">背景文字色调<select aria-label="背景文字色调" value={value.backgroundTone} onChange={event=>change({...value,backgroundTone:event.target.value as Style['backgroundTone']})}>
            <option value="light">浅色遮罩（深色文字）</option><option value="dark">深色遮罩（浅色文字）</option>
          </select></label>
          <label className="field-group"><span className="field-value">背景遮罩<output>{Math.round(value.backgroundOpacity*100)}%</output></span>
            <input type="range" aria-label="背景遮罩" min={0} max={1} step={0.05} value={value.backgroundOpacity} onChange={event=>change({...value,backgroundOpacity:Number(event.target.value)})}/>
          </label>
        </>}
        <small className="background-hint">支持 PNG、JPG、WebP、GIF，最大 5 MB。</small>
        {problem&&<small role="alert">{problem}</small>}
      </div>
      <label className="field-group">字体<select value={value.font} onChange={event=>change({...value,font:event.target.value as Style['font']})}>
        <option value="song">宋体</option><option value="hei">黑体</option><option value="kai">楷体</option><option value="system">系统字体</option>
        {value.fontData&&<option value="custom">{value.fontName||'自定义字体'}</option>}
      </select></label>
      <input ref={fontPicker} type="file" hidden aria-label="自定义字体文件" accept=".ttf,.otf,.woff,.woff2" onChange={event=>{void font(event.target.files?.[0]);event.target.value='';}}/>
      <div className="background-actions">
        <button type="button" className="secondary" disabled={fontLoading} onClick={()=>fontPicker.current?.click()}>{fontLoading?'正在加载字体…':'上传字体'}</button>
        {value.fontData&&<button type="button" className="plain" onClick={()=>{++fontUpload.current;setFontLoading(false);change({...value,font:'song',fontData:'',fontName:''});}}>移除字体</button>}
      </div>
      {fontProblem&&<small role="alert">{fontProblem}</small>}
    </section>

    <section className="style-section" aria-label="排版布局">
      <h3 className="style-section-title">排版布局</h3>
      <label className="field-group">章节标题对齐<select value={value.titleAlign} onChange={event=>change({...value,titleAlign:event.target.value as Style['titleAlign']})}>
        <option value="left">左对齐</option><option value="center">居中</option><option value="right">右对齐</option>
      </select></label>
      {layoutFields.map(renderRange)}
      <label className="check"><input type="checkbox" checked={value.indent} onChange={event=>change({...value,indent:event.target.checked})}/>首行缩进</label>
      <label className="check"><input type="checkbox" checked={value.metadataVisible} onChange={event=>change({...value,metadataVisible:event.target.checked})}/>显示章节信息</label>
    </section>

    <section className="style-section" aria-label="翻页与净化">
      <h3 className="style-section-title">翻页与净化</h3>
      <label className="field-group">文字显示<select value={value.script} onChange={event=>change({...value,script:event.target.value as Style['script']})}>
        <option value="original">保留原文</option><option value="simplified">简体中文</option><option value="traditional">繁體中文</option>
      </select></label>
      <label className="field-group">阅读模式<select value={value.mode} onChange={event=>change({...value,mode:event.target.value as Style['mode']})}>
        <option value="scroll">连续滚动</option><option value="page">逐屏翻页</option>
      </select></label>
      {renderRange(scrollSpeedField)}
      <label className="check"><input type="checkbox" checked={value.autoScrollNextChapter} onChange={event=>change({...value,autoScrollNextChapter:event.target.checked})}/>自动滚动到章末自动下一章</label>
      <label className="field-group">章节预加载<select value={value.preloadCount} onChange={event=>change({...value,preloadCount:Number(event.target.value)})}>
        <option value={0}>关闭</option><option value={1}>后续 1 章</option><option value={2}>后续 2 章</option><option value={3}>后续 3 章</option>
      </select><small className="background-hint">仅网络小说生效，正在下载的章节会继续完成。</small></label>
      <details className="style-fold">
        <summary>正文净化替换规则</summary>
        <label className="field-group">
          <textarea rows={3} aria-label="正文净化替换规则" placeholder={'每行一条：原词=替换词（留空即删除）\n例如：请记住本站域名='}
            value={value.cleanupRules} onChange={event=>change({...value,cleanupRules:event.target.value})}/>
          <small className="background-hint">仅影响显示与朗读，不改动书库原文，可随时清除。</small>
        </label>
      </details>
    </section>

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

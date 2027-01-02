import { useEffect, useRef } from 'react';
import { BookOpen, X } from 'lucide-react';

export type ReadingTab = { id: string; title: string };

export function ReadingTabs({ tabs, active, select, close }: {
  tabs: ReadingTab[]; active?: string; select:(id:string)=>void; close:(id:string)=>void;
}) {
  const selected = useRef<HTMLButtonElement>(null);
  useEffect(()=>{selected.current?.scrollIntoView({block:'nearest',inline:'nearest'});},[active,tabs.length]);
  if (!tabs.length || (active && tabs.length <= 1)) return null;
  return <nav className="reading-tabs" aria-label="已打开的图书">
    {tabs.map(tab=><div className={'reading-tab'+(tab.id===active?' active':'')} key={tab.id}>
      <button ref={tab.id===active?selected:undefined} type="button" title={tab.title}
        aria-label={'切换到 '+tab.title} aria-current={tab.id===active?'page':undefined} onClick={()=>select(tab.id)}>
        <BookOpen size={14}/><span>{tab.title}</span>
      </button>
      <button type="button" className="close-tab" title="关闭标签" aria-label={'关闭 '+tab.title+' 标签'} onClick={()=>close(tab.id)}><X size={14}/></button>
    </div>)}
  </nav>;
}

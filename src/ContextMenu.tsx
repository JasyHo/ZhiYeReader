import {useEffect,useLayoutEffect,useRef,useState} from 'react';
export type MenuAction={label:string;disabled?:boolean;run:()=>void};
export function ContextMenu({x,y,actions,close}:{x:number;y:number;actions:MenuAction[];close:()=>void}) {
  const menu=useRef<HTMLDivElement>(null);
  const [point,setPoint]=useState({x,y});
  useLayoutEffect(()=>{
    const bounds=menu.current?.getBoundingClientRect();
    if(bounds)setPoint({x:Math.max(8,Math.min(x,innerWidth-bounds.width-8)),y:Math.max(8,Math.min(y,innerHeight-bounds.height-8))});
    menu.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({preventScroll:true});
  },[x,y]);
  useEffect(()=>{
    const outside=(event:PointerEvent)=>{if(!menu.current?.contains(event.target as Node))close();};
    window.addEventListener('pointerdown',outside);return()=>window.removeEventListener('pointerdown',outside);
  },[close]);
  return <div ref={menu} role="menu" aria-label="阅读操作" className="reader-context-menu" style={{left:point.x,top:point.y}}
    onContextMenu={event=>event.preventDefault()} onKeyDown={event=>{
      if(event.key==='Escape'){event.preventDefault();event.stopPropagation();close();return;}
      if(event.key==='ArrowDown'||event.key==='ArrowUp') {
        event.preventDefault();const items=Array.from(menu.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')??[]);
        const index=items.indexOf(document.activeElement as HTMLButtonElement);items[(index+(event.key==='ArrowDown'?1:-1)+items.length)%items.length]?.focus();
      }
    }}>
    {actions.map(action=><button key={action.label} type="button" role="menuitem" disabled={action.disabled} onClick={()=>{close();action.run();}}>{action.label}</button>)}
  </div>;
}

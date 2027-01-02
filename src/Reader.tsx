import { useCallback,useEffect,useLayoutEffect,useMemo,useRef,useState,type CSSProperties,type MouseEvent,type ReactNode,type WheelEvent } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, BookOpen, Bookmark, Check, ChevronLeft, ChevronRight, Circle, CircleCheck, Clock, Copy, Download, Eye, EyeOff, Feather, FileText, Info, List, LocateFixed, Maximize, Moon, Pause, Pencil, Search, Settings2, Sun, Volume2, X } from 'lucide-react';
import { AudiobookBar, MiniAudiobookBar, nextSleepOption, TtsSettingsPanel, type SleepOption } from './AudiobookBar';
import { Dialog, Empty, StyleControls, TocOrderSelect } from './components';
import { ReadingTabs, type ReadingTab } from './ReadingTabs';
import {ContextMenu,type MenuAction} from './ContextMenu';
import { displayChinese,mapOffset } from '../shared/chinese.mjs';
import {findOccurrences} from '../shared/find-text.mjs';
import { applyCleanupRules, cleanTextForSpeech, parseCleanupRules, parsePronunciationRules, splitSpeechChunks } from '../shared/tts-text.mjs';
import { readAnchor, restoreAnchor } from './position';
import { api, defaultStyle, defaultTtsSettings, errorText, type Anchor, type Chapter, type Detail, type Mark, type MarkColor, type MarkKind, type Match, type ReadChapter, type Style, type Theme, type TocOrder, type TtsAudio, type TtsSettings, type TtsVoice } from './types';

export type BackgroundTts = {
  bookId: string;
  bookTitle: string;
  chapterTitle: string;
  paused: boolean;
  loading: boolean;
  note: string;
  togglePause: () => void;
  stop: () => void;
};

type Props = {tocOrder:TocOrder;changeTocOrder:(order:TocOrder)=>void;setUiTheme:(theme:'light'|'dark')=>void;background?:boolean;onTtsStatus?:(status:BackgroundTts|null)=>void;bookId:string; startId?:string; tabs:ReadingTab[]; selectTab:(id:string)=>void; closeTab:(id:string)=>void; exit:()=>void; showDetail:()=>void; report:(message:string)=>void};
const top: Anchor={paragraph:0,offset:0,percent:0};
const tocRowHeight=36;
const tocOverscan=8;
const fontFamilies = {
  song:'"Noto Serif CJK SC","Source Han Serif SC","Songti SC","STSong","SimSun",Georgia,serif',
  hei:'"Microsoft YaHei","微软雅黑","Noto Sans CJK SC",sans-serif',
  kai:'"LXGW WenKai","Kaiti SC","STKaiti","KaiTi",serif',
  system:'system-ui,"Microsoft YaHei",sans-serif'
};
const MARK_COLORS: { id: MarkColor; label: string }[] = [
  { id: 'amber', label: '暖黄' },
  { id: 'mint', label: '青灰' },
  { id: 'rose', label: '豆沙粉' },
  { id: 'underline', label: '细底线' }
];
const SCENE_DIVIDER_RE = /^[\s\-_=*~—…·•★☆◆◇■□●○▲△═─━┄┈┼＋+]+$/u;
function isSceneDivider(line: string): boolean {
  const trimmed = line.trim();
  return trimmed.length >= 2 && SCENE_DIVIDER_RE.test(trimmed);
}
function restoreLastLightTheme(backgroundImage: string): Theme {
  const saved = localStorage.getItem('reader-last-light-theme') as Theme | null;
  const candidate: Theme = saved && ['paper', 'white', 'green', 'custom'].includes(saved) ? saved : 'paper';
  return candidate === 'custom' && !backgroundImage ? 'paper' : candidate;
}

function formatChapterTime(raw: string) {
  if (!raw) return '';
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return raw.replace('T', ' ').replace(/Z$/u, '');
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function Reader({bookId,startId,tabs,selectTab,closeTab,exit,showDetail,report,tocOrder,changeTocOrder,setUiTheme,background=false,onTtsStatus}:Props) {
  const [detail,setDetail]=useState<Detail>();
  const [chapter,setChapter]=useState<ReadChapter>();
  const [active,setActive]=useState('');
  const [style,setStyle]=useState<Style>(defaultStyle);
  const [customFont,setCustomFont]=useState<{data:string;family:string}>();
  const [own,setOwn]=useState(false);
  const [panel,setPanel]=useState<'style'|'toc'|'find'|'marks'|'tts'|null>(null);
  const [query,setQuery]=useState('');
  const [highlightTerm,setHighlightTerm]=useState('');
  const [highlightIndex,setHighlightIndex]=useState(0);
  const findLease=useRef(0);
  const highlightTarget=useRef<{chapterId:string;paragraph:number;offset:number}|null>(null);
  const [tocQuery,setTocQuery]=useState('');
  const [tocWidth,setTocWidth]=useState(()=>{
    const width=Number(localStorage.getItem('reader-toc-width'));
    return Number.isFinite(width)&&width>=240&&width<=520?width:300;
  });
  const tocList=useRef<HTMLDivElement>(null);
  const locatePending=useRef(false);
  const [tocScroll,setTocScroll]=useState(0);
  const [tocHeight,setTocHeight]=useState(450);
  const tocFocus=useRef<number|null>(null);
  const tocDrag=useRef<{x:number;width:number}|null>(null);
  const [matches,setMatches]=useState<Match[]|null>(null);
  const [marks,setMarks]=useState<Mark[]>([]);
  const [markAnchor,setMarkAnchor]=useState<Anchor|null>(null);
  const [note,setNote]=useState('');
  const [markQuote,setMarkQuote]=useState('');
  const [markColor,setMarkColor]=useState<MarkColor>('amber');
  const [markKind,setMarkKind]=useState<MarkKind>('bookmark');
  const [marksFilter,setMarksFilter]=useState<'all'|'highlight'|'bookmark'>('all');
  const [editingMarkId,setEditingMarkId]=useState<string|null>(null);
  const [editingMarkNote,setEditingMarkNote]=useState('');
  const [editingMarkColor,setEditingMarkColor]=useState<MarkColor>('amber');
  const [context,setContext]=useState<{x:number;y:number;paragraph?:number;quote?:string;chapter?:Chapter}|null>(null);
  const [selectionMenu,setSelectionMenu]=useState<{x:number;y:number;paragraph:number;quote:string}|null>(null);
  const [ttsSettings,setTtsSettings]=useState<TtsSettings>(defaultTtsSettings);
  const [ttsVoices,setTtsVoices]=useState<TtsVoice[]>([]);
  const [ttsActive,setTtsActive]=useState(false);
  const [ttsPaused,setTtsPaused]=useState(false);
  const [ttsLoading,setTtsLoading]=useState(false);
  const [ttsParagraph,setTtsParagraph]=useState<number|null>(null);
  const [ttsNote,setTtsNote]=useState('');
  const [sleepOption,setSleepOption]=useState<SleepOption>('off');
  const [sleepEndsAt,setSleepEndsAt]=useState<number|null>(null);
  const [sleepRemaining,setSleepRemaining]=useState(0);
  const ttsActiveRef=useRef(false);
  ttsActiveRef.current=ttsActive;
  const ttsSession=useRef(0);
  const ttsAudio=useRef<HTMLAudioElement|null>(null);
  const ttsAudioUrl=useRef('');
  const ttsTestAudio=useRef<{audio:HTMLAudioElement;url:string}|null>(null);
  const ttsPrefetch=useRef<{key:string;promise:Promise<TtsAudio>}|null>(null);
  const ttsResumeChapter=useRef<string|null>(null);
  const ttsSettingsRef=useRef(ttsSettings);
  ttsSettingsRef.current=ttsSettings;
  const ttsVoicesRef=useRef(ttsVoices);
  ttsVoicesRef.current=ttsVoices;
  const sleepOptionRef=useRef(sleepOption);
  sleepOptionRef.current=sleepOption;
  const detailRef=useRef(detail);
  detailRef.current=detail;
  const chapterRef=useRef(chapter);
  chapterRef.current=chapter;
  const [autoScroll,setAutoScroll]=useState(false);
  const autoScrollResume=useRef<string|null>(null);
  const [immersive,setImmersive]=useState(false);
  const [immersiveTopReveal,setImmersiveTopReveal]=useState(false);
  const [ttsCompact,setTtsCompact]=useState(false);
  const [bottomHint,setBottomHint]=useState(false);
  const bottomWheel=useRef<{count:number;time:number}>({count:0,time:0});
  const bottomHintTimer=useRef<number|undefined>(undefined);
  const [progressMode,setProgressMode]=useState<'chapter'|'book'>('chapter');
  const [scrubChapterIndex,setScrubChapterIndex]=useState<number|null>(null);
  const scrubCancelled=useRef(false);
  const styleRef=useRef(style);
  styleRef.current=style;
  const ownRef=useRef(own);
  ownRef.current=own;
  const findInput=useRef<HTMLInputElement>(null);
  const [problem,setProblem]=useState('');
  const [busy,setBusy]=useState(true);
  const [percent,setPercent]=useState(0);
  const scroller=useRef<HTMLDivElement>(null);
  const lease=useRef(0);
  const nextAnchor=useRef<Anchor|null>(null);
  const stableAnchor=useRef<Anchor>(top);
  const timer=useRef<number|undefined>(undefined);
  const readyRef=useRef(false);
  const closingRef=useRef(false);
  const timeStart=useRef(Date.now());
  const lastChapter=useRef('');
  const [layoutChange,setLayoutChange]=useState(0);
  const rows=detail?.chapters;
  const tocRows=useMemo(()=>{
    if(panel!=='toc'||!rows)return [];
    const filtered=tocQuery?rows.filter(item=>item.title.includes(tocQuery)||displayChinese(item.title,style.script).includes(tocQuery)):[...rows];
    return tocOrder==='desc'?filtered.reverse():filtered;
  },[panel,rows,tocQuery,style.script,tocOrder]);
  const virtualToc=tocRows.length>100;
  const tocStart=virtualToc?Math.max(0,Math.min(tocRows.length-1,Math.floor(tocScroll/tocRowHeight)-tocOverscan)):0;
  const tocEnd=virtualToc?Math.min(tocRows.length,tocStart+Math.ceil(tocHeight/tocRowHeight)+2*tocOverscan+1):tocRows.length;
  const original=chapter?.paragraphs;
  const cleanupRules=useMemo(()=>parseCleanupRules(style.cleanupRules),[style.cleanupRules]);
  const shown=useMemo(()=>original?.map(line=>{
    const converted=displayChinese(line,style.script);
    return cleanupRules.length?applyCleanupRules(converted,cleanupRules):converted;
  }),[original,style.script,cleanupRules]);
  const shownRef=useRef(shown);
  shownRef.current=shown;
  const chapterHighlights=useMemo(()=>{
    if(!chapter?.id||!marks.length)return new Map<number,Mark[]>();
    const map=new Map<number,Mark[]>();
    for(const item of marks) {
      if(item.chapter_id!==chapter.id||item.kind!=='highlight'||!item.quote)continue;
      const list=map.get(item.paragraph)??[];
      list.push(item);
      map.set(item.paragraph,list);
    }
    return map;
  },[chapter?.id,marks]);
  const chapterBookmarks=useMemo(()=>{
    const set=new Set<number>();
    if(!chapter?.id||!marks.length)return set;
    for(const item of marks) {
      if(item.chapter_id===chapter.id&&item.kind==='bookmark')set.add(item.paragraph);
    }
    return set;
  },[chapter?.id,marks]);
  const ttsNeighbors=useMemo(()=>{
    const rules=parsePronunciationRules(ttsSettings.pronunciationRules);
    let prev:number|null=null;
    let next:number|null=null;
    if(ttsParagraph!==null&&shown) {
      for(let i=ttsParagraph-1;i>=0;i--) {
        if(cleanTextForSpeech(shown[i],rules)) {prev=i;break;}
      }
      for(let i=ttsParagraph+1;i<shown.length;i++) {
        if(cleanTextForSpeech(shown[i],rules)) {next=i;break;}
      }
    }
    return {prev,next};
  },[ttsParagraph,shown,ttsSettings.pronunciationRules]);
  const paragraphHits=useMemo(()=>{let id=0;return shown?.map(line=>findOccurrences(line,highlightTerm).map(hit=>({...hit,id:id++})))??[];},[shown,highlightTerm]);
  const occurrences=useMemo(()=>paragraphHits.flatMap((hits,paragraph)=>hits.map(hit=>({...hit,paragraph}))),[paragraphHits]);
  useLayoutEffect(()=>{
    const target=highlightTarget.current;
    if(target&&target.chapterId===chapter?.id) {
      const offset=mapOffset(target.offset,original?.[target.paragraph],shown?.[target.paragraph]);
      const index=occurrences.findIndex(hit=>hit.paragraph===target.paragraph&&hit.start===offset);
      setHighlightIndex(Math.max(0,index));highlightTarget.current=null;
    } else if(highlightIndex>=occurrences.length)setHighlightIndex(0);
  },[chapter?.id,occurrences,highlightIndex,original,shown]);
  const text=useRef<{original?:string[]|null;shown?:string[]}>({});
  useEffect(()=>localStorage.setItem('reader-toc-width',String(tocWidth)),[tocWidth]);
  useLayoutEffect(()=>{
    const list=tocList.current;
    if(!list)return;
    const measure=()=>setTocHeight(list.clientHeight);
    measure();
    const observer=new ResizeObserver(measure);
    observer.observe(list);
    return ()=>observer.disconnect();
  },[panel]);
  useLayoutEffect(()=>{
    if(!tocList.current)return;
    tocList.current.scrollTop=0;
    setTocScroll(0);
    tocFocus.current=null;
  },[panel,tocQuery,tocOrder]);
  useLayoutEffect(()=>{
    if(panel!=='toc'||!locatePending.current||!tocList.current)return;
    const list=tocList.current;
    if(virtualToc) {
      const index=tocRows.findIndex(item=>item.id===active);
      if(index<0)return;
      list.scrollTop=index*tocRowHeight-(list.clientHeight-tocRowHeight)/2;
    } else {
      const selected=list.querySelector<HTMLElement>('[aria-current="true"]');
      if(!selected)return;
      const bounds=selected.getBoundingClientRect();
      list.scrollTop+=bounds.top-list.getBoundingClientRect().top-(list.clientHeight-bounds.height)/2;
    }
    setTocScroll(list.scrollTop);
    locatePending.current=false;
  },[panel,active,tocRows,virtualToc,layoutChange]);
  useLayoutEffect(()=>{
    if(tocFocus.current===null)return;
    const next=tocList.current?.querySelector<HTMLButtonElement>(`[data-toc-index="${tocFocus.current}"]`);
    if(next) {
      next.focus({preventScroll:true});
      tocFocus.current=null;
    }
  });

  const capture=useCallback((container:HTMLElement)=>{
    const anchor=readAnchor(container);
    const {original:raw,shown:view}=text.current;
    return {...anchor,offset:mapOffset(anchor.offset,view?.[anchor.paragraph],raw?.[anchor.paragraph])};
  },[]);
  const applyAnchor=useCallback((container:HTMLElement,anchor:Anchor)=>{
    const {original:raw,shown:view}=text.current;
    restoreAnchor(container,{...anchor,offset:mapOffset(anchor.offset,raw?.[anchor.paragraph],view?.[anchor.paragraph])});
  },[]);

  const saveReadingTime=useCallback(()=>{
    if (!readyRef.current) return;
    const seconds=Math.floor((Date.now()-timeStart.current)/1000);
    timeStart.current=Date.now();
    if (seconds>0 && document.visibilityState==='visible') void api.readTime(bookId,Math.min(seconds,60)).catch(error=>report(errorText(error)));
  },[bookId,report]);

  const persist=useCallback(()=>{
    window.clearTimeout(timer.current);
    if (closingRef.current || !readyRef.current || !lastChapter.current || !scroller.current) return;
    const anchor=capture(scroller.current);
    stableAnchor.current=anchor;
    void api.progress(bookId,lastChapter.current,anchor).catch(error=>report(errorText(error)));
  },[bookId,capture,report]);

  const stopTtsPlayback=useCallback((keepActive=false)=>{
    ++ttsSession.current;
    if(!keepActive)ttsResumeChapter.current=null;
    if(!keepActive||ttsActiveRef.current)window.speechSynthesis?.cancel();
    if(ttsAudio.current) {
      ttsAudio.current.onended=null;
      ttsAudio.current.onerror=null;
      ttsAudio.current.pause();
      ttsAudio.current.src='';
      ttsAudio.current=null;
    }
    if(ttsAudioUrl.current) {
      URL.revokeObjectURL(ttsAudioUrl.current);
      ttsAudioUrl.current='';
    }
    ttsPrefetch.current=null;
    void api.ttsCancel().catch(()=>{});
    setTtsLoading(false);
    if(!keepActive) {
      setTtsActive(false);
      setTtsPaused(false);
      setTtsParagraph(null);
      setTtsNote('');
      setSleepOption('off');
      setSleepEndsAt(null);
      setSleepRemaining(0);
    }
  },[]);

  useEffect(()=>api.onBeforeClose(async()=>{
    closingRef.current=true;
    window.clearTimeout(timer.current);
    setAutoScroll(false);
    stopTtsPlayback(false);
    try {
      if(readyRef.current&&lastChapter.current&&scroller.current) {
        const anchor=nextAnchor.current??capture(scroller.current);
        await api.progress(bookId,lastChapter.current,anchor);
      }
      saveReadingTime();
    } finally {closingRef.current=false;}
  }),[bookId,capture,saveReadingTime,stopTtsPlayback]);

  const open=useCallback(async(id:string,anchor:Anchor=top,options?:{keepTts?:boolean;keepAutoScroll?:boolean})=>{
    persist();
    saveReadingTime();
    stopTtsPlayback(Boolean(options?.keepTts));
    if(!options?.keepAutoScroll)autoScrollResume.current=null;
    setAutoScroll(false);
    setBottomHint(false);
    bottomWheel.current={count:0,time:0};
    readyRef.current=false;
    const ticket=++lease.current;
    setActive(id);setProblem('');setBusy(true);setChapter(undefined);
    try {
      const item=await api.chapter(id,true);
      if (ticket!==lease.current) return;
      nextAnchor.current=anchor;
      lastChapter.current=id;
      setChapter(item);
      setDetail(current=>current?{...current,chapters:current.chapters.map(row=>row.id===id?
        {...row,state:item.state,word_count:item.word_count,updated_at:item.updated_at,error:''}:row)}:current);
      timeStart.current=Date.now();
      setBusy(false);
      if (!item.paragraphs) {
        if(options?.keepTts)stopTtsPlayback(false);
        autoScrollResume.current=null;
        setProblem('本章还没有可阅读的正文。');
      }
    } catch(error) {
      if (ticket===lease.current) {
        if(options?.keepTts)stopTtsPlayback(false);
        autoScrollResume.current=null;
        setProblem(errorText(error));setBusy(false);
      }
    }
  },[persist,saveReadingTime,stopTtsPlayback]);

  const initialStartId=useRef(startId);
  useEffect(()=>{
    let live=true;
    void Promise.all([api.detail(bookId),api.style(bookId),api.ttsSettings(),api.ttsVoices(),api.marks(bookId)]).then(([data,prefs,tts,voices,savedMarks])=>{
      if (!live) return;
      let loadedStyle=prefs.style;
      const uiIntent=localStorage.getItem('ui-theme-intent');
      if(uiIntent) {
        const targetUi=uiIntent==='dark'||uiIntent==='light'?uiIntent:localStorage.getItem('ui-theme');
        if(targetUi==='dark'&&loadedStyle.theme!=='night') {
          localStorage.setItem('reader-last-light-theme',loadedStyle.theme);
          loadedStyle={...loadedStyle,theme:'night'};
          void api.saveStyle(prefs.own?bookId:null,loadedStyle).catch(()=>{});
        } else if(targetUi==='light'&&loadedStyle.theme==='night') {
          loadedStyle={...loadedStyle,theme:restoreLastLightTheme(loadedStyle.backgroundImage)};
          void api.saveStyle(prefs.own?bookId:null,loadedStyle).catch(()=>{});
        }
      }
      setDetail(data);setStyle(loadedStyle);setOwn(prefs.own);
      setTtsSettings(tts);setTtsVoices(voices);setMarks(savedMarks);
      const id=initialStartId.current ?? data.position?.chapter_id ?? data.chapters[0]?.id;
      if (id) void open(id,id===data.position?.chapter_id ? data.position : top);
      else {setBusy(false);setProblem('这本书还没有章节。');}
    }).catch(error=>{if(live){setBusy(false);setProblem(errorText(error));}});
    const time=window.setInterval(saveReadingTime,30000);
    const hidden=()=>{if(document.hidden&&!nextAnchor.current)persist();};
    document.addEventListener('visibilitychange',hidden);
    return ()=>{
      live=false;++lease.current;clearInterval(time);clearTimeout(timer.current);clearTimeout(bottomHintTimer.current);
      document.removeEventListener('visibilitychange',hidden);
      stopTtsPlayback(false);
      if(ttsTestAudio.current) {
        ttsTestAudio.current.audio.pause();
        URL.revokeObjectURL(ttsTestAudio.current.url);
        ttsTestAudio.current=null;
      }
    };
  },[bookId,open,persist,saveReadingTime,stopTtsPlayback]);

  useEffect(()=>{
    if(startId&&lastChapter.current&&startId!==lastChapter.current) {
      void open(startId,top);
    }
  },[startId,open]);

  const webBook=detail?.book.source==='web';
  const readable=Boolean(chapter?.paragraphs);
  useEffect(()=>{
    if(!webBook||!readable||!chapter?.id)return;
    void api.preload(bookId,chapter.id,style.preloadCount).catch(error=>report(errorText(error)));
    return()=>{void api.preload(bookId,chapter.id,0).catch(()=>{});};
  },[bookId,chapter?.id,readable,style.preloadCount,webBook,report]);
  useEffect(()=>{
    if(background||panel!=='toc'||!webBook)return;
    let live=true;
    let timer:number|undefined;
    const refresh=async()=>{
      const ticket=lease.current;
      try {
        const data=await api.detail(bookId);
        if(live&&ticket===lease.current)setDetail(data);
      } catch { /* Keep the current catalog available if a background refresh fails. */ }
      finally {if(live)timer=window.setTimeout(()=>void refresh(),1250);}
    };
    void refresh();
    return()=>{live=false;window.clearTimeout(timer);};
  },[bookId,panel,webBook]);

  useLayoutEffect(()=>{
    text.current={original,shown};
    if (!chapter?.paragraphs || !scroller.current || !nextAnchor.current) return;
    const target=nextAnchor.current;
    nextAnchor.current=null;
    applyAnchor(scroller.current,target);
    readyRef.current=true;
    stableAnchor.current=capture(scroller.current);
    setPercent(stableAnchor.current.percent);
    void api.progress(bookId,chapter.id,stableAnchor.current).catch(error=>report(errorText(error)));
  },[chapter,layoutChange,bookId,original,shown,capture,applyAnchor,report]);

  useEffect(()=>{
    if (background || !scroller.current || !chapter?.paragraphs) return;
    const container=scroller.current;
    let width=container.clientWidth;
    let height=container.clientHeight;
    const watcher=new ResizeObserver(()=>{
      if (container.clientWidth===width && container.clientHeight===height) return;
      width=container.clientWidth;height=container.clientHeight;
      applyAnchor(container,stableAnchor.current);
    });
    watcher.observe(container);
    return ()=>watcher.disconnect();
  },[chapter,applyAnchor]);

  useEffect(()=>{
    const container=scroller.current;
    if(!autoScroll||!container) return;
    let frame=0;
    let previous=performance.now();
    let lastSaved=previous;
    let remaining=0;
    function advance(now:number) {
      const element=container!;
      if(element.scrollTop>=element.scrollHeight-element.clientHeight-1) {
        if(style.autoScrollNextChapter&&chapterRef.current) {
          const list=detailRef.current?.chapters??[];
          const cur=list.findIndex(row=>row.id===chapterRef.current?.id);
          const nextChapter=cur>=0?list[cur+1]:undefined;
          if(nextChapter) {
            if(!list[cur]?.read_at)void api.setRead(bookId,chapterRef.current.id,true).then(readAt=>{
              setDetail(d=>d?{...d,chapters:d.chapters.map(r=>r.id===chapterRef.current?.id?{...r,read_at:readAt}:r)}:d);
            }).catch(()=>{});
            autoScrollResume.current=nextChapter.id;
            void open(nextChapter.id,top,{keepAutoScroll:true});
            return;
          }
        }
        setAutoScroll(false);
        persist();
        return;
      }
      remaining+=Math.min(now-previous,100)*style.scrollSpeed/1000;
      previous=now;
      const distance=Math.floor(remaining);
      if(distance>0) {element.scrollTop+=distance;remaining-=distance;}
      if(now-lastSaved>=1800) {persist();lastSaved=now;}
      frame=requestAnimationFrame(advance);
    }
    const onVisibility=()=>{if(document.hidden){setAutoScroll(false);persist();}};
    document.addEventListener('visibilitychange',onVisibility);
    frame=requestAnimationFrame(advance);
    return ()=>{cancelAnimationFrame(frame);document.removeEventListener('visibilitychange',onVisibility);};
  },[autoScroll,style.scrollSpeed,style.autoScrollNextChapter,bookId,open,persist]);

  useEffect(()=>{
    if(!autoScrollResume.current||!chapter?.id||chapter.id!==autoScrollResume.current||!chapter.paragraphs)return;
    autoScrollResume.current=null;
    setAutoScroll(true);
  },[chapter?.id,chapter?.paragraphs]);

  useEffect(()=>{
    if(panel==='find') {
      findInput.current?.focus();
      findInput.current?.select();
    }
  },[panel]);

  const toggleAutoScroll=useCallback(()=>{
    if(!chapter?.paragraphs) return;
    if(autoScroll) persist();
    else setPanel(null);
    setAutoScroll(!autoScroll);
  },[autoScroll,chapter,persist]);

  const scroll=()=>{
    setSelectionMenu(null);
    if (closingRef.current || !readyRef.current || !scroller.current || nextAnchor.current) return;
    const anchor=capture(scroller.current);
    stableAnchor.current=anchor;setPercent(anchor.percent);
    window.clearTimeout(timer.current);
    timer.current=window.setTimeout(persist,130);
  };

  const changeStyle=useCallback((next:Style,scope=own)=>{
    if(scroller.current && readyRef.current) nextAnchor.current=capture(scroller.current);
    setStyle(next);setLayoutChange(value=>value+1);
    void api.saveStyle(scope?bookId:null,next).catch(error=>report(errorText(error)));
  },[bookId,capture,own,report]);

  const toggleNightMode=useCallback(()=>{
    if(style.theme==='night') {
      const restored=restoreLastLightTheme(style.backgroundImage);
      localStorage.setItem('ui-theme-intent','light');
      changeStyle({...style,theme:restored});
      setUiTheme('light');
    } else {
      localStorage.setItem('reader-last-light-theme',style.theme);
      localStorage.setItem('ui-theme-intent','dark');
      changeStyle({...style,theme:'night'});
      setUiTheme('dark');
    }
  },[style,changeStyle,setUiTheme]);

  useEffect(()=>{
    const onUiTheme=(event:Event)=>{
      const nextUi=(event as CustomEvent<'light'|'dark'>).detail;
      const cur=styleRef.current;
      if(nextUi==='dark'&&cur.theme!=='night') {
        localStorage.setItem('reader-last-light-theme',cur.theme);
        changeStyle({...cur,theme:'night'},ownRef.current);
      } else if(nextUi==='light'&&cur.theme==='night') {
        changeStyle({...cur,theme:restoreLastLightTheme(cur.backgroundImage)},ownRef.current);
      }
    };
    window.addEventListener('zhiye:ui-theme',onUiTheme);
    return ()=>window.removeEventListener('zhiye:ui-theme',onUiTheme);
  },[changeStyle]);

  useEffect(()=>{
    setSelectionMenu(null);
    if(!immersive) {
      setImmersiveTopReveal(false);
      setTtsCompact(false);
    }
  },[immersive]);

  useEffect(()=>{
    const onResize=()=>setSelectionMenu(null);
    window.addEventListener('resize',onResize);
    return ()=>window.removeEventListener('resize',onResize);
  },[]);

  useEffect(()=>{
    if(style.font!=='custom'||!style.fontData)return;
    let active=true;
    const family='reader-font-'+crypto.randomUUID();
    const face=new FontFace(family,'url("'+style.fontData+'")');
    void face.load().then(()=>{
      if(!active)return;
      if(scroller.current&&readyRef.current)nextAnchor.current=capture(scroller.current);
      document.fonts.add(face);
      setCustomFont({data:style.fontData,family});
      setLayoutChange(value=>value+1);
    }).catch(()=>{if(active)report('自定义字体加载失败，已使用宋体显示。');});
    return ()=>{active=false;document.fonts.delete(face);};
  },[style.font,style.fontData,capture,report]);

  function resizeToc(width:number) {
    const next=Math.round(Math.max(240,Math.min(520,width)));
    if(next===tocWidth)return;
    if(scroller.current&&readyRef.current)nextAnchor.current=capture(scroller.current);
    setTocWidth(next);setLayoutChange(value=>value+1);
  }

  function locateChapter() {
    locatePending.current=true;
    setTocQuery('');setLayoutChange(value=>value+1);
  }

  const switchScope=async()=>{
    try {
      if (own) {
        const result=await api.saveStyle(bookId,null);
        if(scroller.current) nextAnchor.current=capture(scroller.current);
        setOwn(false);setStyle(result.style);setLayoutChange(value=>value+1);
      } else {
        setOwn(true);changeStyle(style,true);
      }
    } catch(error) {report(errorText(error));}
  };

  const markChapter=useCallback(async(chapterId:string,isRead:boolean)=>{
    try {
      const readAt=await api.setRead(bookId,chapterId,isRead);
      setDetail(current=>{
        if (!current) return current;
        return {...current,chapters:current.chapters.map(row=>row.id===chapterId?{...row,read_at:readAt}:row)};
      });
    } catch(error) {report(errorText(error));}
  },[bookId,report]);

  const go=useCallback((direction:number)=>{
    const rows=detail?.chapters ?? [];
    const index=rows.findIndex(row=>row.id===active);
    const target=rows[index+direction];
    if (target && index>=0 && !busy) {
      if (direction>0 && readyRef.current && lastChapter.current===active && !rows[index].read_at) void markChapter(active,true);
      void open(target.id);
    }
  },[detail,active,busy,open,markChapter]);

  const page=useCallback((direction:number)=>{
    const el=scroller.current;
    if (!el || busy) return;
    const end=el.scrollHeight-el.clientHeight;
    if (direction>0 && el.scrollTop>=end-3 || direction<0 && el.scrollTop<=1) {go(direction);return;}
    el.scrollBy({top:direction*Math.max(120,el.clientHeight-64),behavior:'instant'});
  },[busy,go]);

  const leave=(destination:()=>void)=>{
    if(!ttsActiveRef.current)stopTtsPlayback(false);
    persist();
    saveReadingTime();
    destination();
  };
  const switchTab=useCallback((id:string)=>{
    if(id===bookId) return;
    stopTtsPlayback(false);
    persist();saveReadingTime();selectTab(id);
  },[bookId,persist,saveReadingTime,selectTab,stopTtsPlayback]);
  function closeReadingTab(id:string) {
    if(id===bookId) {stopTtsPlayback(false);persist();saveReadingTime();}
    closeTab(id);
  }

  const updateSleepOption=useCallback((option:SleepOption)=>{
    setSleepOption(option);
    if(option==='15'||option==='30'||option==='60') {
      const seconds=Number(option)*60;
      setSleepEndsAt(Date.now()+seconds*1000);
      setSleepRemaining(seconds);
    } else {
      setSleepEndsAt(null);
      setSleepRemaining(0);
    }
  },[]);

  useEffect(()=>{
    if(!ttsActive||!sleepEndsAt)return;
    const tick=()=>{
      const left=Math.ceil((sleepEndsAt-Date.now())/1000);
      if(left<=0) {
        stopTtsPlayback(false);
        setSleepOption('off');
        setSleepEndsAt(null);
        setSleepRemaining(0);
        report('定时关闭已到点，已停止听书');
      } else setSleepRemaining(left);
    };
    tick();
    const id=window.setInterval(tick,1000);
    return ()=>window.clearInterval(id);
  },[ttsActive,sleepEndsAt,stopTtsPlayback,report]);

  useEffect(()=>{
    void api.ttsPowerSave(ttsActive&&!ttsPaused&&ttsSettings.preventSleep).catch(()=>{});
    return ()=>{void api.ttsPowerSave(false).catch(()=>{});};
  },[ttsActive,ttsPaused,ttsSettings.preventSleep]);

  const ttsPrefetchKey=(chapterId:string,paragraph:number,chunk:number,s:TtsSettings)=>
    `${chapterId}:${paragraph}:${chunk}:${s.engine}:${s.edgeVoice}:${s.rate}:${s.pronunciationRules}:${s.customUrl}:${s.customFormat}:${s.customModel}:${s.customVoice}:${s.customBody}:${s.customHeaders}:${s.customApiKey}`;

  const shortEngineLabel=(s:TtsSettings,fallback=false)=>{
    if(fallback)return '系统语音（已自动回退）';
    if(s.engine==='system')return '系统语音';
    if(s.engine==='custom')return '自定义 TTS';
    const voice=ttsVoicesRef.current.find(v=>v.id===s.edgeVoice);
    return voice?voice.name.split('（')[0]:'Edge 语音';
  };

  const scrollToSpoken=useCallback((paragraph:number)=>{
    const container=scroller.current;
    if(!container)return;
    const target=container.querySelector<HTMLElement>(`[data-paragraph="${paragraph}"]`);
    if(!target)return;
    const cRect=container.getBoundingClientRect();
    const tRect=target.getBoundingClientRect();
    if(tRect.top<cRect.top+60||tRect.bottom>cRect.bottom-110) {
      target.scrollIntoView({block:'center',behavior:'smooth'});
    }
    const maxScroll=Math.max(1,container.scrollHeight-container.clientHeight);
    const nextPercent=Math.min(100,Math.max(0,Math.round(((target.offsetTop)/maxScroll)*100)));
    stableAnchor.current={paragraph,offset:0,percent:nextPercent};
  },[]);

  const speakParagraph=useCallback((paragraphIndex:number,session:number,chunkIndex=0)=>{
    if(session!==ttsSession.current)return;
    const paragraphs=shownRef.current??chapterRef.current?.paragraphs;
    const currentChapter=chapterRef.current;
    if(!paragraphs?.length||!currentChapter) {stopTtsPlayback(false);return;}

    const settings=ttsSettingsRef.current;
    const rules=parsePronunciationRules(settings.pronunciationRules);

    const resolvePlayable=(startPara:number,startChunk:number)=>{
      let p=startPara;
      let c=startChunk;
      while(p<paragraphs.length) {
        const cleaned=cleanTextForSpeech(paragraphs[p],rules);
        const chunks=cleaned?splitSpeechChunks(cleaned,160):[];
        if(chunks.length>c)return {paragraph:p,chunk:c,chunks};
        p++;
        c=0;
      }
      return null;
    };

    const current=resolvePlayable(paragraphIndex,chunkIndex);
    if(!current) {
      if(sleepOptionRef.current==='chapter') {
        stopTtsPlayback(false);
        setSleepOption('off');
        setSleepEndsAt(null);
        setSleepRemaining(0);
        report('本章朗读完毕，已定时停止');
        return;
      }
      const list=detailRef.current?.chapters??[];
      const curPos=list.findIndex(item=>item.id===currentChapter.id);
      const nextChapter=curPos>=0?list[curPos+1]:undefined;
      if(settings.autoNextChapter&&nextChapter) {
        if(!list[curPos]?.read_at)void markChapter(currentChapter.id,true);
        ttsResumeChapter.current=nextChapter.id;
        setTtsParagraph(null);
        setTtsLoading(true);
        setTtsNote('正在切换下一章…');
        void open(nextChapter.id,top,{keepTts:true});
        return;
      }
      stopTtsPlayback(false);
      report('本章朗读完毕');
      return;
    }

    const idx=current.paragraph;
    const chunkIdx=current.chunk;
    const line=current.chunks[chunkIdx];
    const nextStep=chunkIdx+1<current.chunks.length?{paragraph:idx,chunk:chunkIdx+1}:{paragraph:idx+1,chunk:0};
    setTtsParagraph(idx);
    setTtsPaused(false);
    if(chunkIdx===0)scrollToSpoken(idx);

    const speakWithSystem=(fallback=false)=>{
      if(session!==ttsSession.current)return;
      if(!window.speechSynthesis) {
        stopTtsPlayback(false);
        report('系统没有可用的语音朗读服务。');
        return;
      }
      setTtsLoading(false);
      setTtsNote(shortEngineLabel(settings,fallback));
      const utterance=new SpeechSynthesisUtterance(line);
      utterance.lang='zh-CN';
      utterance.rate=settings.rate;
      utterance.volume=settings.volume;
      if(settings.systemVoice) {
        const matched=window.speechSynthesis.getVoices().find(v=>v.voiceURI===settings.systemVoice);
        if(matched)utterance.voice=matched;
      }
      utterance.onend=()=>{
        if(session===ttsSession.current)speakParagraph(nextStep.paragraph,session,nextStep.chunk);
      };
      utterance.onerror=event=>{
        if(session!==ttsSession.current)return;
        if(['canceled','interrupted'].includes(event.error))return;
        stopTtsPlayback(false);
        report('系统没有可用的中文朗读语音。');
      };
      window.speechSynthesis.speak(utterance);
    };

    if(settings.engine==='system') {
      speakWithSystem(false);
      return;
    }

    const schedulePrefetch=()=>{
      const upcoming=resolvePlayable(nextStep.paragraph,nextStep.chunk);
      if(!upcoming)return;
      const key=ttsPrefetchKey(currentChapter.id,upcoming.paragraph,upcoming.chunk,settings);
      if(ttsPrefetch.current?.key===key)return;
      const promise=api.ttsSynthesize(upcoming.chunks[upcoming.chunk],settings,`prefetch-${session}-${upcoming.paragraph}-${upcoming.chunk}`);
      promise.catch(()=>{});
      ttsPrefetch.current={key,promise};
    };

    const key=ttsPrefetchKey(currentChapter.id,idx,chunkIdx,settings);
    let audioPromise:Promise<TtsAudio>;
    if(ttsPrefetch.current?.key===key) {
      audioPromise=ttsPrefetch.current.promise;
      ttsPrefetch.current=null;
    } else {
      setTtsLoading(true);
      setTtsNote(shortEngineLabel(settings));
      audioPromise=api.ttsSynthesize(line,settings,`play-${session}-${idx}-${chunkIdx}`);
    }

    void audioPromise.then(audioData=>{
      if(session!==ttsSession.current)return;
      if(ttsAudio.current) {
        ttsAudio.current.onended=null;
        ttsAudio.current.onerror=null;
        ttsAudio.current.pause();
        ttsAudio.current=null;
      }
      if(ttsAudioUrl.current) {
        URL.revokeObjectURL(ttsAudioUrl.current);
        ttsAudioUrl.current='';
      }
      const bytes=new Uint8Array(audioData.bytes);
      const blob=new Blob([bytes],{type:audioData.mimeType||'audio/mpeg'});
      const url=URL.createObjectURL(blob);
      const player=new Audio(url);
      player.volume=ttsSettingsRef.current.volume;
      ttsAudio.current=player;
      ttsAudioUrl.current=url;
      setTtsLoading(false);
      setTtsNote(shortEngineLabel(settings));
      schedulePrefetch();
      player.onended=()=>{
        if(session!==ttsSession.current)return;
        speakParagraph(nextStep.paragraph,session,nextStep.chunk);
      };
      player.onerror=()=>{
        if(session!==ttsSession.current)return;
        if(settings.engine==='edge'&&settings.autoFallback) {
          speakWithSystem(true);
        } else {
          stopTtsPlayback(false);
          report('音频播放失败，请检查语音引擎设置。');
        }
      };
      void player.play().catch(()=>{
        if(session!==ttsSession.current)return;
        if(settings.engine==='edge'&&settings.autoFallback) {
          speakWithSystem(true);
        } else {
          stopTtsPlayback(false);
          report('无法播放合成音频，请检查系统音频设备。');
        }
      });
    }).catch(error=>{
      if(session!==ttsSession.current)return;
      if(settings.engine==='edge'&&settings.autoFallback) {
        speakWithSystem(true);
        return;
      }
      stopTtsPlayback(false);
      report(errorText(error));
    });
  },[markChapter,open,report,scrollToSpoken,stopTtsPlayback]);

  const speakChapterHeading=useCallback((titleText:string,session:number,onDone:()=>void)=>{
    if(session!==ttsSession.current)return;
    const settings=ttsSettingsRef.current;
    const rules=parsePronunciationRules(settings.pronunciationRules);
    const clean=cleanTextForSpeech(titleText,rules);
    if(!clean) {onDone();return;}

    const speakHeadingSystem=(fallback=false)=>{
      if(session!==ttsSession.current)return;
      if(!window.speechSynthesis) {onDone();return;}
      setTtsLoading(false);
      setTtsNote(shortEngineLabel(settings,fallback));
      const utterance=new SpeechSynthesisUtterance(clean);
      utterance.lang='zh-CN';
      utterance.rate=settings.rate;
      utterance.volume=settings.volume;
      if(settings.systemVoice) {
        const matched=window.speechSynthesis.getVoices().find(v=>v.voiceURI===settings.systemVoice);
        if(matched)utterance.voice=matched;
      }
      utterance.onend=()=>{if(session===ttsSession.current)onDone();};
      utterance.onerror=event=>{
        if(session!==ttsSession.current||['canceled','interrupted'].includes(event.error))return;
        onDone();
      };
      window.speechSynthesis.speak(utterance);
    };

    if(settings.engine==='system') {
      speakHeadingSystem(false);
      return;
    }
    setTtsLoading(true);
    setTtsNote(shortEngineLabel(settings));
    void api.ttsSynthesize(clean,settings,`heading-${session}`).then(audioData=>{
      if(session!==ttsSession.current)return;
      if(ttsAudio.current) {
        ttsAudio.current.onended=null;
        ttsAudio.current.onerror=null;
        ttsAudio.current.pause();
        ttsAudio.current=null;
      }
      if(ttsAudioUrl.current) {
        URL.revokeObjectURL(ttsAudioUrl.current);
        ttsAudioUrl.current='';
      }
      const bytes=new Uint8Array(audioData.bytes);
      const blob=new Blob([bytes],{type:audioData.mimeType||'audio/mpeg'});
      const url=URL.createObjectURL(blob);
      const player=new Audio(url);
      player.volume=ttsSettingsRef.current.volume;
      ttsAudio.current=player;
      ttsAudioUrl.current=url;
      setTtsLoading(false);
      player.onended=()=>{if(session===ttsSession.current)onDone();};
      player.onerror=()=>{if(session===ttsSession.current)onDone();};
      void player.play().catch(()=>{if(session===ttsSession.current)onDone();});
    }).catch(()=>{
      if(session!==ttsSession.current)return;
      if(settings.engine==='edge'&&settings.autoFallback)speakHeadingSystem(true);
      else onDone();
    });
  },[]);

  useEffect(()=>{
    if(!ttsResumeChapter.current||!chapter?.id||chapter.id!==ttsResumeChapter.current||!shown?.length)return;
    ttsResumeChapter.current=null;
    const session=++ttsSession.current;
    if(ttsSettingsRef.current.speakChapterTitle&&chapter.title) {
      speakChapterHeading(displayChinese(chapter.title,style.script),session,()=>speakParagraph(0,session));
    } else {
      speakParagraph(0,session);
    }
  },[chapter?.id,chapter?.title,shown,style.script,speakChapterHeading,speakParagraph]);

  const startListening=useCallback((fromParagraph?:number)=>{
    if(!chapterRef.current?.paragraphs)return;
    setAutoScroll(false);
    stopTtsPlayback(true);
    setTtsActive(true);
    setTtsPaused(false);
    const startIdx=Math.max(0,fromParagraph??stableAnchor.current.paragraph);
    const session=++ttsSession.current;
    speakParagraph(startIdx,session);
  },[speakParagraph,stopTtsPlayback]);

  const togglePauseTts=useCallback(()=>{
    if(!ttsActive)return;
    if(ttsPaused) {
      if(ttsAudio.current&&ttsAudio.current.paused&&ttsAudio.current.src) {
        setTtsPaused(false);
        void ttsAudio.current.play().catch(()=>startListening(ttsParagraph??stableAnchor.current.paragraph));
        return;
      }
      startListening(ttsParagraph??stableAnchor.current.paragraph);
      return;
    }
    if(ttsAudio.current&&!ttsAudio.current.paused) {
      ttsAudio.current.pause();
      setTtsPaused(true);
      return;
    }
    ++ttsSession.current;
    window.speechSynthesis?.cancel();
    void api.ttsCancel().catch(()=>{});
    setTtsLoading(false);
    setTtsPaused(true);
  },[ttsActive,ttsPaused,ttsParagraph,startListening]);

  const toggleTtsShortcut=useCallback(()=>{
    if(!chapterRef.current?.paragraphs)return;
    if(!ttsActive)startListening();
    else togglePauseTts();
  },[ttsActive,startListening,togglePauseTts]);

  const updateTtsSettings=useCallback((next:TtsSettings)=>{
    const prev=ttsSettingsRef.current;
    setTtsSettings(next);
    ttsSettingsRef.current=next;
    void api.saveTtsSettings(next).catch(error=>report(errorText(error)));
    if(ttsAudio.current)ttsAudio.current.volume=next.volume;
    const discreteChanged=prev.engine!==next.engine||prev.edgeVoice!==next.edgeVoice||prev.systemVoice!==next.systemVoice||
      prev.rate!==next.rate||prev.customFormat!==next.customFormat;
    const textChanged=prev.pronunciationRules!==next.pronunciationRules||prev.customUrl!==next.customUrl||
      prev.customModel!==next.customModel||prev.customVoice!==next.customVoice||prev.customBody!==next.customBody||
      prev.customHeaders!==next.customHeaders||prev.customApiKey!==next.customApiKey;
    if(discreteChanged||textChanged) {
      ttsPrefetch.current=null;
    }
    if(discreteChanged&&ttsActive&&!ttsPaused&&ttsParagraph!==null) {
      if(next.engine==='custom'&&!next.customUrl.trim()) {
        stopTtsPlayback(true);
        setTtsPaused(true);
        setTtsNote('请先填写自定义 TTS 地址');
      } else {
        startListening(ttsParagraph);
      }
    }
  },[report,ttsActive,ttsPaused,ttsParagraph,startListening,stopTtsPlayback]);

  const testTtsVoice=useCallback(async(settings:TtsSettings)=>{
    const sampleText='纸页阅读器听书功能，当前语音测试正常。';
    if(ttsActiveRef.current&&!ttsPaused) {
      togglePauseTts();
    }
    if(ttsTestAudio.current) {
      ttsTestAudio.current.audio.pause();
      URL.revokeObjectURL(ttsTestAudio.current.url);
      ttsTestAudio.current=null;
    }
    if(settings.engine==='system') {
      if(!window.speechSynthesis)throw new Error('系统不支持本地朗读语音。');
      window.speechSynthesis.cancel();
      const utterance=new SpeechSynthesisUtterance(sampleText);
      utterance.lang='zh-CN';
      utterance.rate=settings.rate;
      utterance.volume=settings.volume;
      if(settings.systemVoice) {
        const matched=window.speechSynthesis.getVoices().find(v=>v.voiceURI===settings.systemVoice);
        if(matched)utterance.voice=matched;
      }
      window.speechSynthesis.speak(utterance);
      return;
    }
    const audioData=await api.ttsSynthesize(sampleText,settings,'tts-test');
    const bytes=new Uint8Array(audioData.bytes);
    const blob=new Blob([bytes],{type:audioData.mimeType||'audio/mpeg'});
    const url=URL.createObjectURL(blob);
    const audio=new Audio(url);
    audio.volume=settings.volume;
    ttsTestAudio.current={audio,url};
    audio.onended=()=>{
      if(ttsTestAudio.current?.url===url) {
        URL.revokeObjectURL(url);
        ttsTestAudio.current=null;
      }
    };
    await audio.play();
  },[ttsPaused,togglePauseTts]);

  useEffect(()=>{
    if(!onTtsStatus)return;
    if(!ttsActive) {
      onTtsStatus(null);
      return;
    }
    onTtsStatus({
      bookId,
      bookTitle:detail?.book.title??'正在听书',
      chapterTitle:chapter?.title??'',
      paused:ttsPaused,
      loading:ttsLoading,
      note:ttsNote,
      togglePause:togglePauseTts,
      stop:()=>stopTtsPlayback(false)
    });
  },[onTtsStatus,ttsActive,bookId,detail?.book.title,chapter?.title,ttsPaused,ttsLoading,ttsNote,togglePauseTts,stopTtsPlayback]);

  useEffect(()=>()=>{onTtsStatus?.(null);},[onTtsStatus]);

  useEffect(()=>{
    if(background)return;
    const handler=(event:KeyboardEvent)=>{
      if(event.defaultPrevented)return;
      if(event.ctrlKey && !event.altKey && !event.metaKey && event.key==='Tab' && tabs.length>1 && !markAnchor) {
        const index=tabs.findIndex(tab=>tab.id===bookId);
        const next=tabs[(index+(event.shiftKey?-1:1)+tabs.length)%tabs.length];
        event.preventDefault();switchTab(next.id);return;
      }
      if((event.ctrlKey||event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase()==='f' && !markAnchor) {
        event.preventDefault();
        setPanel('find');
        window.setTimeout(()=>{findInput.current?.focus();findInput.current?.select();},0);
        return;
      }
      if(event.key==='Escape' && !markAnchor) {
        if(scrubChapterIndex!==null) {scrubCancelled.current=true;setScrubChapterIndex(null);return;}
        if(context) {setContext(null);return;}
        if(panel) {setPanel(null);return;}
        if(immersive) {setImmersive(false);return;}
        void api.fullscreen(false).catch(()=>{});
        return;
      }
      if (markAnchor || event.altKey || event.ctrlKey || event.metaKey || (event.target instanceof HTMLElement &&
        (['INPUT','TEXTAREA','SELECT','BUTTON'].includes(event.target.tagName) || event.target.isContentEditable))) return;
      if (!event.repeat && (event.key==='i'||event.key==='I')) {event.preventDefault();setImmersive(value=>!value);return;}
      if (!event.repeat && (event.key==='n'||event.key==='N')) {event.preventDefault();toggleNightMode();return;}
      if (!event.repeat && (event.key==='r'||event.key==='R')) {event.preventDefault();toggleTtsShortcut();return;}
      if (!event.repeat && (event.key==='a'||event.key==='A')) {event.preventDefault();toggleAutoScroll();return;}
      if (event.key==='f' || event.key==='F') {event.preventDefault();void api.fullscreen();return;}
      if (event.key==='ArrowLeft' || event.key==='ArrowRight') {
        const direction=event.key==='ArrowLeft'?-1:1;
        event.preventDefault();
        if(style.mode==='page') page(direction); else go(direction);
      }
      if (event.key===' ' || event.key==='PageDown' || event.key==='PageUp') {
        event.preventDefault();
        page(event.key==='PageUp'||event.shiftKey?-1:1);
      }
    };
    window.addEventListener('keydown',handler);
    return ()=>window.removeEventListener('keydown',handler);
  },[background,go,page,style.mode,panel,context,immersive,markAnchor,scrubChapterIndex,bookId,tabs,switchTab,toggleAutoScroll,toggleTtsShortcut,toggleNightMode]);

  const togglePanel=(name:typeof panel)=>{
    if(autoScroll) {setAutoScroll(false);persist();}
    if(name==='toc'&&panel!=='toc')locatePending.current=true;
    setPanel(panel===name?null:name);
    if (name==='marks') void api.marks(bookId).then(setMarks).catch(error=>report(errorText(error)));
  };

  const search=async(overrideTerm?:string)=>{
    const value=overrideTerm??query;
    const ticket=++findLease.current;
    setHighlightTerm(value.trim());setHighlightIndex(0);
    try {const found=await api.search(bookId,value);if(ticket===findLease.current)setMatches(found);}
    catch(error) {report(errorText(error));}
  };

  function nextHit(direction:number) {
    if(!occurrences.length||!scroller.current)return;
    const index=(highlightIndex+direction+occurrences.length)%occurrences.length;
    setHighlightIndex(index);
    const mark=scroller.current.querySelector<HTMLElement>('[data-search-hit="'+index+'"]');
    if(mark)scroller.current.scrollTop+=mark.getBoundingClientRect().top-scroller.current.getBoundingClientRect().top-40;
  }
  function highlightLine(line:string,paragraph:number) {
    const hits=paragraphHits[paragraph]??[];
    const paraMarks=chapterHighlights.get(paragraph)??[];
    if(!hits.length&&!paraMarks.length)return line;
    type Span={start:number;end:number;kind:'hit'|'note';hitId?:number;note?:string;color?:MarkColor};
    const spans:Span[]=hits.map(hit=>({start:hit.start,end:hit.end,kind:'hit',hitId:hit.id}));
    for(const item of paraMarks) {
      const needle=displayChinese(item.quote,style.script);
      if(!needle)continue;
      const pos=line.indexOf(needle);
      if(pos<0)continue;
      const end=pos+needle.length;
      const overlaps=spans.some(existing=>!(end<=existing.start||pos>=existing.end));
      if(!overlaps)spans.push({start:pos,end,kind:'note',note:item.note||'已划线',color:item.color});
    }
    if(!spans.length)return line;
    spans.sort((a,b)=>a.start-b.start);
    const nodes:ReactNode[]=[];let cursor=0;
    for(const span of spans) {
      if(span.start>cursor)nodes.push(line.slice(cursor,span.start));
      if(span.kind==='hit') {
        nodes.push(<mark key={'h'+span.hitId} data-search-hit={span.hitId} className={'reader-highlight'+(span.hitId===highlightIndex?' current-hit':'')}>{line.slice(span.start,span.end)}</mark>);
      } else {
        nodes.push(<span key={'n'+span.start} className={'reader-highlight-mark hl-'+(span.color??'amber')} title={span.note} onClick={event=>{event.stopPropagation();setPanel('marks');}}>{line.slice(span.start,span.end)}</span>);
      }
      cursor=span.end;
    }
    if(cursor<line.length)nodes.push(line.slice(cursor));
    return nodes;
  }

  function handleSelectionEnd(event:MouseEvent<HTMLElement>) {
    if(event.button!==0)return;
    const selection=window.getSelection();
    if(!selection||selection.isCollapsed||!selection.rangeCount) {
      setSelectionMenu(null);
      return;
    }
    const quote=selection.toString().trim();
    if(!quote||quote.length>500) {
      setSelectionMenu(null);
      return;
    }
    const range=selection.getRangeAt(0);
    const article=event.currentTarget;
    if(!article.contains(range.startContainer)||!article.contains(range.endContainer)) {
      setSelectionMenu(null);
      return;
    }
    const paraEl=(range.startContainer.nodeType===Node.ELEMENT_NODE?range.startContainer as HTMLElement:range.startContainer.parentElement)?.closest<HTMLElement>('[data-paragraph]');
    if(!paraEl) {
      setSelectionMenu(null);
      return;
    }
    const rect=range.getBoundingClientRect();
    if(!rect.width&&!rect.height) {
      setSelectionMenu(null);
      return;
    }
    const x=Math.max(110,Math.min(window.innerWidth-110,rect.left+rect.width/2));
    const y=Math.max(66,rect.top-10);
    setSelectionMenu({x,y,paragraph:Number(paraEl.dataset.paragraph),quote});
  }

  const addMark=async()=>{
    if (!chapter || !markAnchor) return;
    try {
      setMarks(await api.addMark(bookId,chapter.id,markAnchor.paragraph,note,markQuote,markColor,markKind));
      setMarkAnchor(null);setMarkQuote('');setNote('');report(markKind==='highlight'?'已保存划线笔记':'已保存书签');
    } catch(error) {report(errorText(error));}
  };

  const quickHighlight=async(paragraph:number,quote:string,color:MarkColor)=>{
    if (!chapter) return;
    try {
      setMarkColor(color);
      setMarks(await api.addMark(bookId,chapter.id,paragraph,'',quote,color,'highlight'));
      setSelectionMenu(null);
      window.getSelection()?.removeAllRanges();
      report('已添加划线');
    } catch(error) {report(errorText(error));}
  };

  const saveMarkEdit=async(item:Mark)=>{
    try {
      setMarks(await api.updateMark(bookId,item.id,{note:editingMarkNote,color:editingMarkColor}));
      setEditingMarkId(null);
      report('已更新笔记');
    } catch(error) {report(errorText(error));}
  };

  const changeMarkColor=async(item:Mark,color:MarkColor)=>{
    try {
      setMarks(await api.updateMark(bookId,item.id,{color}));
    } catch(error) {report(errorText(error));}
  };

  const copyMarksMarkdown=async()=>{
    if(!marks.length||!detail)return;
    const orderMap=new Map(detail.chapters.map(ch=>[ch.id,ch.ordinal]));
    const sorted=[...marks].sort((a,b)=>((orderMap.get(a.chapter_id)??0)-(orderMap.get(b.chapter_id)??0))||(a.paragraph-b.paragraph)||((a.created??0)-(b.created??0)));
    const pad=(n:number)=>String(n).padStart(2,'0');
    const now=new Date();
    const stamp=`${now.getFullYear()}-${pad(now.getMonth()+1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
    const highlights=sorted.filter(r=>r.kind==='highlight').length;
    const bookmarks=sorted.length-highlights;
    const lines:string[]=[`# 《${detail.book.title}》读书笔记`,''];
    if(detail.book.author)lines.push(`- 作者：${detail.book.author}`);
    lines.push(`- 导出时间：${stamp}`);
    lines.push(`- 共 ${sorted.length} 条记录（${highlights} 条划线，${bookmarks} 条书签）`,'');
    let curChapter='';
    for(const item of sorted) {
      if(item.chapter_id!==curChapter) {
        curChapter=item.chapter_id;
        lines.push(`## ${displayChinese(item.title,style.script)}`,'');
      }
      const cleanQuote=displayChinese(item.quote,style.script).replace(/\r?\n+/gu,' ').trim();
      const cleanNote=item.note.trim();
      if(item.kind==='highlight') {
        lines.push(`> ${cleanQuote}`,'');
        if(cleanNote)lines.push(cleanNote,'');
      } else {
        lines.push(`- **书签**（第 ${item.paragraph+1} 段）：${cleanQuote}`);
        if(cleanNote)lines.push(`  - 笔记：${cleanNote}`);
        lines.push('');
      }
    }
    try {
      await api.copyText(lines.join('\n').trimEnd()+'\n');
      report('已复制 Markdown 笔记');
    } catch(error) {report(errorText(error));}
  };

  const exportMarksFile=async()=>{
    try {
      const saved=await api.exportMarks(bookId);
      if(saved)report('已导出 Markdown 笔记');
    } catch(error) {report(errorText(error));}
  };

  const speech=()=>{
    if (!chapter?.paragraphs) return;
    if (ttsActive) {stopTtsPlayback(false);return;}
    startListening();
  };

  const chapters=rows??[];
  function downloadChapters(ids:string[]) {
    if(!ids.length){report('所选章节已离线');return;}
    void api.enqueue(bookId,ids).then(()=>report('已加入下载队列')).catch(error=>report(errorText(error)));
  }
  const contextActions:MenuAction[]=context?.chapter?[
    {label:'下载本章',disabled:!context.chapter.url||context.chapter.state==='ready',run:()=>downloadChapters([context.chapter!.id])},
    {label:'从本章往后下载',disabled:detail?.book.source!=='web',run:()=>downloadChapters(chapters.slice(chapters.findIndex(row=>row.id===context.chapter!.id)).filter(row=>row.url&&row.state!=='ready').map(row=>row.id))},
    {label:context.chapter.read_at?'标记为未读':'标记为已读',run:()=>void markChapter(context.chapter!.id,!context.chapter!.read_at)}
  ]:context?[
    {label:'从这里开始听',disabled:!chapter?.paragraphs,run:()=>startListening(context.paragraph??0)},
    {label:'复制选中文字',disabled:!context.quote,run:()=>void api.copyText(context.quote??'').catch(error=>report(errorText(error)))},
    {label:context.quote?'添加笔记':'添加书签',run:()=>{setAutoScroll(false);setMarkAnchor({paragraph:context.paragraph??0,offset:0,percent:stableAnchor.current.percent});setMarkQuote(context.quote??'');setMarkKind(context.quote?'highlight':'bookmark');setNote('');}}
  ]:[];
  const index=chapters.findIndex(item=>item.id===active);
  const handleWheel=(event:WheelEvent<HTMLDivElement>)=>{
    if(style.mode!=='scroll'||busy||!chapter?.paragraphs||index<0||index+1>=chapters.length)return;
    const el=scroller.current;
    if(!el)return;
    if(event.deltaY<0||el.scrollTop<el.scrollHeight-el.clientHeight-2) {
      if(bottomHint)setBottomHint(false);
      bottomWheel.current={count:0,time:0};
      return;
    }
    if(event.deltaY<=0)return;
    const now=Date.now();
    const prev=bottomWheel.current;
    if(prev.count>0&&now-prev.time<120)return;
    const count=now-prev.time<1500?prev.count+1:1;
    bottomWheel.current={count,time:now};
    if(count>=2) {
      bottomWheel.current={count:0,time:0};
      setBottomHint(false);
      go(1);
    } else {
      setBottomHint(true);
      window.clearTimeout(bottomHintTimer.current);
      bottomHintTimer.current=window.setTimeout(()=>{setBottomHint(false);bottomWheel.current={count:0,time:0};},1600);
    }
  };
  const handlePageClick=(event:MouseEvent<HTMLDivElement>)=>{
    if(style.mode!=='page'||busy||!chapter?.paragraphs)return;
    if(event.button!==0)return;
    const target=event.target as HTMLElement|null;
    if(target?.closest('button,a,input,textarea,select,.chapter-end'))return;
    if(window.getSelection()?.toString().trim())return;
    const rect=event.currentTarget.getBoundingClientRect();
    const ratio=(event.clientX-rect.left)/Math.max(1,rect.width);
    if(ratio<0.22)page(-1);
    else if(ratio>0.78)page(1);
  };
  const css={
    '--reading-font':style.font==='custom'
      ?customFont?.data===style.fontData?'"'+customFont.family+'",'+fontFamilies.song:fontFamilies.song
      :fontFamilies[style.font], '--reading-size':style.size+'px',
    '--reading-line':style.line, '--reading-gap':style.gap+'em',
    '--reading-indent':style.indent?'2em':'0', '--reading-width':style.width+'px',
    '--reading-background':style.theme==='custom'&&style.backgroundImage?`url("${style.backgroundImage}")`:'none',
    '--chapter-title-size':style.titleSize+'px','--chapter-title-top':style.titleTop+'px',
    '--chapter-title-align':style.titleAlign,'--reader-nav-size':style.topSize+'px',
    '--reading-letter-spacing':style.letterSpacing+'px',
    '--background-size':style.backgroundFit==='tile'?'auto':style.backgroundFit,
    '--background-repeat':style.backgroundFit==='tile'?'repeat':'no-repeat',
    '--background-mask':(style.backgroundTone==='dark'?'rgba(24,29,39,':'rgba(242,234,215,')+style.backgroundOpacity+')',
    '--toc-width':tocWidth+'px'
  } as CSSProperties;
  const commitBookScrub=()=>{
    if(scrubCancelled.current) {
      scrubCancelled.current=false;
      setScrubChapterIndex(null);
      return;
    }
    if(scrubChapterIndex!==null&&chapters[scrubChapterIndex]&&chapters[scrubChapterIndex].id!==active) {
      const target=chapters[scrubChapterIndex].id;
      setScrubChapterIndex(null);
      void open(target);
    } else {
      setScrubChapterIndex(null);
    }
  };
  const filteredMarks=marksFilter==='all'?marks:marks.filter(item=>item.kind===marksFilter);
  const activeScrubIndex=scrubChapterIndex??Math.max(0,index);
  const scrubPercent=chapters.length>1?Math.round((activeScrubIndex/(chapters.length-1))*100):0;
  const themeClass='theme-'+style.theme+(style.theme==='custom'&&style.backgroundTone==='dark'?' theme-custom-dark':'');
  const readerClass='reader '+themeClass+(immersive?' immersive':'')+(immersive&&immersiveTopReveal?' immersive-top-reveal':'')+(ttsActive?' tts-active':'');
  return <>
  <section className={readerClass} data-testid="reader" hidden={background} style={css}>
    {immersive&&<div className="immersive-hover-zone" aria-hidden="true" onMouseEnter={()=>setImmersiveTopReveal(true)}/>}
    <header className="reader-top"
      onMouseEnter={()=>{if(immersive)setImmersiveTopReveal(true);}}
      onMouseLeave={()=>{if(immersive)setImmersiveTopReveal(false);}}>
      <nav className="reader-entry" aria-label="阅读导航">
        <button className="reader-action" aria-label="返回书架" title="返回书架" onClick={()=>leave(exit)}><ArrowLeft size={18}/>书架</button>
        <button className="icon" aria-label="查看书籍详情" title="查看书籍详情" onClick={()=>leave(showDetail)}><Info size={18}/></button>
      </nav>
      <div className="reader-title">
        <b title={detail?.book.title}>{detail?.book.title ?? '阅读器'}</b>
        <span title={displayChinese(chapter?.title??'',style.script)}>{displayChinese(chapter?.title??'',style.script)}</span>
      </div>
      <nav aria-label="阅读工具">
        <button className="icon" aria-label="目录" title="目录" aria-pressed={panel==='toc'} onClick={()=>togglePanel('toc')}><List size={19}/></button>
        <button className="icon" aria-label="书内搜索" title="书内搜索 (Ctrl+F)" aria-pressed={panel==='find'} onClick={()=>togglePanel('find')}><Search size={18}/></button>
        <button className="icon" aria-label="书签和笔记" title="书签和笔记" aria-pressed={panel==='marks'} onClick={()=>togglePanel('marks')}><Bookmark size={18}/></button>
        <span className="reader-tool-divider" aria-hidden="true" style={{width:1,height:14,background:'var(--read-border)',margin:'0 3px',flexShrink:0}}/>
        <button className="icon" aria-label={ttsActive?'停止朗读':'朗读'} title={(ttsActive?'停止朗读':'听书朗读')+' (R)'} aria-pressed={ttsActive} disabled={!chapter?.paragraphs} onClick={speech}><Volume2 size={19}/></button>
        <button className="icon" aria-label={autoScroll?'暂停自动滚动':'开启自动滚动'} title={(autoScroll?'暂停自动滚动':'开启自动滚动')+' (A)'} aria-pressed={autoScroll} disabled={!chapter?.paragraphs} onClick={toggleAutoScroll}>{autoScroll?<Pause size={18}/>:<ArrowDown size={18}/>}</button>
        <span className="reader-tool-divider" aria-hidden="true" style={{width:1,height:14,background:'var(--read-border)',margin:'0 3px',flexShrink:0}}/>
        <button className="icon" aria-label={style.theme==='night'?'切换日间模式':'切换夜间模式'} title={(style.theme==='night'?'切换日间模式':'切换夜间模式')+' (N)'} aria-pressed={style.theme==='night'} onClick={toggleNightMode}>{style.theme==='night'?<Sun size={18}/>:<Moon size={18}/>}</button>
        <button className="icon" aria-label={immersive?'退出沉浸阅读':'沉浸阅读'} title={(immersive?'退出沉浸阅读':'沉浸阅读')+' (I)'} aria-pressed={immersive} onClick={()=>setImmersive(value=>!value)}>{immersive?<Eye size={18}/>:<EyeOff size={18}/>}</button>
        <button className="icon" aria-label="全屏" title="全屏 (F)" onClick={()=>void api.fullscreen()}><Maximize size={18}/></button>
        <button className="icon" aria-label="阅读设置" title="阅读设置" aria-pressed={panel==='style'} onClick={()=>togglePanel('style')}><Settings2 size={20}/></button>
      </nav>
    </header>
    {tabs.length>1&&<ReadingTabs tabs={tabs} active={bookId} select={switchTab} close={closeReadingTab}/>}
    <div className="reading-body">
      {immersive&&<>
        <button type="button" className="immersive-exit" onClick={()=>setImmersive(false)} title="退出沉浸阅读 (Esc / I)"><Eye size={15}/>退出沉浸</button>
        {!ttsActive&&<div className="immersive-status" aria-hidden="true"><span>{displayChinese(chapter?.title??'',style.script)}</span><span>{percent}%</span></div>}
      </>}
      <div className="reader-scroll" ref={scroller} onScroll={scroll} onWheel={handleWheel} onClick={handlePageClick} tabIndex={0} aria-label="章节正文">
        {busy&&<div className="reader-message" role="status">正在打开章节…</div>}
        {problem&&<div className="reader-message"><p role="alert">{problem}</p><div className="actions">
          <button className="secondary" disabled={!active} onClick={()=>void open(active)}>重新打开</button>
          {webBook&&<button className="secondary" onClick={()=>leave(showDetail)}>查看详情／更换书源</button>}
        </div></div>}
        {chapter&&shown&&<article className="reader-article" onMouseUp={handleSelectionEnd}>
          <h1>{displayChinese(chapter.title,style.script)}</h1>
          <div className="chapter-metadata" aria-label="章节信息" hidden={!style.metadataVisible}>
            {detail?.book.title&&<span title="作品"><BookOpen size={14} aria-hidden="true"/>{displayChinese(detail.book.title,style.script)}</span>}
            {detail?.book.author&&<span title="作者"><Feather size={14} aria-hidden="true"/>{displayChinese(detail.book.author,style.script)}</span>}
            {chapter.word_count!==null&&<span title="正文字数（不含空白）"><FileText size={14} aria-hidden="true"/>{chapter.word_count}字</span>}
            {chapter.updated_at&&<span title="章节更新时间"><Clock size={14} aria-hidden="true"/>{formatChapterTime(chapter.updated_at)}</span>}
          </div>
          {shown.map((line,i)=>{
            const divider=isSceneDivider(line);
            const bookmarked=chapterBookmarks.has(i);
            const paraClass=[ttsActive&&ttsParagraph===i?'reading-spoken':'',divider?'scene-divider':'',bookmarked?'has-bookmark':''].filter(Boolean).join(' ')||undefined;
            return <p key={i} data-paragraph={i} className={paraClass}
            onDoubleClick={()=>{if(ttsActive&&!divider)startListening(i);}}
            onContextMenu={event=>{
            event.preventDefault();setAutoScroll(false);setSelectionMenu(null);
            const selection=window.getSelection(),anchor=selection?.anchorNode;
            const article=event.currentTarget.closest('article');
            const quote=anchor&&article?.contains(anchor)?selection?.toString().trim()??'':'';
            const start=selection?.rangeCount?selection.getRangeAt(0).startContainer.parentElement?.closest<HTMLElement>('[data-paragraph]'):null;
            setContext({x:event.clientX,y:event.clientY,paragraph:quote&&start?Number(start.dataset.paragraph):i,quote});
          }}>{divider?<span aria-hidden="true">✦</span>:highlightLine(line,i)}{bookmarked&&<span className="paragraph-bookmark-pin" aria-hidden="true"><Bookmark size={13} fill="currentColor"/></span>}</p>;
          })}
          <div className="chapter-end">
            <button className="secondary" onClick={()=>{setAutoScroll(false);setMarkAnchor(scroller.current?capture(scroller.current):top);setMarkQuote('');setMarkKind('bookmark');setNote('');}}><Bookmark size={16}/>添加书签</button>
            <button className="secondary" aria-pressed={Boolean(chapters[index]?.read_at)}
              onClick={()=>void markChapter(chapter.id,!chapters[index]?.read_at)}>{chapters[index]?.read_at?'标为未读':'标为已读'}</button>
            {index+1<chapters.length && <button className="primary" disabled={busy} onClick={()=>go(1)}>下一章<ArrowRight size={17}/></button>}
          </div>
          {bottomHint&&index+1<chapters.length&&<p className="wheel-next-hint" role="status">再向下滚动一次进入下一章</p>}
        </article>}
      </div>
      {ttsActive&&<AudiobookBar
        paused={ttsPaused} loading={ttsLoading} paragraph={ttsParagraph} totalParagraphs={shown?.length??0}
        canPrev={ttsNeighbors.prev!==null} canNext={ttsNeighbors.next!==null}
        note={ttsNote} rate={ttsSettings.rate} sleepOption={sleepOption} sleepRemaining={sleepRemaining}
        settingsOpen={panel==='tts'}
        compact={immersive&&ttsCompact}
        onToggleCompact={immersive?()=>setTtsCompact(v=>!v):undefined}
        onTogglePause={togglePauseTts}
        onPrev={()=>{if(ttsNeighbors.prev!==null)startListening(ttsNeighbors.prev);}}
        onNext={()=>{if(ttsNeighbors.next!==null)startListening(ttsNeighbors.next);}}
        onChangeRate={rate=>updateTtsSettings({...ttsSettings,rate})}
        onCycleSleep={()=>updateSleepOption(nextSleepOption(sleepOption))}
        onToggleSettings={()=>togglePanel('tts')}
        onStop={()=>stopTtsPlayback(false)}
      />}
      {panel&&<aside className={'reader-panel panel-'+panel} aria-label={panel==='style'?'阅读设置面板':panel==='toc'?'目录面板':panel==='find'?'搜索面板':panel==='tts'?'听书设置面板':'书签面板'}>
        <div className="panel-head"><h2>{panel==='style'?'阅读设置':panel==='toc'?'章节目录':panel==='find'?'书内搜索':panel==='tts'?'听书设置':'书签和笔记'}</h2><button className="icon" aria-label="关闭侧栏" onClick={()=>setPanel(null)}><X size={18}/></button></div>
        {panel==='tts'&&<TtsSettingsPanel value={ttsSettings} voices={ttsVoices} sleepOption={sleepOption} sleepRemaining={sleepRemaining} onChange={updateTtsSettings} onChangeSleep={updateSleepOption} onTest={testTtsVoice}/>}
        {panel==='style'&&<><label className="check scope"><input type="checkbox" checked={own} onChange={()=>void switchScope()}/>仅对这本书生效</label><StyleControls value={style} change={next=>{if(next.theme!==style.theme)localStorage.removeItem('ui-theme-intent');changeStyle(next);}} reset={()=>{localStorage.removeItem('ui-theme-intent');changeStyle(defaultStyle);}}/></>}
        {panel==='toc'&&<>
          <div className="reader-toc-tools">
            <input type="search" placeholder="搜索章节" aria-label="搜索章节" value={tocQuery} onChange={event=>setTocQuery(event.target.value)}/>
            <TocOrderSelect value={tocOrder} change={changeTocOrder}/>
            <button className="secondary locate-chapter" onClick={locateChapter}><LocateFixed size={15}/>定位当前章</button>
          </div>
          <div className={virtualToc?'reader-toc virtual-toc':'reader-toc'} ref={tocList}
            onScroll={event=>{if(virtualToc)setTocScroll(event.currentTarget.scrollTop);}}
            onKeyDown={event=>{
              if(!virtualToc||!(event.target instanceof HTMLButtonElement))return;
              const offset=Number(event.target.dataset.tocIndex);
              const target=event.key==='Home'?0:event.key==='End'?tocRows.length-1:event.key==='ArrowDown'?offset+1:event.key==='ArrowUp'?offset-1:null;
              if(target===null)return;
              event.preventDefault();
              event.stopPropagation();
              const next=Math.max(0,Math.min(tocRows.length-1,target)),list=event.currentTarget;
              const rowTop=next*tocRowHeight;
              if(rowTop<list.scrollTop)list.scrollTop=rowTop;
              else if(rowTop+tocRowHeight>list.scrollTop+list.clientHeight)list.scrollTop=rowTop+tocRowHeight-list.clientHeight;
              const button=list.querySelector<HTMLButtonElement>(`[data-toc-index="${next}"]`);
              if(button)button.focus({preventScroll:true});
              else tocFocus.current=next;
              setTocScroll(list.scrollTop);
            }}>
            {virtualToc&&<div aria-hidden="true" style={{height:tocStart*tocRowHeight}}/>}
            {tocRows.slice(tocStart,tocEnd).map((item,offset)=>
            <button key={item.id} data-toc-index={tocStart+offset} style={virtualToc?{height:tocRowHeight}:undefined} className={item.id===active?'selected':''} aria-current={item.id===active?'true':undefined} onClick={()=>void open(item.id)} onContextMenu={event=>{event.preventDefault();setContext({x:event.clientX,y:event.clientY,chapter:item});}}>
              <span className="reader-toc-title" title={displayChinese(item.title,style.script)}>{displayChinese(item.title,style.script)}{item.read_at&&<small className="toc-read">已读</small>}</span>
              <small className="chapter-word-count" title={item.word_count===null?'下载后统计字数':'正文字数（不含空白）'}>{item.word_count===null?'—':item.word_count+'字'}</small>
              <span className="chapter-cache" role="img" aria-label={item.state==='ready'?'已下载':'未下载'} title={item.state==='ready'?'已下载，可离线阅读':item.state==='failed'?'下载失败，点击章节重试':'未下载，打开章节时下载'}>
                {item.state==='ready'?<CircleCheck size={16} aria-hidden="true"/>:<Circle size={16} aria-hidden="true"/>}
              </span>
            </button>)}
            {virtualToc&&<div aria-hidden="true" style={{height:(tocRows.length-tocEnd)*tocRowHeight}}/>}
          </div>
          <div className="toc-resizer" role="separator" aria-label="调整目录宽度" aria-orientation="vertical" aria-valuemin={240} aria-valuemax={520} aria-valuenow={tocWidth} tabIndex={0}
            onPointerDown={event=>{
              if(event.button!==0)return;
              tocDrag.current={x:event.clientX,width:tocWidth};
              event.currentTarget.setPointerCapture(event.pointerId);event.preventDefault();
            }}
            onPointerMove={event=>{if(tocDrag.current)resizeToc(tocDrag.current.width+event.clientX-tocDrag.current.x);}}
            onPointerUp={()=>{tocDrag.current=null;}} onLostPointerCapture={()=>{tocDrag.current=null;}}
            onKeyDown={event=>{
              const target=event.key==='Home'?240:event.key==='End'?520:event.key==='ArrowLeft'?tocWidth-20:event.key==='ArrowRight'?tocWidth+20:null;
              if(target!==null){event.preventDefault();resizeToc(target);}
            }}/>
        </>}
        {panel==='find'&&<>
          <form className="inline" onSubmit={event=>{event.preventDefault();void search();}}><input ref={findInput} type="search" placeholder="输入关键词" aria-label="书内关键词" value={query} onChange={event=>setQuery(event.target.value)}/><button className="icon" aria-label="执行搜索"><Search size={17}/></button></form>
          {highlightTerm&&<div className="reader-find-nav"><span aria-live="polite">本章 {occurrences.length?highlightIndex+1:0} / {occurrences.length} 处</span>
            <button className="secondary" disabled={!occurrences.length} onClick={()=>nextHit(-1)}>上一处</button><button className="secondary" disabled={!occurrences.length} onClick={()=>nextHit(1)}>下一处</button>
            <button className="plain" onClick={()=>setHighlightTerm('')}>清除高亮</button></div>}
          {matches?.length===0&&<p className="muted">在已保存的正文中没有找到结果。</p>}
          <div className="results">{matches?.map((item,i)=><button key={i} onClick={()=>{highlightTarget.current=item;void open(item.chapterId,{paragraph:item.paragraph,offset:item.offset,percent:1});}}><b>{displayChinese(item.title,style.script)}</b><small>{displayChinese(item.text,style.script)}</small></button>)}</div></>}
        {panel==='marks'&&<>
          <div className="marks-toolbar">
            <button className="secondary" disabled={!chapter?.paragraphs} onClick={()=>{setAutoScroll(false);setMarkAnchor(scroller.current?capture(scroller.current):top);setMarkQuote('');setMarkKind('bookmark');setNote('');}}><Bookmark size={15}/>添加书签</button>
            <div className="marks-export-actions">
              <button type="button" className="secondary" disabled={!marks.length} title="复制全部笔记为 Markdown" onClick={()=>void copyMarksMarkdown()}><Copy size={14}/>复制全部 Markdown</button>
              <button type="button" className="secondary" disabled={!marks.length} title="导出全部笔记为 Markdown 文件" onClick={()=>void exportMarksFile()}><Download size={14}/>导出 Markdown</button>
            </div>
          </div>
          {!!marks.length&&<div className="marks-filter" role="group" aria-label="筛选笔记类型">
            {([['all','全部'],['highlight','划线'],['bookmark','书签']] as const).map(([id,label])=>
              <button key={id} type="button" className={marksFilter===id?'active':''} aria-pressed={marksFilter===id} onClick={()=>setMarksFilter(id)}>{label}</button>
            )}
          </div>}
          {!marks.length&&<Empty title="还没有书签" description="把当前段落保存下来，或划选正文添加高亮笔记。"/>}
          {!!marks.length&&!filteredMarks.length&&<Empty title="当前筛选下暂无记录" description="切换上方筛选查看其他划线或书签。"/>}
          <div className="results marks-list">{filteredMarks.map(item=><article className={'mark-card mark-kind-'+item.kind} key={item.id}>
            <button type="button" className="mark-card-head" onClick={()=>{setPanel(null);void open(item.chapter_id,{paragraph:item.paragraph,offset:0,percent:1});}}>
              <b>{displayChinese(item.title,style.script)}</b>
              <small>{item.kind==='highlight'?'划线':'书签'}</small>
            </button>
            {item.quote&&<button type="button" className={'mark-quote hl-border-'+(item.kind==='highlight'?item.color:'bookmark')} onClick={()=>{setPanel(null);void open(item.chapter_id,{paragraph:item.paragraph,offset:0,percent:1});}}>
              {displayChinese(item.quote,style.script)}
            </button>}
            {editingMarkId===item.id?<div className="mark-edit-box">
              {item.kind==='highlight'&&<div className="mark-color-dots" role="group" aria-label="选择划线颜色">
                {MARK_COLORS.map(c=><button key={c.id} type="button" className={'hl-dot hl-dot-'+c.id+(editingMarkColor===c.id?' active':'')} aria-label={'切换为'+c.label} aria-pressed={editingMarkColor===c.id} onClick={()=>setEditingMarkColor(c.id)}/>)}
              </div>}
              <textarea rows={3} aria-label="编辑笔记内容" value={editingMarkNote} onChange={event=>setEditingMarkNote(event.target.value)}/>
              <div className="mark-edit-actions">
                <button type="button" className="primary" onClick={()=>void saveMarkEdit(item)}><Check size={14}/>保存</button>
                <button type="button" className="plain" onClick={()=>setEditingMarkId(null)}>取消</button>
              </div>
            </div>:<>
              {item.note&&<p className="mark-note">{item.note}</p>}
              <div className="mark-actions">
                <div className="mark-color-dots">
                  {item.kind==='highlight'&&MARK_COLORS.map(c=><button key={c.id} type="button" className={'hl-dot hl-dot-'+c.id+(item.color===c.id?' active':'')} aria-label={'改为'+c.label} title={'改为'+c.label} aria-pressed={item.color===c.id} onClick={()=>void changeMarkColor(item,c.id)}/>)}
                </div>
                <div className="mark-action-btns">
                  {item.quote&&<button type="button" className="icon" aria-label="复制摘录" title="复制摘录" onClick={()=>void api.copyText(displayChinese(item.quote,style.script)).then(()=>report('已复制摘录')).catch(error=>report(errorText(error)))}><Copy size={14}/></button>}
                  <button type="button" className="icon" aria-label="编辑笔记" title="编辑笔记" onClick={()=>{setEditingMarkId(item.id);setEditingMarkNote(item.note);setEditingMarkColor(item.color);}}><Pencil size={14}/></button>
                  <button type="button" className="icon" aria-label="跳转到正文" title="跳转到正文" onClick={()=>{setPanel(null);void open(item.chapter_id,{paragraph:item.paragraph,offset:0,percent:1});}}><LocateFixed size={14}/></button>
                  <button type="button" className="icon" aria-label="删除书签" title="删除" onClick={()=>{if(editingMarkId===item.id)setEditingMarkId(null);void api.deleteMark(bookId,item.id).then(setMarks).catch(error=>report(errorText(error)));}}><X size={15}/></button>
                </div>
              </div>
            </>}
          </article>)}</div></>}
      </aside>}
    </div>
    <footer className="reader-bottom">
      <button className="reader-action" disabled={index<1||busy} onClick={()=>go(-1)}><ChevronLeft size={18}/>上一章</button>
      <div className="reading-progress">
        <button type="button" className="progress-mode-toggle" title="点击切换「本章进度」或「全书章节」拖动"
          onClick={()=>{setScrubChapterIndex(null);setProgressMode(mode=>mode==='chapter'?'book':'chapter');}}>
          {progressMode==='chapter'?`目录 ${index>=0?index+1:0} / ${chapters.length}`:'全书进度'}
        </button>
        {progressMode==='chapter'?<>
          <input type="range" aria-label="本章进度" min={0} max={100} value={percent} onChange={event=>{const el=scroller.current;if(el)el.scrollTop=(el.scrollHeight-el.clientHeight)*Number(event.target.value)/100;}}/>
          <small>{percent}%</small>
        </>:<>
          <div className="book-scrub-wrap">
            {scrubChapterIndex!==null&&chapters[scrubChapterIndex]&&<div className="book-scrub-tooltip" role="status" aria-live="polite"
              style={{'--scrub-pct':`${Math.max(8,Math.min(92,scrubPercent))}%`} as CSSProperties}>
              <b>{displayChinese(chapters[scrubChapterIndex].title,style.script)}</b>
              <small>第 {scrubChapterIndex+1} / {chapters.length} 章 · {scrubPercent}% · 按 Esc 取消</small>
            </div>}
            <input type="range" aria-label="全书章节进度" min={0} max={Math.max(0,chapters.length-1)} value={activeScrubIndex}
              disabled={chapters.length<=1||busy}
              onPointerDown={()=>{scrubCancelled.current=false;}}
              onChange={event=>{scrubCancelled.current=false;setScrubChapterIndex(Number(event.target.value));}}
              onPointerUp={commitBookScrub}
              onKeyDown={event=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();scrubCancelled.current=true;setScrubChapterIndex(null);}}}
              onKeyUp={event=>{if(event.key==='Escape')return;if(['Enter','ArrowLeft','ArrowRight','Home','End'].includes(event.key))commitBookScrub();}}
              onBlur={()=>{if(!scrubCancelled.current&&scrubChapterIndex!==null)commitBookScrub();else setScrubChapterIndex(null);}}
            />
          </div>
          <small className="book-scrub-label" title={chapters[activeScrubIndex]?.title}>
            {activeScrubIndex+1}/{chapters.length}
          </small>
        </>}
      </div>
      <button className="reader-action" disabled={index<0||index+1>=chapters.length||busy} onClick={()=>go(1)}>下一章<ChevronRight size={18}/></button>
    </footer>
    {selectionMenu&&<div className="selection-popover" role="toolbar" aria-label="划词操作" style={{left:selectionMenu.x,top:selectionMenu.y}} onMouseDown={event=>event.preventDefault()}>
      <div className="selection-hl-colors" role="group" aria-label="快捷划线颜色">
        {MARK_COLORS.map(c=><button key={c.id} type="button" className={'hl-dot hl-dot-'+c.id} aria-label={'划线（'+c.label+'）'} title={'使用'+c.label+'划线'} onClick={()=>void quickHighlight(selectionMenu.paragraph,selectionMenu.quote,c.id)}/>)}
      </div>
      <button type="button" onClick={()=>{void api.copyText(selectionMenu.quote).then(()=>report('已复制选中文字')).catch(error=>report(errorText(error)));setSelectionMenu(null);window.getSelection()?.removeAllRanges();}}><Copy size={13}/>复制</button>
      <button type="button" onClick={()=>{setAutoScroll(false);setMarkAnchor({paragraph:selectionMenu.paragraph,offset:0,percent:stableAnchor.current.percent});setMarkQuote(selectionMenu.quote);setMarkKind('highlight');setNote('');setSelectionMenu(null);window.getSelection()?.removeAllRanges();}}><Bookmark size={13}/>划线笔记</button>
      <button type="button" onClick={()=>{const term=selectionMenu.quote.slice(0,40);setQuery(term);setPanel('find');setSelectionMenu(null);window.getSelection()?.removeAllRanges();void search(term);}}><Search size={13}/>书内搜</button>
      <button type="button" onClick={()=>{startListening(selectionMenu.paragraph);setSelectionMenu(null);window.getSelection()?.removeAllRanges();}}><Volume2 size={13}/>此处听</button>
    </div>}
    {context&&<ContextMenu x={context.x} y={context.y} actions={contextActions} close={()=>setContext(null)}/>}
    {markAnchor&&<Dialog title="添加书签" close={()=>{setMarkAnchor(null);setMarkQuote('');}}>
      <p className="muted">{markQuote||chapter?.paragraphs?.[markAnchor.paragraph]}</p>
      {markKind==='highlight'&&<div className="mark-dialog-colors" role="group" aria-label="选择划线样式">
        <span>划线颜色</span>
        <div className="mark-color-dots">
          {MARK_COLORS.map(c=><button key={c.id} type="button" className={'hl-dot hl-dot-'+c.id+(markColor===c.id?' active':'')} aria-label={c.label} title={c.label} aria-pressed={markColor===c.id} onClick={()=>setMarkColor(c.id)}/>)}
        </div>
      </div>}
      <label className="stack">笔记（可选）<textarea value={note} rows={3} onChange={event=>setNote(event.target.value)}/></label>
      <div className="dialog-actions"><button className="primary" onClick={()=>void addMark()}>保存书签</button></div>
    </Dialog>}
  </section>
  {background&&ttsActive&&<MiniAudiobookBar
    bookTitle={detail?.book.title??'正在听书'}
    chapterTitle={displayChinese(chapter?.title??'',style.script)}
    paused={ttsPaused} loading={ttsLoading} paragraph={ttsParagraph} totalParagraphs={shown?.length??0}
    canPrev={ttsNeighbors.prev!==null} canNext={ttsNeighbors.next!==null}
    rate={ttsSettings.rate} sleepOption={sleepOption} sleepRemaining={sleepRemaining}
    onTogglePause={togglePauseTts}
    onPrev={()=>{if(ttsNeighbors.prev!==null)startListening(ttsNeighbors.prev);}}
    onNext={()=>{if(ttsNeighbors.next!==null)startListening(ttsNeighbors.next);}}
    onChangeRate={rate=>updateTtsSettings({...ttsSettings,rate})}
    onCycleSleep={()=>updateSleepOption(nextSleepOption(sleepOption))}
    onReturn={()=>selectTab(bookId)}
    onStop={()=>stopTtsPlayback(false)}
  />}
  </>;
}

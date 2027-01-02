import type { ReadingScript } from '../shared/chinese.mjs';

export type SourceTest = {when:number;title:string;ok:boolean;inconclusive?:boolean;stages:{stage:string;ok:boolean;detail:string}[]};
export type SourceHealth={attempts:number;successes:number;consecutiveFailures:number;averageMs:number;lastAttempt:number;lastSuccess:number|null};
export type SourceItem = {id:string;name:string;url:string;group:string;enabled:boolean;builtin:boolean;searchable:boolean;adapted:boolean;scripted:boolean;warning:string;unusableReason:string;checked:SourceTest|null;health:SourceHealth|null};
export type SourceResult = {title:string;author:string;kind:string;lastChapter:string;description?:string;coverUrl?:string;url:string;request?:string;sourceId:string;sourceName:string};
export type SearchSourceResult = {id:string;name:string;error:string;books:SourceResult[];state?:'queued'|'searching'|'done'|'failed'|'stopped';elapsedMs?:number;health?:SourceHealth};
export type OnlineSearchUpdate = {requestId:string}&({type:'start';sources:SearchSourceResult[]}|{type:'source';result:SearchSourceResult}|{type:'done';cancelled:boolean});
export type WebSearchResult = {title:string;snippet:string;url:string;host:string};
export type SourceChange = {changed:number;blocked:number;items:SourceItem[]};
export type SourceImport = {added:number;updated:number;skipped:number;limited:number;disabled:number;errors:string[];items:SourceItem[]};
export type Collection = {id:string;name:string;bookIds:string[]};
export type PickedBatch = {kind:'batch';token:string;names:string[]};
export type Theme = 'paper' | 'white' | 'green' | 'night' | 'custom';
export type Font = 'song' | 'hei' | 'kai' | 'system' | 'custom';
export type Style = {
  font:Font; fontData:string; fontName:string;
  size:number; line:number; gap:number; indent:boolean; width:number;
  titleSize:number; titleTop:number; titleAlign:'left'|'center'|'right'; topSize:number;
  letterSpacing:number; metadataVisible:boolean;
  theme:Theme; backgroundImage:string; backgroundFit:'cover'|'contain'|'tile'; backgroundOpacity:number; backgroundTone:'light'|'dark';
  mode:'scroll'|'page'; script:ReadingScript; scrollSpeed:number; autoScrollNextChapter:boolean; preloadCount:number; cleanupRules:string;
};
export type TtsEngine = 'edge' | 'system' | 'custom';
export type TtsCustomFormat = 'openai' | 'generic-post' | 'generic-get';
export type TtsVoice = { id: string; name: string; locale: string };
export type TtsSettings = {
  engine: TtsEngine;
  edgeVoice: string;
  systemVoice: string;
  rate: number;
  volume: number;
  autoNextChapter: boolean;
  speakChapterTitle: boolean;
  autoFallback: boolean;
  preventSleep: boolean;
  pronunciationRules: string;
  customUrl: string;
  customFormat: TtsCustomFormat;
  customApiKey: string;
  customModel: string;
  customVoice: string;
  customHeaders: string;
  customBody: string;
};
export type TtsAudio = { bytes: Uint8Array; mimeType: string };
export type Anchor = { paragraph: number; offset: number; percent: number };
export type Position = Anchor & { chapter_id: string; updated: number };
export type Book = { id: string; title: string; author: string; categories: string; description: string; shelved: number; has_cover: number; new_chapters?: number; first_new_chapter_id?: string | null; synopsis_placeholder:boolean; catalog_incomplete:boolean; source: 'txt' | 'epub' | 'sample' | 'web'; url: string; created: number; updated: number; state: 'reading' | 'later' | 'finished'; pinned: number; chapter_id: string | null; paragraph: number | null; percent: number | null; current_title: string | null; current_ordinal: number | null; last_read: number | null; total: number; saved: number; read_count: number; bytes: number; seconds: number };
export type TocOrder = 'asc' | 'desc';
export type Chapter = { id: string; ordinal: number; title: string; url: string; state: 'ready' | 'available' | 'failed'; error: string; read_at: number | null; word_count: number | null; updated_at: string };
export type Detail = { book: Book; sourceId:string|null; chapters: Chapter[]; position: Position | null; editions: { url: string; label: string }[] };
export type EditionComparison = {
  token:string;currentUrl:string;targetUrl:string;blocker:string;
  matched:{from:string;to:string}[];added:string[];unmatched:{title:string;reasons:string[]}[];
  progress:{title:string;targetTitle:string|null;ordinal:number|null;paragraph:number;offset:number}|null;
};
export type ReadChapter = { id: string; title: string; paragraphs: string[] | null; state: Chapter['state']; word_count: number | null; updated_at: string };
export type Preview = { token: string; title: string; author: string; source: Book['source']; url: string; description: string; warning: string; chapters: string[]; sample: string[]; generatedSource: {name:string;searchable:boolean}|null };
export type OnlineBook = { title: string; author: string; category: string; url: string };
export type MarkColor = 'amber' | 'mint' | 'rose' | 'underline';
export type MarkKind = 'bookmark' | 'highlight';
export type Mark = { id: string; chapter_id: string; paragraph: number; title: string; quote: string; note: string; color: MarkColor; kind: MarkKind; created?: number };
export type Match = { chapterId: string; title: string; paragraph: number; offset: number; text: string };
export type JobAction = 'pause' | 'resume' | 'retry' | 'clear';
export type Job = { chapter_id: string; book_id: string; book_title: string; title: string; state: 'running' | 'queued' | 'paused' | 'failed' | 'done'; error: string };
type SavedStyle = { style: Style; own: boolean };
type BookEdit = Partial<Pick<Book,'title' | 'author' | 'categories' | 'description' | 'state' | 'pinned'>>;
type SavedBook = { id: string; added: number; existing: boolean };

export type AutomaticBackup={id:string;created:number;reason:'upgrade'|'restore';fromVersion:string|null;toVersion:string;size:number};
interface ReaderApi {
  onBeforeClose(callback:()=>Promise<void>):()=>void;
  books(includeOffShelf?:boolean): Promise<Book[]>;
  sources():Promise<SourceItem[]>;
  sourceDefinition(id:string):Promise<object>;
  saveSources(text:string,id:string|null):Promise<SourceImport>;
  importSources():Promise<SourceImport|null>;
  importSourceLink(url:string,filter:string):Promise<SourceImport>;
  searchWeb(keyword:string):Promise<WebSearchResult[]>;
  savePreviewSource(token:string):Promise<SourceItem>;
  exportSources(id?:string):Promise<string|null>;
  sourceEnabled(id:string,enabled:boolean):Promise<SourceItem[]>;
  setSourcesEnabled(ids:string[],enabled:boolean):Promise<SourceChange>;
  disableUnusableSources():Promise<SourceChange>;
  deleteSources(ids:string[]):Promise<SourceChange>;
  restoreBuiltinSource():Promise<SourceItem[]>;
  testSource(id:string,key:string):Promise<SourceTest>;
  searchOnline(keyword:string,page:number,id?:string):Promise<SearchSourceResult[]>;
  startOnlineSearch(requestId:string,keyword:string,page:number,id?:string,ids?:string[]):Promise<void>;
  cancelOnlineSearch(requestId:string):Promise<void>;
  onOnlineSearch(callback:(update:OnlineSearchUpdate)=>void):()=>void;
  previewSource(result:SourceResult,requestId?:string):Promise<Preview>;
  cancelSourcePreview(requestId:string):Promise<void>;
  collections(): Promise<Collection[]>;
  saveCollection(id:string|null,name:string):Promise<Collection[]>;
  deleteCollection(id:string):Promise<Collection[]>;
  setBookCollections(book:string,ids:string[]):Promise<Collection[]>;
  workspaceTabs(): Promise<string[]>;
  saveWorkspaceTabs(ids:string[]): Promise<void>;
  setRead(book:string,chapter:string,isRead:boolean): Promise<number|null>;
  discover(kind:'latest'|'complete'): Promise<OnlineBook[]>;
  autoCheck(): Promise<boolean>;
  setAutoCheck(enabled:boolean): Promise<number>;
  detail(id: string): Promise<Detail>;
  setShelfMembership(id:string,shelved:boolean):Promise<void>;
  deleteBook(id:string):Promise<boolean>;
  sample(): Promise<SavedBook>;
  updateBook(id: string, changes: BookEdit, cover?:Uint8Array): Promise<Detail>;
  bookCover(id:string): Promise<string>;
  fillBookMetadata(id:string): Promise<boolean>;
  choose(): Promise<{kind:'single';preview:Preview} | PickedBatch | null>;
  chooseFolder(): Promise<PickedBatch|null>;
  importPicked(token:string,index:number):Promise<SavedBook>;
  releaseBatch(token:string):Promise<void>;
  importFile(name:string,data:Uint8Array):Promise<SavedBook>;
  previewFile(name: string, data: Uint8Array): Promise<Preview>;
  previewWeb(url: string,requestId?:string): Promise<Preview>;
  commit(token: string, start: number, end: number, title: string, author: string): Promise<SavedBook>;
  openPreview(token:string,title:string,author:string):Promise<SavedBook>;
  chapter(id: string, download: boolean): Promise<ReadChapter>;
  preload(book:string,chapter:string,count:number):Promise<void>;
  enqueue(book: string, ids?: string[]): Promise<Job[]>;
  jobs(): Promise<Job[]>;
  jobAction(action: JobAction, book?: string): Promise<Job[]>;
  refresh(book: string): Promise<number>;
  addEdition(book: string, url: string): Promise<Detail>;
  previewEdition(book: string, target: string|SourceResult): Promise<EditionComparison>;
  switchEdition(book: string, token: string): Promise<Detail>;
  clearDownloads(book: string): Promise<number>;
  progress(book: string, chapter: string, anchor: Anchor): Promise<void>;
  style(book?: string | null): Promise<SavedStyle>;
  saveStyle(book: string | null, style: Style | null): Promise<SavedStyle>;
  ttsSettings(): Promise<TtsSettings>;
  saveTtsSettings(settings: TtsSettings): Promise<TtsSettings>;
  ttsVoices(): Promise<TtsVoice[]>;
  ttsSynthesize(text: string, override?: Partial<TtsSettings>, requestId?: string): Promise<TtsAudio>;
  ttsCancel(requestId?: string): Promise<void>;
  ttsPowerSave(active: boolean): Promise<boolean>;
  search(book: string, term: string): Promise<Match[]>;
  marks(book: string): Promise<Mark[]>;
  addMark(book: string, chapter: string, paragraph: number, note: string, quote?: string, color?: MarkColor, kind?: MarkKind): Promise<Mark[]>;
  updateMark(book: string, mark: string, changes: { note?: string; color?: MarkColor }): Promise<Mark[]>;
  exportMarks(book: string): Promise<string | null>;
  copyText(text:string):Promise<void>;
  deleteMark(book: string, mark: string): Promise<Mark[]>;
  readTime(book: string, seconds: number): Promise<void>;
  backup(): Promise<string | null>;
  restore(): Promise<boolean>;
  automaticBackups():Promise<AutomaticBackup[]>;
  openAutomaticBackups():Promise<string>;
  restoreAutomaticBackup(id:string):Promise<boolean>;
  exportBook(book: string, format: 'txt' | 'epub'): Promise<string | null>;
  openLink(url: string): Promise<void>;
  fullscreen(target?: boolean): Promise<boolean>;
  dataLocation(): Promise<string>;
  openDataLocation(): Promise<string>;
}
declare global { interface Window { readerApi: ReaderApi } }

export const api = window.readerApi;
export const defaultStyle:Style = {
  font:'song', fontData:'', fontName:'',
  size:20, line:1.85, gap:0.8, indent:true, width:740,
  titleSize:32.4, titleTop:48, titleAlign:'left', topSize:15,
  letterSpacing:0, metadataVisible:true,
  theme:'paper', backgroundImage:'', backgroundFit:'cover', backgroundOpacity:0.72, backgroundTone:'light',
  mode:'scroll', script:'original', scrollSpeed:32, autoScrollNextChapter:false, preloadCount:2, cleanupRules:''
};
export const defaultTtsSettings: TtsSettings = {
  engine: 'edge',
  edgeVoice: 'zh-CN-XiaoxiaoNeural',
  systemVoice: '',
  rate: 1,
  volume: 1,
  autoNextChapter: true,
  speakChapterTitle: true,
  autoFallback: true,
  preventSleep: true,
  pronunciationRules: '',
  customUrl: '',
  customFormat: 'openai',
  customApiKey: '',
  customModel: 'tts-1',
  customVoice: 'alloy',
  customHeaders: '',
  customBody: '{\n  "model": "{{model}}",\n  "input": {{text}},\n  "voice": "{{voice}}",\n  "speed": {{rate}}\n}'
};
export const sourceLabel = { sample:'示例短篇', txt:'本地 TXT', epub:'本地 EPUB', web:'网页书源' };
export const errorText = (error: unknown) => String(error instanceof Error ? error.message : error).replace(/^Error invoking remote method '[^']+': (?:Error: )?/u,'');

const { DatabaseSync } = require('node:sqlite');
const { randomUUID } = require('node:crypto');
const { normalize } = require('./text.cjs');
const { isSudu } = require('./sources.cjs');
const { suduDescriptionPlaceholder } = require('./book-metadata.cjs');
const { displayChinese,mapOffset } = require('../shared/chinese.mjs');
const { sameWork } = require('../shared/search.mjs');
const { countWords,wordCount,updateTime } = require('./chapter-metadata.cjs');
const { ttsDefaults, validTtsSettings } = require('./tts.cjs');

const defaults = Object.freeze({
  font:'song', fontData:'', fontName:'',
  size:20, line:1.85, gap:0.8, indent:true, width:740,
  titleSize:32.4, titleTop:48, titleAlign:'left', topSize:15,
  letterSpacing:0, metadataVisible:true,
  theme:'paper', backgroundImage:'', backgroundFit:'cover', backgroundOpacity:0.72, backgroundTone:'light',
  mode:'scroll', script:'original', scrollSpeed:32, autoScrollNextChapter:false, preloadCount:2, cleanupRules:''
});
const themes = ['paper', 'white', 'green', 'night', 'custom'];
const fonts = ['song', 'hei', 'kai', 'system', 'custom'];
const markColors = ['amber', 'mint', 'rose', 'underline'];
const markKinds = ['bookmark', 'highlight'];
function validMarkColor(value) { return markColors.includes(value) ? value : 'amber'; }
function validMarkKind(value) { return markKinds.includes(value) ? value : 'bookmark'; }
const backupTableVersions={chapter_reads:2,collections:3,collection_books:3};
const tabs = {
  books: ['id','origin','title','author','categories','description','source','url','created','updated','state','pinned'],
  chapters: ['id','book_id','origin','ordinal','title','url','body','state','error','word_count','updated_at'],
  editions: ['book_id','url','label'],
  progress: ['book_id','chapter_id','paragraph','offset','percent','updated'],
  settings: ['key','value'],
  marks: ['id','book_id','chapter_id','paragraph','quote','note','created','color','kind'],
  jobs: ['chapter_id','state','error'],
  reading: ['book_id','seconds'],
  chapter_reads: ['chapter_id','read_at'],
  collections: ['id','name','name_key'],
  collection_books: ['collection_id','book_id']
};

function validStyle(value = {}) {
  const result = { ...defaults };
  if (themes.includes(value.theme)) result.theme = value.theme;
  if (typeof value.backgroundImage === 'string' && value.backgroundImage.length <= 7 * 1024 * 1024 &&
      /^data:image\/(?:png|jpeg|gif|webp);base64,[a-z0-9+/]+=*$/iu.test(value.backgroundImage)) result.backgroundImage = value.backgroundImage;
  if (result.theme === 'custom' && !result.backgroundImage) result.theme = 'paper';
  if (fonts.includes(value.font)) result.font = value.font;
  if(typeof value.fontData==='string'&&value.fontData.length<=28*1024*1024&&/^data:font\/(?:ttf|otf|woff2?);base64,[a-z0-9+/]+=*$/iu.test(value.fontData)) {
    const signature=Buffer.from(value.fontData.split(',')[1],'base64').subarray(0,4);
    if(signature.equals(Buffer.from([0,1,0,0]))||['OTTO','wOFF','wOF2'].includes(signature.toString('ascii'))) {
      result.fontData=value.fontData;
      result.fontName=String(value.fontName??'自定义字体').slice(0,120);
    }
  }
  if(result.font==='custom'&&!result.fontData)result.font='song';
  if(['left','center','right'].includes(value.titleAlign))result.titleAlign=value.titleAlign;
  if(['cover','contain','tile'].includes(value.backgroundFit))result.backgroundFit=value.backgroundFit;
  if(['light','dark'].includes(value.backgroundTone))result.backgroundTone=value.backgroundTone;
  if(typeof value.metadataVisible==='boolean')result.metadataVisible=value.metadataVisible;
  if (value.mode === 'page') result.mode = 'page';
  if (['simplified','traditional'].includes(value.script)) result.script = value.script;
  if (typeof value.indent === 'boolean') result.indent = value.indent;
  if (typeof value.autoScrollNextChapter === 'boolean') result.autoScrollNextChapter = value.autoScrollNextChapter;
  if (typeof value.cleanupRules === 'string') result.cleanupRules = value.cleanupRules.slice(0, 8000);
  if (Number.isFinite(value.preloadCount)) result.preloadCount=Math.max(0,Math.min(3,Math.floor(value.preloadCount)));
  for (const [key,min,max] of [['size',14,36],['line',1.3,2.7],['gap',0,2],['width',420,1100],['scrollSpeed',12,120],['titleSize',18,64],['titleTop',0,160],['topSize',12,28],['letterSpacing',0,5],['backgroundOpacity',0,1]]) {
    if (Number.isFinite(value[key])) result[key] = Math.max(min, Math.min(max, value[key]));
  }
  return result;
}

class Library {
  constructor(path) {
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000');
    this.db.exec(
      'CREATE TABLE IF NOT EXISTS books(id TEXT PRIMARY KEY NOT NULL, origin TEXT NOT NULL UNIQUE, title TEXT NOT NULL, author TEXT NOT NULL, categories TEXT NOT NULL, description TEXT NOT NULL, source TEXT NOT NULL, url TEXT NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL, state TEXT NOT NULL DEFAULT \'reading\', pinned INTEGER NOT NULL DEFAULT 0);' +
      'CREATE TABLE IF NOT EXISTS chapters(id TEXT PRIMARY KEY NOT NULL, book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE, origin TEXT NOT NULL, ordinal INTEGER NOT NULL, title TEXT NOT NULL, url TEXT NOT NULL, body TEXT, state TEXT NOT NULL, error TEXT NOT NULL DEFAULT \'\', UNIQUE(book_id, origin));' +
      'CREATE INDEX IF NOT EXISTS chapter_order ON chapters(book_id, ordinal);' +
      'CREATE TABLE IF NOT EXISTS editions(book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE, url TEXT NOT NULL, label TEXT NOT NULL, PRIMARY KEY(book_id,url));' +
      'CREATE TABLE IF NOT EXISTS progress(book_id TEXT PRIMARY KEY NOT NULL REFERENCES books(id) ON DELETE CASCADE, chapter_id TEXT NOT NULL REFERENCES chapters(id) ON DELETE CASCADE, paragraph INTEGER NOT NULL, offset INTEGER NOT NULL, percent REAL NOT NULL, updated INTEGER NOT NULL);' +
      'CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY NOT NULL,value TEXT NOT NULL);' +
      'CREATE TABLE IF NOT EXISTS marks(id TEXT PRIMARY KEY NOT NULL,book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,chapter_id TEXT NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,paragraph INTEGER NOT NULL,quote TEXT NOT NULL,note TEXT NOT NULL,created INTEGER NOT NULL,color TEXT NOT NULL DEFAULT \'amber\',kind TEXT NOT NULL DEFAULT \'bookmark\');' +
      'CREATE TABLE IF NOT EXISTS jobs(chapter_id TEXT PRIMARY KEY NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,state TEXT NOT NULL,error TEXT NOT NULL DEFAULT \'\');' +
      'CREATE TABLE IF NOT EXISTS reading(book_id TEXT PRIMARY KEY NOT NULL REFERENCES books(id) ON DELETE CASCADE,seconds INTEGER NOT NULL);' +
      'CREATE TABLE IF NOT EXISTS chapter_reads(chapter_id TEXT PRIMARY KEY NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,read_at INTEGER NOT NULL);' +
      'CREATE TABLE IF NOT EXISTS collections(id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL, name_key TEXT NOT NULL UNIQUE);' +
      'CREATE TABLE IF NOT EXISTS collection_books(collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,PRIMARY KEY(collection_id,book_id));' +
      'CREATE INDEX IF NOT EXISTS collection_book_lookup ON collection_books(book_id);' +
      "UPDATE jobs SET state='paused' WHERE state='running';"
    );
    const columns=new Set(this.all('PRAGMA table_info(chapters)').map(column=>column.name));
    if(!columns.has('word_count'))this.db.exec('ALTER TABLE chapters ADD COLUMN word_count INTEGER');
    if(!columns.has('updated_at'))this.db.exec("ALTER TABLE chapters ADD COLUMN updated_at TEXT NOT NULL DEFAULT ''");
    const markColumns=new Set(this.all('PRAGMA table_info(marks)').map(column=>column.name));
    if(!markColumns.has('color'))this.db.exec("ALTER TABLE marks ADD COLUMN color TEXT NOT NULL DEFAULT 'amber'");
    if(!markColumns.has('kind'))this.db.exec("ALTER TABLE marks ADD COLUMN kind TEXT NOT NULL DEFAULT 'bookmark'");
    this.backfillChapterCounts();
  }

  get(sql, ...args) { return this.db.prepare(sql).get(...args); }
  all(sql, ...args) { return this.db.prepare(sql).all(...args); }
  run(sql, ...args) { return this.db.prepare(sql).run(...args); }

  transaction(fn) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const output = fn();
      this.db.exec('COMMIT');
      return output;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  add(manifest, {toShelf=true}={}) {
    return this.transaction(() => {
      const existing = this.get("SELECT id,NOT EXISTS(SELECT 1 FROM settings s WHERE s.key='off-shelf:'||books.id) AS shelved FROM books WHERE origin=?", manifest.key);
      if (existing && !toShelf) return {id:existing.id,added:0,existing:true};
      const id = existing?.id || randomUUID();
      const now = Date.now();
      if (!existing) this.run('INSERT INTO books VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
        id, manifest.key, manifest.title, manifest.author, manifest.categories, manifest.description,
        manifest.source, manifest.url, now, now, 'reading', 0);
      if (!toShelf || existing && !existing.shelved) this.setShelfMembership(id,toShelf);
      const sourceKey='source-for-book:'+id;
      const source = manifest.sourceId && manifest.sourceRequest ? {id:manifest.sourceId,request:manifest.sourceRequest} :
        manifest.sourceId || manifest.sourceDefinition;
      if (source && !this.getSetting(sourceKey,null)) this.putSetting(sourceKey,source);
      this.fillBookMetadata(id,manifest);
      if(manifest.completeSuduCatalog)this.putSetting('sudu-catalog-complete:'+id,true);
      const changed = this.addChapters(id, manifest.chapters);
      if (changed) this.run('UPDATE books SET updated=? WHERE id=?', now, id);
      return { id, added: changed, existing: Boolean(existing?.shelved) };
    });
  }

  setShelfMembership(id, shelved) {
    if (typeof shelved !== 'boolean') throw new Error('书架状态无效。');
    if (!this.get('SELECT 1 FROM books WHERE id=?',id)) throw new Error('这本书已不存在。');
    const key='off-shelf:'+id;
    if (shelved) this.run('DELETE FROM settings WHERE key=?',key);
    else this.putSetting(key,true);
  }

  addChapters(book, chapters) {
    const insert = this.db.prepare('INSERT OR IGNORE INTO chapters(id,book_id,origin,ordinal,title,url,body,state) VALUES(?,?,?,?,?,?,?,?)');
    const reorder = this.db.prepare("UPDATE chapters SET ordinal=?,title=?,word_count=CASE WHEN body IS NULL OR word_count IS NULL THEN COALESCE(?,word_count) ELSE word_count END,updated_at=CASE WHEN ?<>'' THEN ? ELSE updated_at END WHERE book_id=? AND origin=?");
    const current = new Set(chapters.map(chapter => chapter.key));
    const removed = this.all('SELECT origin,title FROM chapters WHERE book_id=? ORDER BY ordinal',book).filter(chapter=>!current.has(chapter.origin));
    let changed = 0;
    chapters.forEach((chapter, index) => {
      const body = chapter.paragraphs ? JSON.stringify(chapter.paragraphs) : null;
      changed += Number(insert.run(randomUUID(), book, chapter.key, index, chapter.title, chapter.url || '', body, body ? 'ready' : 'available').changes);
      const updated=updateTime(chapter.updated_at);
      reorder.run(index,chapter.title,chapter.paragraphs?countWords(chapter.paragraphs):wordCount(chapter.word_count),updated,updated,book,chapter.key);
    });
    removed.forEach((chapter,index)=>this.run('UPDATE chapters SET ordinal=? WHERE book_id=? AND origin=?',chapters.length+index,book,chapter.origin));
    return changed;
  }

  backfillChapterCounts() {
    const rows=this.all('SELECT id,body FROM chapters WHERE body IS NOT NULL AND word_count IS NULL');
    const update=this.db.prepare('UPDATE chapters SET word_count=? WHERE id=?');
    for(const row of rows)update.run(countWords(JSON.parse(row.body)),row.id);
  }

  books(includeOffShelf=false) {
    return this.bookSummaries({includeOffShelf});
  }

  bookSummaries({id,includeOffShelf}) {
    const where=id!==undefined?'WHERE b.id=?':includeOffShelf?'':'WHERE hidden.key IS NULL';
    const books=this.all(`SELECT b.*,hidden.key IS NULL AS shelved,
      EXISTS(SELECT 1 FROM settings s WHERE s.key='cover-for-book:'||b.id) AS has_cover,
      EXISTS(SELECT 1 FROM settings s WHERE s.key='sudu-catalog-complete:'||b.id) AS complete_sudu_catalog,
      badge.value AS update_badge,
      p.chapter_id,p.paragraph,p.percent,p.updated AS last_read,current.title AS current_title,current.ordinal AS current_ordinal,
      COUNT(c.id) AS total,COALESCE(SUM(c.state='ready'),0) AS saved,COUNT(cr.chapter_id) AS read_count,
      COALESCE(SUM(CASE WHEN c.body IS NULL THEN 0 ELSE length(CAST(c.body AS BLOB)) END),0) AS bytes,
      COALESCE(r.seconds,0) AS seconds FROM books b
      LEFT JOIN settings hidden ON hidden.key='off-shelf:'||b.id
      LEFT JOIN settings badge ON badge.key='update-badge:'||b.id
      LEFT JOIN progress p ON b.id=p.book_id LEFT JOIN chapters current ON p.chapter_id=current.id
      LEFT JOIN chapters c ON b.id=c.book_id LEFT JOIN chapter_reads cr ON c.id=cr.chapter_id LEFT JOIN reading r ON b.id=r.book_id
      ${where} GROUP BY b.id ORDER BY b.pinned DESC,COALESCE(p.updated,b.created) DESC`,...(id!==undefined?[id]:[]));
    return books.map(book=>{
      let parsedBadge=null;
      if(book.update_badge) { try { parsedBadge=JSON.parse(book.update_badge); } catch { parsedBadge=null; } }
      return {...book,
        new_chapters: Number(parsedBadge?.count) > 0 ? Number(parsedBadge.count) : 0,
        first_new_chapter_id: typeof parsedBadge?.firstChapterId === 'string' ? parsedBadge.firstChapterId : null,
        synopsis_placeholder:isSudu(book.url)&&suduDescriptionPlaceholder(book.description),
        catalog_incomplete:isSudu(book.url)&&book.total>=999&&!book.complete_sudu_catalog
      };
    });
  }

  detail(id) {
    if (typeof id!=='string'||!id) throw new Error('这本书已不存在。');
    const [book]=this.bookSummaries({id});
    if (!book) throw new Error('这本书已不存在。');
    const source=this.getSetting('source-for-book:'+id,null);
    return {
      book,
      sourceId:typeof source==='string'?source:source?.id??null,
      chapters: this.all('SELECT c.id,c.ordinal,c.title,c.url,c.state,c.error,c.word_count,c.updated_at,cr.read_at FROM chapters c LEFT JOIN chapter_reads cr ON c.id=cr.chapter_id WHERE c.book_id=? ORDER BY c.ordinal,c.id', id),
      position: this.get('SELECT * FROM progress WHERE book_id=?', id) || null,
      editions: this.all('SELECT url,label FROM editions WHERE book_id=?', id)
    };
  }

  chapter(id) {
    const row = this.get('SELECT * FROM chapters WHERE id=?', id);
    if (!row) throw new Error('这个章节已不存在。');
    return { id: row.id, title: row.title, paragraphs: row.body ? JSON.parse(row.body) : null, state: row.state, word_count:row.word_count, updated_at:row.updated_at };
  }

  setBody(id, paragraphs, metadata={}) {
    const updated=updateTime(metadata.updated_at);
    this.run("UPDATE chapters SET body=?,word_count=?,updated_at=CASE WHEN ?<>'' THEN ? ELSE updated_at END,state='ready',error='' WHERE id=?", JSON.stringify(paragraphs),countWords(paragraphs),updated,updated,id);
  }

  refresh(id, catalog) {
    return this.transaction(() => {
      const book = this.get('SELECT * FROM books WHERE id=?', id);
      if (!book || book.origin !== catalog.key) throw new Error('书源地址与书架条目不一致。');
      const beforeOrigins = new Set(this.all('SELECT origin FROM chapters WHERE book_id=?', id).map(row => row.origin));
      const added = this.addChapters(id, catalog.chapters);
      this.fillBookMetadata(id,catalog);
      if(catalog.completeSuduCatalog)this.putSetting('sudu-catalog-complete:'+id,true);
      if (added) {
        const now = Date.now();
        this.run('UPDATE books SET updated=? WHERE id=?', now, id);
        const firstNewOrigin = catalog.chapters.find(ch => !beforeOrigins.has(ch.key))?.key;
        const firstNewRow = firstNewOrigin ? this.get('SELECT id FROM chapters WHERE book_id=? AND origin=?', id, firstNewOrigin) : null;
        const prevBadge = this.getSetting('update-badge:' + id, null);
        this.putSetting('update-badge:' + id, {
          count: (Number(prevBadge?.count) || 0) + added,
          firstChapterId: prevBadge?.firstChapterId || firstNewRow?.id || null,
          updated: now
        });
      }
      return added;
    });
  }

  addEdition(bookId, catalog) {
    return this.transaction(() => {
      const book = this.get('SELECT * FROM books WHERE id=?', bookId);
      if (!book || book.source !== 'web') throw new Error('这本书未关联网络书源。');
      if (normalize(book.title) !== normalize(catalog.title)) throw new Error('另一个链接的书名不同，请检查是否为同一本书。');
      if (book.url !== catalog.url) this.run('INSERT OR REPLACE INTO editions VALUES(?,?,?)', bookId, catalog.url, new URL(catalog.url).hostname);
      return this.detail(bookId);
    });
  }

  editionReference(bookId,url) {
    if(!this.get('SELECT 1 FROM editions WHERE book_id=? AND url=?',bookId,url))throw new Error('这个候选书源已不存在。');
    return this.getSetting('edition-sources:'+bookId,{})[url]??null;
  }

  editionPlan(bookId, catalog) {
    const book = this.get('SELECT origin,title,author,source,url FROM books WHERE id=?', bookId);
    if(!book||book.source!=='web')throw new Error('这本书未关联网络书源。');
    if(book.origin===catalog.key||book.url===catalog.url&&!catalog.sourceRequest)throw new Error('这已经是当前使用的书源。');
    if(!sameWork(book,catalog))throw new Error('新书源的书名或作者与当前图书不符。');
    const old = this.all(`SELECT c.id,c.title,c.body IS NOT NULL AS cached,
      EXISTS(SELECT 1 FROM chapter_reads r WHERE r.chapter_id=c.id) AS read,
      EXISTS(SELECT 1 FROM marks m WHERE m.chapter_id=c.id) AS marked
      FROM chapters c WHERE c.book_id=? ORDER BY c.ordinal,c.id`, bookId);
    const match = new Map();
    for (const chapter of old) {
      const key = normalize(chapter.title);
      if (key) match.set(key, match.has(key) ? null : chapter);
    }
    const keys = catalog.chapters.map(chapter=>normalize(chapter.title));
    const frequency = new Map();
    for (const key of keys) frequency.set(key,(frequency.get(key)||0)+1);
    const matches = keys.map(key=>frequency.get(key)===1?match.get(key):undefined);
    const kept = new Set(matches.filter(Boolean).map(chapter=>chapter.id));
    const progress = this.get('SELECT chapter_id,paragraph,offset FROM progress WHERE book_id=?', bookId);
    const from = old.find(chapter=>chapter.id===progress?.chapter_id);
    const target = from?matches.findIndex(chapter=>chapter?.id===from.id):-1;
    const unmatched = old.filter(chapter=>!kept.has(chapter.id)).map(chapter=>{
      const reasons=[];
      if (chapter.id===from?.id) reasons.push('阅读进度');
      if (chapter.cached) reasons.push('离线正文');
      if (chapter.read) reasons.push('已读');
      if (chapter.marked) reasons.push('书签或笔记');
      return {title:chapter.title,reasons};
    });
    const matched=[],added=[];
    catalog.chapters.forEach((chapter,index)=>{
      if (matches[index]) matched.push({from:matches[index].title,to:chapter.title});
      else added.push(chapter.title);
    });
    let blocker='';
    if (unmatched.some(chapter=>chapter.reasons.length)) blocker='新目录无法匹配部分有阅读记录或离线正文的章节。可把新版本单独加入书架。';
    else if (!matched.length) blocker='两个目录没有可靠的同名章节。';
    else if (this.get('SELECT 1 FROM books WHERE origin=? AND id<>?', catalog.key, bookId)) blocker='该版本已作为另一册加入书架。';
    else if (this.get("SELECT 1 FROM jobs j JOIN chapters c ON c.id=j.chapter_id WHERE c.book_id=? AND j.state IN ('queued','running')", bookId)) {
      blocker='请先暂停这本书的下载任务，再预览对照。';
    }
    const comparison={
      currentUrl:book.url,targetUrl:catalog.url,matched,added,unmatched,blocker,
      progress:from?{title:from.title,targetTitle:catalog.chapters[target]?.title??null,
        ordinal:target<0?null:target+1,paragraph:progress.paragraph+1,offset:progress.offset}:null
    };
    return {book,old,matches,kept,comparison};
  }

  switchEdition(bookId, catalog, expected) {
    return this.transaction(() => {
      const {book,old,matches,kept,comparison}=this.editionPlan(bookId,catalog);
      if (comparison.blocker) throw new Error(comparison.blocker);
      if (expected && JSON.stringify(expected)!==JSON.stringify(comparison)) throw new Error('书库在预览后有变化，请重新查看章节对照。');
      old.filter(chapter => !kept.has(chapter.id)).forEach(chapter => this.run('DELETE FROM chapters WHERE id=?', chapter.id));
      catalog.chapters.forEach((chapter, index) => {
        const previous = matches[index];
        if (previous) this.run('UPDATE chapters SET origin=?,ordinal=?,title=?,url=? WHERE id=?',
          chapter.key, index, chapter.title, chapter.url, previous.id);
      });
      this.addChapters(bookId, catalog.chapters);
      this.putSetting('sudu-catalog-complete:'+bookId,Boolean(catalog.completeSuduCatalog));
      if(!catalog.completeSuduCatalog)this.run('DELETE FROM settings WHERE key=?','sudu-catalog-complete:'+bookId);
      this.run('UPDATE books SET origin=?,url=?,updated=? WHERE id=?', catalog.key, catalog.url, Date.now(), bookId);
      const sourceKey='source-for-book:'+bookId;
      const editionKey='edition-sources:'+bookId;
      const references=this.getSetting(editionKey,{});
      delete references[catalog.url];
      references[book.url]=this.getSetting(sourceKey,null);
      this.putSetting(editionKey,references);
      const source = catalog.sourceId && catalog.sourceRequest ? {id:catalog.sourceId,request:catalog.sourceRequest} :
        catalog.sourceId || catalog.sourceDefinition;
      if (source) this.putSetting(sourceKey,source);
      else this.run('DELETE FROM settings WHERE key=?',sourceKey);
      this.run('DELETE FROM editions WHERE book_id=? AND url=?', bookId, catalog.url);
      this.run('INSERT OR REPLACE INTO editions VALUES(?,?,?)', bookId, book.url, new URL(book.url).hostname);
      return this.detail(bookId);
    });
  }

  deleteBook(id) {
    return this.transaction(()=>{
      const deleted=Number(this.run('DELETE FROM books WHERE id=?',id).changes);
      if(!deleted)return false;
      this.run('DELETE FROM settings WHERE key IN (?,?,?,?,?,?,?)','reader:'+id,'source-for-book:'+id,'cover-for-book:'+id,'sudu-catalog-complete:'+id,'off-shelf:'+id,'edition-sources:'+id,'update-badge:'+id);
      this.putSetting('reading-tabs',this.workspaceTabs());
      return true;
    });
  }

  bookCover(id) {
    const cover=this.getSetting('cover-for-book:'+id,'');
    return typeof cover==='string'&&/^data:image\/(?:png|jpeg|gif|webp);base64,[a-z0-9+/]+=*$/iu.test(cover)?cover:'';
  }

  fillBookMetadata(id, {description,cover}) {
    const book=this.get('SELECT url,description FROM books WHERE id=?',id);
    if(!book)return false;
    const sudu=isSudu(book.url);
    const addDescription=Boolean(description&&(!book.description||sudu&&suduDescriptionPlaceholder(book.description))
      &&(!sudu||!suduDescriptionPlaceholder(description)));
    const addCover=Boolean(cover&&!this.bookCover(id));
    if(addCover)this.putSetting('cover-for-book:'+id,cover);
    if(addCover||addDescription)this.run('UPDATE books SET description=?,updated=? WHERE id=?',
      addDescription?description:book.description,Date.now(),id);
    return addCover||addDescription;
  }

  updateBook(id, fields, cover='') {
    const book = this.detail(id).book;
    const title = String(fields.title ?? book.title).trim().slice(0,160);
    if (!title) throw new Error('书名不能为空。');
    const state = ['reading','later','finished'].includes(fields.state) ? fields.state : book.state;
    this.transaction(()=>{
      this.run('UPDATE books SET title=?,author=?,categories=?,description=?,state=?,pinned=?,updated=? WHERE id=?',title,
        String(fields.author??book.author).trim().slice(0,120),String(fields.categories??book.categories).trim().slice(0,120),
        String(fields.description??book.description).trim().slice(0,2000),state,
        fields.pinned===undefined?book.pinned:Number(Boolean(fields.pinned)),cover?Date.now():book.updated,id);
      if(cover)this.putSetting('cover-for-book:'+id,cover);
    });
    return this.detail(id);
  }

  collections() {
    const lists=this.all('SELECT id,name FROM collections').map(item=>({...item,bookIds:[]}));
    const byId=new Map(lists.map(item=>[item.id,item]));
    for(const row of this.all('SELECT collection_id,book_id FROM collection_books')) byId.get(row.collection_id).bookIds.push(row.book_id);
    return lists.sort((a,b)=>a.name.localeCompare(b.name,'zh-CN',{numeric:true}));
  }

  saveCollection(id, name) {
    const label=typeof name==='string'?name.trim().replace(/\s+/gu,' '):'';
    if(!label||label.length>40) throw new Error('书单名称需要 1 到 40 个字符。');
    const key=label.normalize('NFKC').toLocaleLowerCase('zh-CN');
    const existing=this.get('SELECT id FROM collections WHERE name_key=?',key);
    if(existing && existing.id!==id) throw new Error('已存在同名书单。');
    if(id) {
      const result=this.run('UPDATE collections SET name=?,name_key=? WHERE id=?',label,key,id);
      if(!result.changes) throw new Error('该书单已不存在。');
    } else this.run('INSERT INTO collections VALUES(?,?,?)',randomUUID(),label,key);
    return this.collections();
  }

  deleteCollection(id) {
    this.run('DELETE FROM collections WHERE id=?',id);
    return this.collections();
  }

  setBookCollections(book, ids) {
    if(!Array.isArray(ids)||ids.some(id=>typeof id!=='string')) throw new Error('请选择有效书单。');
    return this.transaction(()=>{
      if(!this.get('SELECT id FROM books WHERE id=?',book)) throw new Error('这本书已不存在。');
      const check=this.db.prepare('SELECT id FROM collections WHERE id=?');
      const unique=new Set(ids);
      for(const id of unique) if(!check.get(id)) throw new Error('部分书单已不存在，请重新选择。');
      this.run('DELETE FROM collection_books WHERE book_id=?',book);
      const insert=this.db.prepare('INSERT INTO collection_books VALUES(?,?)');
      for(const id of unique) insert.run(id,book);
      return this.collections();
    });
  }

  setRead(book, chapter, isRead) {
    if (!this.get('SELECT id FROM chapters WHERE book_id=? AND id=?', book, chapter)) throw new Error('这个章节已不存在。');
    if (!isRead) {
      this.run('DELETE FROM chapter_reads WHERE chapter_id=?', chapter);
      return null;
    }
    this.run('INSERT OR IGNORE INTO chapter_reads VALUES(?,?)', chapter, Date.now());
    return this.get('SELECT read_at FROM chapter_reads WHERE chapter_id=?', chapter).read_at;
  }

  workspaceTabs(ids = this.getSetting('reading-tabs',[])) {
    if (!Array.isArray(ids)) return [];
    const exists=this.db.prepare('SELECT id FROM books WHERE id=?');
    return Array.from(new Set(ids)).filter(id=>typeof id==='string' && exists.get(id));
  }

  saveProgress(book, chapter, anchor) {
    const row = this.get('SELECT body FROM chapters WHERE id=? AND book_id=?', chapter, book);
    if (!row?.body) return;
    const body = JSON.parse(row.body);
    const paragraph = Math.min(body.length - 1, Math.max(0, Math.floor(Number(anchor.paragraph) || 0)));
    const offset = Math.min(body[paragraph].length, Math.max(0, Math.floor(Number(anchor.offset) || 0)));
    const percent = Math.min(100, Math.max(0, Number(anchor.percent) || 0));
    this.run('INSERT OR REPLACE INTO progress VALUES(?,?,?,?,?,?)', book, chapter, paragraph, offset, percent, Date.now());
    const badge = this.getSetting('update-badge:' + book, null);
    if (badge) {
      const currentRow = this.get('SELECT ordinal FROM chapters WHERE id=? AND book_id=?', chapter, book);
      const firstNewRow = badge.firstChapterId ? this.get('SELECT ordinal FROM chapters WHERE id=? AND book_id=?', badge.firstChapterId, book) : null;
      if (!firstNewRow || (currentRow && currentRow.ordinal >= firstNewRow.ordinal)) {
        this.run('DELETE FROM settings WHERE key=?', 'update-badge:' + book);
      }
    }
  }

  getStyle(id) {
    const global = validStyle(this.getSetting('reader', defaults));
    const own = id ? this.getSetting('reader:' + id, null) : null;
    return { style: own ? validStyle(own) : global, own: Boolean(own) };
  }

  putStyle(id, style) {
    const key = id ? 'reader:' + id : 'reader';
    if (!style) this.run('DELETE FROM settings WHERE key=?', key);
    else this.putSetting(key, validStyle(style));
    return this.getStyle(id);
  }

  getTts() {
    return validTtsSettings(this.getSetting('tts', ttsDefaults));
  }

  putTts(settings) {
    const next = validTtsSettings(settings);
    this.putSetting('tts', next);
    return next;
  }

  getSetting(key, fallback) {
    const row = this.get('SELECT value FROM settings WHERE key=?', key);
    return row ? JSON.parse(row.value) : fallback;
  }

  putSetting(key, value) { this.run('INSERT OR REPLACE INTO settings VALUES(?,?)', key, JSON.stringify(value)); }

  find(book, term) {
    const needle = String(term).trim().slice(0,100).toLocaleLowerCase();
    if (!needle) return [];
    const simplifiedNeedle=displayChinese(needle,'simplified');
    const variants = new Set([needle,simplifiedNeedle,displayChinese(needle,'traditional')]);
    const results = [];
    for (const item of this.all('SELECT id,title,body FROM chapters WHERE book_id=? AND body IS NOT NULL ORDER BY ordinal', book)) {
      const body = JSON.parse(item.body);
      for (let paragraph = 0; paragraph < body.length && results.length < 100; paragraph++) {
        const line = body[paragraph];
        const folded=line.toLocaleLowerCase();
        const matches=Array.from(variants,variant=>folded.indexOf(variant)).filter(offset=>offset>=0);
        if (!matches.length && /\p{Script=Han}/u.test(folded)) {
          const simplifiedLine=displayChinese(folded,'simplified');
          const index=simplifiedLine.indexOf(simplifiedNeedle);
          if (index>=0) matches.push(mapOffset(index,simplifiedLine,line));
        }
        if (matches.length) {
          const offset=Math.min(...matches);
          results.push({ chapterId: item.id, title: item.title, paragraph, offset, text: line.slice(Math.max(0,offset-14),offset+needle.length+45) });
        }
      }
      if (results.length === 100) break;
    }
    return results;
  }

  marks(book) {
    return this.all('SELECT m.*,c.title FROM marks m JOIN chapters c ON c.id=m.chapter_id WHERE m.book_id=? ORDER BY m.created DESC', book)
      .map(row => ({ ...row, color: validMarkColor(row.color), kind: validMarkKind(row.kind) }));
  }

  addMark(book, chapter, paragraph, note, selectedQuote, color, kind) {
    const row = this.get('SELECT body FROM chapters WHERE id=? AND book_id=?', chapter, book);
    const body = row?.body && JSON.parse(row.body);
    if (!body?.[paragraph]) throw new Error('请在可读正文中添加书签。');
    const hasSelectedQuote = typeof selectedQuote === 'string' && selectedQuote.trim().length > 0;
    const quote = hasSelectedQuote ? selectedQuote.trim().slice(0, 500) : body[paragraph].slice(0, 180);
    const resolvedKind = markKinds.includes(kind) ? kind : (hasSelectedQuote ? 'highlight' : 'bookmark');
    const resolvedColor = validMarkColor(color);
    this.run('INSERT INTO marks(id,book_id,chapter_id,paragraph,quote,note,created,color,kind) VALUES(?,?,?,?,?,?,?,?,?)',
      randomUUID(), book, chapter, paragraph, quote, String(note || '').slice(0, 1000), Date.now(), resolvedColor, resolvedKind);
    return this.marks(book);
  }

  updateMark(book, id, changes = {}) {
    const existing = this.get('SELECT * FROM marks WHERE book_id=? AND id=?', book, id);
    if (!existing) throw new Error('这条书签或笔记已不存在。');
    const nextNote = changes.note !== undefined ? String(changes.note || '').slice(0, 1000) : existing.note;
    const nextColor = changes.color !== undefined ? validMarkColor(changes.color) : validMarkColor(existing.color);
    this.run('UPDATE marks SET note=?,color=? WHERE book_id=? AND id=?', nextNote, nextColor, book, id);
    return this.marks(book);
  }

  formatMarksMarkdown(bookId) {
    const { book } = this.detail(bookId);
    const rows = this.all(
      'SELECT m.*,c.title,c.ordinal FROM marks m JOIN chapters c ON c.id=m.chapter_id WHERE m.book_id=? ORDER BY c.ordinal ASC,m.paragraph ASC,m.created ASC',
      bookId
    ).map(row => ({ ...row, color: validMarkColor(row.color), kind: validMarkKind(row.kind) }));
    if (!rows.length) throw new Error('这本书还没有可导出的书签或笔记。');
    const pad = n => String(n).padStart(2, '0');
    const now = new Date();
    const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
    const highlights = rows.filter(r => r.kind === 'highlight').length;
    const bookmarks = rows.length - highlights;
    const lines = [
      `# 《${book.title}》读书笔记`,
      ''
    ];
    if (book.author) lines.push(`- 作者：${book.author}`);
    lines.push(`- 导出时间：${stamp}`);
    lines.push(`- 共 ${rows.length} 条记录（${highlights} 条划线，${bookmarks} 条书签）`);
    lines.push('');
    let currentChapter = null;
    for (const item of rows) {
      if (item.chapter_id !== currentChapter) {
        currentChapter = item.chapter_id;
        lines.push(`## ${item.title}`);
        lines.push('');
      }
      const cleanQuote = String(item.quote || '').replace(/\r?\n+/gu, ' ').trim();
      const cleanNote = String(item.note || '').trim();
      if (item.kind === 'highlight') {
        lines.push(`> ${cleanQuote}`);
        lines.push('');
        if (cleanNote) {
          lines.push(cleanNote);
          lines.push('');
        }
      } else {
        lines.push(`- **书签**（第 ${item.paragraph + 1} 段）：${cleanQuote}`);
        if (cleanNote) lines.push(`  - 笔记：${cleanNote}`);
        lines.push('');
      }
    }
    return lines.join('\n').trimEnd() + '\n';
  }

  clearDownloads(book) {
    return this.transaction(() => {
      if (this.get("SELECT 1 FROM jobs j JOIN chapters c ON c.id=j.chapter_id WHERE c.book_id=? AND j.state IN ('queued','running')", book)) {
        throw new Error('请先暂停这本书的下载任务。');
      }
      this.run('DELETE FROM jobs WHERE chapter_id IN (SELECT id FROM chapters WHERE book_id=?)', book);
      return Number(this.run("UPDATE chapters SET body=NULL,state='available',error='' WHERE book_id=? AND url<>'' AND body IS NOT NULL", book).changes);
    });
  }

  backup() {
    const tables = {};
    for (const name of Object.keys(tabs)) tables[name] = this.all('SELECT * FROM ' + name);
    return { format: 'zhiye-library', version: 3, tables };
  }

  validateBackup(backup) {
    if (backup?.format !== 'zhiye-library' || ![1,2,3].includes(backup.version) || !backup.tables) throw new Error('这不是有效的纸页备份。');
    for (const name of Object.keys(tabs)) {
      if (backup.version >= (backupTableVersions[name] ?? 1) && !Array.isArray(backup.tables[name])) throw new Error('备份缺少 ' + name + ' 数据。');
    }
  }

  restore(backup) {
    this.validateBackup(backup);
    return this.transaction(() => {
      for (const name of Object.keys(tabs).reverse()) this.run('DELETE FROM ' + name);
      for (const [name,columns] of Object.entries(tabs)) {
        const rows = backup.version < (backupTableVersions[name] ?? 1) ? [] : backup.tables[name];
        const statement = this.db.prepare('INSERT INTO ' + name + '(' + columns.join(',') + ') VALUES(' + columns.map(() => '?').join(',') + ')');
        for (const row of rows) {
          if (name === 'chapters' && row.body !== null &&
              !JSON.parse(row.body).every(line => typeof line === 'string')) throw new Error('备份中的正文格式无效。');
          if (name === 'settings') JSON.parse(row.value);
          const values = columns.map(column =>
            column==='word_count' ? wordCount(row[column]) :
            column==='updated_at' ? updateTime(row[column]) :
            name==='marks' && column==='color' ? validMarkColor(row[column]) :
            name==='marks' && column==='kind' ? validMarkKind(row[column]) :
            row[column]
          );
          if (name === 'jobs' && ['running','queued'].includes(row.state)) values[1] = 'paused';
          statement.run(...values);
        }
      }
      this.backfillChapterCounts();
    });
  }

  close() { this.db.close(); }
}
module.exports = { Library, defaults, validStyle };

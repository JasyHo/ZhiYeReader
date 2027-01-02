const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdirSync, mkdtempSync, rmSync,writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { decodeText, splitText, parseTxt } = require('../desktop/text.cjs');
const { Library, validStyle } = require('../desktop/store.cjs');
const { createFetcher, getCatalog, fetchChapter, localAddress, inputUrl } = require('../desktop/sources.cjs');
const { Downloads } = require('../desktop/downloads.cjs');
const { parseEpub, makeEpub } = require('../desktop/epub.cjs');
const { novelFixture,coverPng } = require('./fixture.cjs');
const { zipSync,unzipSync,strToU8,strFromU8 } = require('fflate');
const { sampleBook } = require('../desktop/sample.cjs');
const { displayChinese,mapOffset } = require('../shared/chinese.mjs');
const { readBook,booksInFolder } = require('../desktop/local-import.cjs');

function testDatabase(t) {
  const folder=mkdtempSync(join(tmpdir(),'zhiye-core-'));
  const path=join(folder,'library.sqlite');
  const database=new Library(path);
  t.after(()=>{database.close();rmSync(folder,{recursive:true,force:true});});
  return {database,path};
}

async function idle(queue) {
  for(let i=0;i<300;i++) {
    if(!queue.running&&!queue.active.size) return;
    await new Promise(resolve=>setTimeout(resolve,15));
  }
  throw new Error('下载队列未完成');
}

test('TXT：UTF-8 BOM、UTF-16、GB18030、序章、中文编号和无标题正文',()=>{
  assert.equal(decodeText(Buffer.from([0xd6,0xd0,0xce,0xc4])),'中文');
  assert.equal(decodeText(Buffer.concat([Buffer.from([255,254]),Buffer.from('中文','utf16le')])),'中文');
  const text='\ufeff序章\r\n 雨停了。\r\n第一章 来信\r\n这一句提到第3章而非标题。\r\n第12章 城门\r\n夜色正浓。';
  assert.deepEqual(parseTxt(Buffer.from(text),'夜话').chapters.map(row=>row.title),['序章','第一章 来信','第12章 城门']);
  assert.deepEqual(splitText('独立正文。\n\n第二段。'),[{title:'正文',paragraphs:['独立正文。','第二段。']}]);
  assert.throws(()=>parseTxt(Buffer.from('\n '),'空白'),/没有可读内容/u);
});

test('书架：重复导入、状态和置顶、位置持久化、全局与单书设置隔离',t=>{
  const {database,path}=testDatabase(t);
  const result=database.add(sampleBook());
  assert.equal(database.add(sampleBook()).id,result.id);
  const {chapters}=database.updateBook(result.id,{title:'新书名',author:'作者',categories:'悬疑',pinned:1,state:'later'});
  assert.equal(database.books()[0].saved,3);
  assert.equal(database.books()[0].state,'later');
  database.putStyle(null,{theme:'night',size:26});
  database.putStyle(result.id,{theme:'green',font:'kai',gap:1.2});
  database.saveProgress(result.id,chapters[0].id,{paragraph:6,offset:8,percent:42});
  const reopened=new Library(path);
  try {
    assert.equal(reopened.detail(result.id).position.paragraph,6);
    assert.equal(reopened.detail(result.id).position.offset,8);
    assert.equal(reopened.getStyle(null).style.size,26);
    assert.equal(reopened.getStyle(result.id).style.gap,1.2);
    assert.equal(database.putStyle(result.id,null).style.theme,'night');
    assert.equal(validStyle({size:999,gap:-1,line:0,width:0}).size,36);
  } finally {reopened.close();}
});

test('试读与书架：移出后保留离线正文、进度及笔记，备份恢复保留书架状态',t=>{
  const {database}=testDatabase(t);
  const manifest=sampleBook();
  const {id}=database.add(manifest,{toShelf:false});
  assert.equal(database.books().length,0);
  const chapter=database.detail(id).chapters[0];
  database.saveProgress(id,chapter.id,{paragraph:1,offset:2,percent:12});
  database.addMark(id,chapter.id,1,'试读笔记');
  assert.deepEqual(database.add(manifest),{id,added:0,existing:false});
  assert.equal(database.books()[0].id,id);
  assert.equal(database.add(manifest,{toShelf:false}).id,id);
  assert.equal(database.books()[0].shelved,1);
  database.setShelfMembership(id,false);
  const backup=database.backup();
  database.deleteBook(id);
  database.restore(backup);
  assert.equal(database.books().length,0);
  assert.equal(database.books(true)[0].id,id);
  assert.equal(database.detail(id).position.offset,2);
  assert.equal(database.marks(id)[0].note,'试读笔记');
  assert.equal(database.chapter(chapter.id).state,'ready');
  database.setShelfMembership(id,true);
  assert.equal(database.books()[0].id,id);
});

test('自定义背景：样式隔离、重开与备份恢复，旧设置和无效图片回退',t=>{
  const {database,path}=testDatabase(t);
  const {id}=database.add(sampleBook());
  const backgroundImage='data:image/png;base64,'+coverPng.toString('base64');
  database.putStyle(null,{theme:'custom',backgroundImage});
  database.putStyle(id,{theme:'night',backgroundImage});
  const reopened=new Library(path);
  try {
    assert.equal(reopened.getStyle(null).style.backgroundImage,backgroundImage);
    assert.equal(reopened.getStyle(null).style.theme,'custom');
    assert.equal(reopened.getStyle(id).style.theme,'night');
  } finally {reopened.close();}
  const backup=database.backup();
  database.putStyle(null,{});
  database.restore(backup);
  assert.equal(database.getStyle(null).style.backgroundImage,backgroundImage);
  assert.equal(database.putStyle(id,null).style.theme,'custom');
  assert.equal(validStyle({theme:'custom',backgroundImage:'https://example.com/image.png'}).theme,'paper');
  assert.equal(validStyle({theme:'custom',backgroundImage:'data:image/svg+xml;base64,AAAA'}).backgroundImage,'');
  assert.equal(validStyle({theme:'custom',backgroundImage:'data:image/png;base64,'+'A'.repeat(7*1024*1024)}).theme,'paper');
  assert.equal(validStyle({theme:'green'}).backgroundImage,'');
});

test('阅读排版和上传字体随全局、单书与备份保存，旧设置补全且越界值截断',t=>{
  const {database}=testDatabase(t);
  const {id}=database.add(sampleBook());
  const fontData='data:font/ttf;base64,'+Buffer.from([0,1,0,0,0,0,0,0]).toString('base64');
  database.putStyle(null,{font:'custom',fontData,fontName:'本地字体.ttf',titleSize:42,titleTop:80,titleAlign:'center',topSize:22,letterSpacing:1.2,metadataVisible:false,backgroundFit:'tile',backgroundOpacity:0.4});
  database.putStyle(id,{titleSize:24,titleAlign:'right'});
  const snapshot=database.backup();
  database.putStyle(null,{});
  database.restore(snapshot);
  const global=database.getStyle(null).style;
  assert.equal(global.fontData,fontData);assert.equal(global.font,'custom');
  assert.equal(global.titleAlign,'center');assert.equal(global.titleTop,80);
  assert.equal(global.topSize,22);assert.equal(global.metadataVisible,false);
  assert.equal(database.getStyle(id).style.titleAlign,'right');
  assert.equal(validStyle({size:20}).titleSize,32.4);
  assert.equal(validStyle({font:'custom',fontData:'data:font/ttf;base64,aW52YWxpZA=='}).font,'song');
  const clamped=validStyle({titleSize:200,titleTop:-10,topSize:100,letterSpacing:-2,backgroundOpacity:2});
  assert.deepEqual([clamped.titleSize,clamped.titleTop,clamped.topSize,clamped.letterSpacing,clamped.backgroundOpacity],[64,0,28,0,1]);
});

test('章节信息：按正文统计、旧书库补算、目录刷新、清缓存及新旧备份恢复',t=>{
  const {database,path}=testDatabase(t);
  const manifest={key:'web:metadata',source:'web',title:'章节验收',author:'作者',categories:'',description:'',url:'https://example.com/book',
    chapters:[{key:'1',url:'https://example.com/1',title:'第一章',paragraphs:[' 甲乙。','丙 𠀀\t！']},
      {key:'2',url:'https://example.com/2',title:'第二章',word_count:2133,updated_at:'2026-10-10 09:00'},
      {key:'3',url:'https://example.com/3',title:'第三章'}]};
  const {id}=database.add(manifest);
  const chapters=database.detail(id).chapters;
  assert.deepEqual(chapters.map(row=>row.word_count),[6,2133,null]);
  assert.equal(database.chapter(chapters[0].id).updated_at,'');
  const old=database.backup();
  for(const row of old.tables.chapters) {delete row.word_count;delete row.updated_at;}
  database.db.exec('ALTER TABLE chapters DROP COLUMN word_count; ALTER TABLE chapters DROP COLUMN updated_at');
  const upgraded=new Library(path);
  try {
    assert.deepEqual(upgraded.detail(id).chapters.map(row=>row.word_count),[6,null,null]);
    upgraded.refresh(id,manifest);
    assert.equal(upgraded.detail(id).chapters[1].word_count,2133);
    const revision=structuredClone(manifest);
    revision.chapters[1].word_count=2200;
    upgraded.refresh(id,revision);
    assert.equal(upgraded.detail(id).chapters[1].word_count,2200);
    upgraded.setBody(chapters[1].id,['下载的正文。'],{updated_at:'2026-11-01 10:30'});
    upgraded.refresh(id,{...manifest,chapters:manifest.chapters.map(row=>({...row,updated_at:''}))});
    assert.equal(upgraded.detail(id).chapters[1].word_count,6);
    assert.equal(upgraded.chapter(chapters[1].id).updated_at,'2026-11-01 10:30');
    const backup=upgraded.backup();
    upgraded.restore(backup);
    assert.equal(upgraded.chapter(chapters[1].id).updated_at,'2026-11-01 10:30');
    assert.equal(upgraded.clearDownloads(id),2);
    assert.equal(upgraded.detail(id).chapters[1].word_count,6);
    assert.equal(upgraded.detail(id).chapters[1].state,'available');
    upgraded.restore(old);
    assert.deepEqual(upgraded.detail(id).chapters.map(row=>row.word_count),[6,null,null]);
    assert.ok(upgraded.detail(id).chapters.every(row=>row.updated_at===''));
  } finally {upgraded.close();}
});

test('检索、书签和备份：短中文关键词、笔记和恢复失败回滚',t=>{
  const {database}=testDatabase(t);
  const {id}=database.add(sampleBook());
  const item=database.detail(id).chapters[0];
  assert.ok(database.find(id,'钥匙').length>0);
  assert.equal(database.find(id,'不存在的文本').length,0);
  const marks=database.addMark(id,item.id,4,'保留这段');
  assert.equal(marks[0].note,'保留这段');
  const backup=database.backup();
  assert.throws(()=>database.restore({format:'zhiye-library',version:1,tables:{books:[]}}),/备份缺少/u);
  assert.equal(database.books().length,1);
  database.run('DELETE FROM books WHERE id=?',id);
  database.restore(backup);
  assert.equal(database.marks(id)[0].paragraph,4);
  assert.equal(database.books()[0].total,3);
});

test('简繁显示、跨字形搜索和 UTF-16 段内位置映射',t=>{
  const {database}=testDatabase(t);
  const {id}=database.add(parseTxt(Buffer.from('第一章 書房\n她的頭髮映在燈下，鑰匙安靜地躺在桌上。'),'手稿'));
  assert.equal(displayChinese('鑰匙與頭髮','simplified'),'钥匙与头发');
  assert.equal(displayChinese('钥匙与头发','traditional'),'鑰匙與頭髮');
  assert.equal(mapOffset(3,'𠀀甲乙','甲甲乙'),2);
  assert.equal(database.find(id,'发')[0].offset,3);
  assert.equal(database.find(id,'钥匙').length,1);
  assert.match(database.chapter(database.detail(id).chapters[0].id).paragraphs[0],/鑰匙/u);
});

test('1.0 数据和备份兼容，章节已读和阅读标签可独立保存恢复',t=>{
  const {database,path}=testDatabase(t);
  const first=database.add(sampleBook()).id;
  const second=database.add(parseTxt(Buffer.from('正文资料。'),'另一册')).id;
  const chapter=database.detail(first).chapters[1].id;
  database.saveProgress(first,chapter,{paragraph:2,offset:3,percent:31});
  const old=database.backup();
  old.version=1;
  delete old.tables.chapter_reads;
  database.db.exec('DROP TABLE chapter_reads');
  const upgraded=new Library(path);
  try {
    assert.equal(upgraded.detail(first).position.paragraph,2);
    assert.equal(upgraded.detail(first).book.read_count,0);
    assert.equal(upgraded.detail(first).chapters[1].read_at,null);
    assert.ok(upgraded.setRead(first,chapter,true)>0);
    assert.throws(()=>upgraded.setRead(second,chapter,true),/已不存在/u);
    assert.equal(upgraded.detail(first).book.read_count,1);
    assert.equal(upgraded.detail(first).chapters[0].read_at,null);
    assert.deepEqual(upgraded.workspaceTabs([first,second,first,'unknown']),[first,second]);
    upgraded.putSetting('reading-tabs',[second,first]);
    const backup=upgraded.backup();
    assert.equal(backup.version,3);
    upgraded.setRead(first,chapter,false);
    assert.equal(upgraded.detail(first).book.read_count,0);
    upgraded.restore(backup);
    assert.deepEqual(upgraded.workspaceTabs(),[second,first]);
    assert.equal(upgraded.detail(first).book.read_count,1);
    upgraded.restore(old);
    assert.equal(upgraded.detail(first).book.read_count,0);
    assert.equal(upgraded.detail(first).position.offset,3);
    assert.deepEqual(upgraded.workspaceTabs(),[]);
  } finally { upgraded.close(); }
});

test('书单：一本书加入多个书单、重命名、删除保留书籍、备份兼容',t=>{
  const {database}=testDatabase(t);
  const {id}=database.add(sampleBook());
  const first=database.saveCollection(null,'  通勤   书架 ').find(item=>item.name==='通勤 书架');
  const second=database.saveCollection(null,'Ａ').find(item=>item.name==='Ａ');
  assert.throws(()=>database.saveCollection(null,'a'),/同名/u);
  database.setBookCollections(id,[first.id,second.id,second.id]);
  assert.deepEqual(database.collections().map(item=>item.bookIds),[[id],[id]]);
  assert.throws(()=>database.setBookCollections(id,['unknown']),/不存在/u);
  database.saveCollection(second.id,'假日');
  const backup=database.backup();
  database.deleteCollection(first.id);
  assert.equal(database.detail(id).book.title,'雨停之前');
  assert.equal(database.collections().length,1);
  database.restore(backup);
  assert.equal(database.collections().length,2);
  assert.ok(database.collections().some(item=>item.name==='假日'&&item.bookIds[0]===id));
  const legacy=structuredClone(backup);
  legacy.version=2;
  delete legacy.tables.collections;
  delete legacy.tables.collection_books;
  database.restore(legacy);
  assert.deepEqual(database.collections(),[]);
  assert.equal(database.detail(id).book.title,'雨停之前');
  assert.equal(database.getStyle(id).style.scrollSpeed,32);
  assert.equal(validStyle({scrollSpeed:999}).scrollSpeed,120);
  assert.equal(validStyle({}).autoScrollNextChapter,false);
  assert.equal(validStyle({autoScrollNextChapter:true}).autoScrollNextChapter,true);
  assert.equal(validStyle({}).backgroundTone,'light');
  assert.equal(validStyle({backgroundTone:'dark'}).backgroundTone,'dark');
  assert.equal(validStyle({backgroundTone:'invalid'}).backgroundTone,'light');
  assert.equal(validStyle({cleanupRules:'水印='}).cleanupRules,'水印=');
});

test('本地批量导入：仅选 TXT/EPUB，逐本解析、识别重复内容与损坏文件',async t=>{
  const {database,path}=testDatabase(t);
  const folder=join(path,'..','批量导入');
  mkdirSync(folder);
  mkdirSync(join(folder,'文件夹.txt'));
  writeFileSync(join(folder,'01 短篇.TXT'),'第一章 远处\n故事随雨落下。');
  writeFileSync(join(folder,'02 重复.txt'),'第一章 远处\n故事随雨落下。');
  writeFileSync(join(folder,'03 损坏.epub'),'invalid zip');
  writeFileSync(join(folder,'备注.md'),'目录');
  const files=await booksInFolder(folder);
  assert.equal(files.length,3);
  assert.equal(database.add(await readBook(files[0])).existing,false);
  assert.equal(database.add(await readBook(files[1])).existing,true);
  await assert.rejects(readBook(files[2]),/EPUB 文件损坏或格式无效/u);
  assert.equal(database.books().length,1);
});

test('EPUB：生成有效容器、目录与正文，重新导入保留顺序和转义字符',()=>{
  const book={title:'书 & <册>',author:'甲'};
  const chapters=[{title:'第一章',paragraphs:['你好，<世界> & 读者。']},{title:'第二章',paragraphs:['下一页。']}];
  const data=makeEpub(book,chapters);
  assert.equal(Buffer.from(data).subarray(30,38).toString(),'mimetype');
  const imported=parseEpub(data,'文件');
  assert.equal(imported.title,book.title);
  assert.equal(imported.author,book.author);
  assert.deepEqual(imported.chapters.map(({title,paragraphs})=>({title,paragraphs})),chapters);
});

test('链接校验：拒绝本机地址、私网与嵌入账号',async()=>{
  assert.equal(localAddress('127.0.0.1'),true);
  assert.equal(localAddress('192.168.1.3'),true);
  assert.equal(localAddress('::ffff:127.0.0.1'),true);
  assert.equal(localAddress('2606:4700::1111'),false);
  assert.throws(()=>inputUrl('file:///test'),/http/u);
  assert.throws(()=>inputUrl('https://a:b@example.com/'),/账号/u);
  await assert.rejects(createFetcher()('http://127.0.0.1:20'),/公开/u);
});

test('网络目录：分页逐章合并、正文去广告、按顺序保存并复用已缓存正文',async t=>{
  const {database}=testDatabase(t);
  const fixture=novelFixture();
  const origin=await fixture.start();
  t.after(()=>fixture.stop());
  const fetchHtml=createFetcher({localOrigin:origin});
  const catalog=await getCatalog(origin+'/novel',fetchHtml);
  const {id}=database.add(catalog);
  const {chapters}=database.detail(id);
  assert.equal(chapters.length,3);
  const result=await fetchChapter(chapters[0].url,fetchHtml);
  assert.equal(result.paragraphs.length,50);
  assert.equal(result.updated_at,'2026-10-10 09:00');
  assert.match(result.paragraphs[25],/第2页/u);
  assert.doesNotMatch(result.paragraphs.join(''),/alert|悬浮广告|下一章/u);
  const queue=new Downloads(database,fetchHtml,0);
  t.after(()=>queue.close());
  queue.enqueue(id,[chapters[0].id]);
  await idle(queue);
  await fixture.stop();
  const fromCache=await queue.open(chapters[0].id);
  assert.deepEqual(fromCache.paragraphs,result.paragraphs);
  assert.equal(fromCache.updated_at,'2026-10-10 09:00');
  assert.ok(fromCache.word_count>1000);
  await assert.rejects(queue.open(chapters[1].id),/连接书源失败/u);
});

test('下载任务：暂停、继续、失败重试、检查更新、无重复入库、清缓存保留进度',async t=>{
  const {database}=testDatabase(t);
  const fixture=novelFixture();
  const origin=await fixture.start();
  t.after(()=>fixture.stop());
  const fetchHtml=createFetcher({localOrigin:origin});
  const queue=new Downloads(database,fetchHtml,40);
  t.after(()=>queue.close());
  const {id}=database.add(await getCatalog(origin+'/novel',fetchHtml));
  const {chapters}=database.detail(id);
  fixture.state.fail.add(2);
  queue.enqueue(id);
  queue.change('pause',id);
  assert.equal(queue.list().some(job=>job.state==='paused'),true);
  await idle(queue);
  queue.change('resume',id);
  await idle(queue);
  assert.equal(queue.list().filter(job=>job.state==='failed').length,1);
  fixture.state.fail.clear();
  queue.change('retry',id);
  await idle(queue);
  assert.equal(database.detail(id).book.saved,3);
  fixture.state.count=4;
  assert.equal(database.refresh(id,await getCatalog(origin+'/novel',fetchHtml)),1);
  assert.equal(database.refresh(id,await getCatalog(origin+'/novel',fetchHtml)),0);
  database.saveProgress(id,chapters[0].id,{paragraph:3,offset:0,percent:20});
  assert.equal(database.clearDownloads(id),3);
  assert.equal(database.detail(id).position.paragraph,3);
  assert.equal(database.detail(id).book.total,4);
});

test('章节预加载：只取后续指定章数，复用缓存，失败不中断当前进度',async t=>{
  const {database}=testDatabase(t);
  const manifest={key:'web:preload',source:'web',title:'预加载验收',author:'',categories:'',description:'',url:'https://example.com/book',
    chapters:Array.from({length:6},(_,i)=>({key:String(i),title:'第'+i+'章',url:'https://example.com/'+i}))};
  const {id}=database.add(manifest);
  const rows=database.detail(id).chapters;
  database.setBody(rows[0].id,['正在阅读的正文。']);
  database.setBody(rows[1].id,['已缓存的下一章。']);
  database.saveProgress(id,rows[0].id,{paragraph:0,offset:2,percent:30});
  const calls=[];
  const queue=new Downloads(database,null,0,async item=>{
    calls.push(item.id);
    if(item.id===rows[2].id)throw new Error('模拟预加载失败');
    return {paragraphs:['提前缓存的正文。']};
  });
  t.after(()=>queue.close());
  await queue.preload(id,rows[0].id,0);
  assert.deepEqual(calls,[]);
  await queue.preload(id,rows[0].id,3);
  assert.deepEqual(calls,[rows[2].id,rows[3].id]);
  assert.equal(database.chapter(rows[3].id).state,'ready');
  assert.equal(database.chapter(rows[4].id).state,'available');
  assert.equal(database.detail(id).position.chapter_id,rows[0].id);
  assert.equal(database.detail(id).position.offset,2);
  assert.equal(queue.list().find(row=>row.chapter_id===rows[2].id).state,'failed');
  assert.equal(validStyle({}).preloadCount,2);
  assert.equal(validStyle({preloadCount:99}).preloadCount,3);
  assert.equal(validStyle({preloadCount:-2}).preloadCount,0);
  assert.equal(validStyle({preloadCount:1.8}).preloadCount,1);
});

test('章节预加载：前台打开共用同一请求，关闭预加载或暂停后不再取后续章节',async t=>{
  const {database}=testDatabase(t);
  const {id}=database.add({key:'web:cancel-preload',source:'web',title:'取消预加载',author:'',categories:'',description:'',url:'https://example.com/book',
    chapters:Array.from({length:5},(_,i)=>({key:String(i),title:'第'+i+'章',url:'https://example.com/'+i}))});
  const rows=database.detail(id).chapters;
  let release;
  const gate=new Promise(resolve=>{release=resolve;});
  let calls=0;
  const queue=new Downloads(database,null,0,async()=>{++calls;await gate;return {paragraphs:['一份共用的缓存正文。']};});
  t.after(()=>queue.close());
  const background=queue.preload(id,rows[0].id,3);
  const foreground=queue.open(rows[1].id);
  await queue.preload(id,rows[0].id,0);
  release();await background;
  assert.equal((await foreground).state,'ready');
  assert.equal(calls,1);
  assert.equal(database.chapter(rows[2].id).state,'available');
  await queue.preload(id,rows[1].id,1);
  assert.equal(calls,2);
  const pending=queue.preload(id,rows[1].id,3);
  queue.change('pause',id);
  await pending;
  assert.equal(database.chapter(rows[3].id).state,'ready');
  assert.equal(database.chapter(rows[4].id).state,'available');
});

test('备用书源：按唯一标题保留章节身份、已保存正文、进度和书签',async t=>{
  const {database}=testDatabase(t);
  const fixture=novelFixture();
  const origin=await fixture.start();
  t.after(()=>fixture.stop());
  const fetchHtml=createFetcher({localOrigin:origin});
  const original=await getCatalog(origin+'/novel',fetchHtml);
  const other=await getCatalog(origin+'/other',fetchHtml);
  const {id}=database.add(original);
  const {chapters}=database.detail(id);
  database.setBody(chapters[0].id,['缓存正文。']);
  database.saveProgress(id,chapters[0].id,{paragraph:0,offset:1,percent:20});
  database.addMark(id,chapters[0].id,0,'书签');
  assert.throws(()=>database.addEdition(id,{...other,title:'不同名'}),/书名不同/u);
  database.addEdition(id,other);
  const comparison=database.editionPlan(id,other).comparison;
  assert.deepEqual(comparison.progress,{title:chapters[0].title,targetTitle:other.chapters[0].title,ordinal:1,paragraph:1,offset:1});
  assert.equal(comparison.matched.length,3);
  database.saveProgress(id,chapters[0].id,{paragraph:0,offset:2,percent:30});
  assert.throws(()=>database.switchEdition(id,other,comparison),/重新查看章节对照/u);
  assert.equal(database.detail(id).book.url,original.url);
  assert.throws(()=>database.switchEdition(id,{...other,chapters:other.chapters.slice(1)}),/无法匹配/u);
  const moved=database.switchEdition(id,other);
  assert.equal(moved.position.chapter_id,chapters[0].id);
  assert.match(moved.chapters[0].url,/other/u);
  assert.deepEqual(database.chapter(chapters[0].id).paragraphs,['缓存正文。']);
  assert.equal(database.marks(id)[0].note,'书签');
  assert.equal(moved.editions[0].url,origin+'/novel');
});


test('EPUB 原封面与简介可导入、备份恢复，自动补全保留手动编辑',t=>{
  const files=unzipSync(makeEpub({title:'有封面的书'},[{title:'第一章',paragraphs:['用于测试的正文。']}]));
  const packagePath='EPUB/book.opf';
  const packageXml=strFromU8(files[packagePath])
    .replace('</metadata>','<dc:description>书籍原简介。</dc:description></metadata>')
    .replace('</manifest>','<item id="cover" href="assets/cover.png" media-type="image/png" properties="cover-image"/></manifest>');
  files[packagePath]=strToU8(packageXml);
  files['EPUB/assets/cover.png']=coverPng;
  const manifest=parseEpub(zipSync(files),'');
  assert.equal(manifest.description,'书籍原简介。');
  assert.equal(manifest.cover,'data:image/png;base64,'+coverPng.toString('base64'));
  const {database}=testDatabase(t);
  const {id}=database.add(manifest);
  database.updateBook(id,{description:'手动校对后的简介。'});
  database.fillBookMetadata(id,{description:'过期简介。',cover:'不会替换已有封面'});
  database.restore(database.backup());
  assert.equal(database.detail(id).book.has_cover,1);
  assert.equal(database.detail(id).book.description,'手动校对后的简介。');
  assert.equal(database.bookCover(id),manifest.cover);
  assert.equal(database.deleteBook(id),true);
  assert.equal(database.bookCover(id),'');
});


test('速读谷跨页补齐已有目录、替换旧宣传摘要并保留续读和离线章节',async t=>{
  const {database}=testDatabase(t);
  const site='https://www.suduguu.com';
  const url=site+'/239/';
  const chapter=(number)=>'<a href="/239/'+number+'.html">第'+number+'章 目录验收</a>';
  const oldDescription='速读谷提供验收作者创作的小说《目录验收》全本免费阅读，页面清爽无弹窗。';
  const source={url,source:'web',key:'web:'+url,title:'目录验收',author:'验收作者',categories:'',description:oldDescription,
    chapters:Array.from({length:999},(_,index)=>({key:url+(index+1)+'.html',url:url+(index+1)+'.html',title:'第'+(index+1)+'章'}))};
  const {id}=database.add(source);
  const before=database.detail(id);
  const active=before.chapters[998].id;
  database.setBody(active,['第一段。','第二段。']);
  database.saveProgress(id,active,{paragraph:1,offset:2,percent:60});
  database.setRead(id,active,true);
  assert.equal(before.book.catalog_incomplete,true);
  assert.equal(before.book.synopsis_placeholder,true);
  const pageRequests=[];
  const fetchPage=async address=>{
    pageRequests.push(address);
    const first=address===url;
    const list=first?Array.from({length:999},(_,i)=>chapter(i+1)).join(''):chapter(999)+chapter(1000)+chapter(1001);
    return {url:address,html:'<meta name="description" content="'+oldDescription+'"><h1>目录验收</h1>'+
      '<div class="des bb"><p>真实简介的第一段。</p><p>真实简介的第二段。</p></div>'+
      '<div id="list">'+list+'</div>'+(first?'<div id="pages"><a href="p-2.html#dir">下一页</a></div>':'')};
  };
  const catalog=await getCatalog(url,fetchPage);
  assert.deepEqual(pageRequests,[url,url+'p-2.html']);
  assert.equal(catalog.chapters.length,1001);
  assert.equal(catalog.description,'真实简介的第一段。\n真实简介的第二段。');
  assert.equal(database.refresh(id,catalog),2);
  const updated=database.detail(id);
  assert.equal(updated.book.total,1001);
  assert.equal(updated.book.catalog_incomplete,false);
  assert.equal(updated.book.description,catalog.description);
  assert.equal(updated.book.synopsis_placeholder,false);
  assert.equal(updated.chapters[998].id,active);
  assert.equal(updated.book.saved,1);
  assert.equal(updated.book.read_count,1);
  assert.equal(updated.book.current_ordinal,998);
  assert.equal(updated.position.chapter_id,active);
  assert.equal(updated.position.percent,60);
  assert.deepEqual(database.chapter(active).paragraphs,['第一段。','第二段。']);
  const info=await getCatalog(url,fetchPage,true);
  assert.equal(info.description,catalog.description);
  assert.equal(pageRequests.length,3);
});

test('追更角标：刷新新增章节累计计数、记录首新章并在阅读新章后自动清除', t => {
  const { database } = testDatabase(t);
  const url = 'https://example.com/book/badge/';
  const { id } = database.add({
    key: url, title: '追更测试', author: '作者', categories: '', description: '',
    source: 'web', url,
    chapters: [
      { key: url + '1', title: '第一章', url: url + '1', paragraphs: ['旧正文'] },
      { key: url + '2', title: '第二章', url: url + '2', paragraphs: ['旧正文二'] }
    ]
  });
  assert.equal(database.detail(id).book.new_chapters, 0);

  const added = database.refresh(id, {
    key: url, title: '追更测试', author: '作者', categories: '', description: '',
    source: 'web', url,
    chapters: [
      { key: url + '1', title: '第一章', url: url + '1' },
      { key: url + '2', title: '第二章', url: url + '2' },
      { key: url + '3', title: '第三章', url: url + '3', paragraphs: ['新章三'] },
      { key: url + '4', title: '第四章', url: url + '4', paragraphs: ['新章四'] }
    ]
  });
  assert.equal(added, 2);
  const afterRefresh = database.detail(id);
  assert.equal(afterRefresh.book.new_chapters, 2);
  assert.equal(afterRefresh.book.first_new_chapter_id, afterRefresh.chapters[2].id);

  // 读旧章不清除新章角标
  database.saveProgress(id, afterRefresh.chapters[0].id, { paragraph: 0, offset: 0, percent: 50 });
  assert.equal(database.detail(id).book.new_chapters, 2);

  // 读到新增的首章后自动清除角标
  database.saveProgress(id, afterRefresh.chapters[2].id, { paragraph: 0, offset: 0, percent: 10 });
  assert.equal(database.detail(id).book.new_chapters, 0);
  assert.equal(database.detail(id).book.first_new_chapter_id, null);

  // 再次刷新生成追更角标后删书，不应残留孤儿 update-badge 设置项
  database.refresh(id, {
    key: url, title: '追更测试', author: '作者', categories: '', description: '',
    source: 'web', url,
    chapters: [
      { key: url + '1', title: '第一章', url: url + '1' },
      { key: url + '2', title: '第二章', url: url + '2' },
      { key: url + '3', title: '第三章', url: url + '3' },
      { key: url + '4', title: '第四章', url: url + '4' },
      { key: url + '5', title: '第五章', url: url + '5', paragraphs: ['新章五'] }
    ]
  });
  assert.equal(database.detail(id).book.new_chapters, 1);
  database.deleteBook(id);
  assert.equal(database.getSetting('update-badge:' + id, null), null);
});

test('多色划线与书签：区分类型、编辑笔记改色、导出 Markdown 及旧库旧备份迁移兼容', t => {
  const { database, path } = testDatabase(t);
  const { id } = database.add(sampleBook());
  const chapters = database.detail(id).chapters;

  // 空书签导出应抛出友好提示
  assert.throws(() => database.formatMarksMarkdown(id), /还没有可导出/u);

  // 普通书签默认 kind='bookmark'、color='amber'
  let list = database.addMark(id, chapters[0].id, 1, '开篇留记');
  const bookmark = list[0];
  assert.equal(bookmark.kind, 'bookmark');
  assert.equal(bookmark.color, 'amber');

  // 带选中摘录未传 kind 时自动识别为 highlight；支持四色与无效色回退
  list = database.addMark(id, chapters[1].id, 0, '喜欢这一句', '雨声', 'mint', 'highlight');
  const highlight = list.find(m => m.quote === '雨声');
  assert.equal(highlight.kind, 'highlight');
  assert.equal(highlight.color, 'mint');

  list = database.addMark(id, chapters[0].id, 2, '', '窗台', 'invalid-color');
  const fallbackHl = list.find(m => m.quote === '窗台');
  assert.equal(fallbackHl.kind, 'highlight');
  assert.equal(fallbackHl.color, 'amber');

  // updateMark 支持修改笔记与颜色，并拦截不存在条目
  list = database.updateMark(id, highlight.id, { note: '修改后的想法', color: 'rose' });
  const updated = list.find(m => m.id === highlight.id);
  assert.equal(updated.note, '修改后的想法');
  assert.equal(updated.color, 'rose');
  list = database.updateMark(id, highlight.id, { color: 'underline' });
  assert.equal(list.find(m => m.id === highlight.id).color, 'underline');
  assert.throws(() => database.updateMark(id, 'nonexistent', { note: 'x' }), /已不存在/u);

  // formatMarksMarkdown 按章节顺序与段落顺序导出
  const md = database.formatMarksMarkdown(id);
  assert.match(md, /^# 《雨停之前》读书笔记/u);
  assert.match(md, /共 3 条记录（2 条划线，1 条书签）/u);
  assert.match(md, /> 窗台/u);
  assert.match(md, /> 雨声\n\n修改后的想法/u);
  assert.match(md, /- \*\*书签\*\*（第 2 段）/u);
  assert.ok(md.indexOf('## ' + chapters[0].title) < md.indexOf('## ' + chapters[1].title));

  // 新备份恢复保留 color/kind
  const freshBackup = database.backup();
  database.run('DELETE FROM marks');
  database.restore(freshBackup);
  const restored = database.marks(id);
  assert.equal(restored.find(m => m.id === highlight.id).color, 'underline');
  assert.equal(restored.find(m => m.id === highlight.id).kind, 'highlight');
  assert.equal(restored.find(m => m.id === bookmark.id).kind, 'bookmark');

  // 兼容旧版备份（marks 缺少 color/kind 字段）与旧 SQLite 表自动迁移
  const legacyBackup = structuredClone(freshBackup);
  for (const row of legacyBackup.tables.marks) {
    delete row.color;
    delete row.kind;
  }
  database.restore(legacyBackup);
  assert.ok(database.marks(id).every(m => m.color === 'amber' && m.kind === 'bookmark'));

  database.db.exec('ALTER TABLE marks DROP COLUMN color; ALTER TABLE marks DROP COLUMN kind');
  const migrated = new Library(path);
  try {
    const afterMigrate = migrated.marks(id);
    assert.equal(afterMigrate.length, 3);
    assert.ok(afterMigrate.every(m => m.color === 'amber' && m.kind === 'bookmark'));
  } finally {
    migrated.close();
  }
});

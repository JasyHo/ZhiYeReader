const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { mkdir, mkdtemp, readFile, realpath, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { basename, dirname, join, resolve } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { _electron } = require('playwright');
const { version } = require('../package.json');

const root = resolve(__dirname,'..');
const executablePath = join(root,'release',version,'ZhiYeReader-win32-x64','ZhiYeReader.exe');
const sourceFiles = {
  yck:'https://raw.githubusercontent.com/liufuyou/read/main/sources/yck-novel.json',
  luan:'https://raw.githubusercontent.com/luanmuc/legado-book-sources/main/books.json',
  xiu:'https://raw.githubusercontent.com/XIU2/Yuedu/master/shuyuan'
};
const digest = paragraphs => createHash('sha256').update(JSON.stringify(paragraphs)).digest('hex');
const cases = [
  { source:'纵横中文', collection:'yck', filter:'zhbyjm7783', key:'被逼入赘圣地', title:'被逼入赘圣地，道侣助我登大道', minimum:3, host:'read.zongheng.com' },
  { source:'纵横中文', collection:'yck', filter:'zhbyjm7783', key:'我的江湖往事2', title:'我的江湖往事2', minimum:1000, host:'read.zongheng.com' },
  { source:'风扇枕说', collection:'luan', filter:'kakuyomu.jp', key:'魔法少女を推してただけなのに', title:'魔法少女を推してただけなのに', minimum:50, host:'kakuyomu.jp' },
  { source:'速读谷（连载测试）', key:'师妹？不，我是你师祖', title:'师妹？不，我是你师祖！', minimum:840, host:'www.suduguu.com' },
  { source:'速读谷（连载测试）', key:'救！珍稀动物把我家当月子中心了', title:'救！珍稀动物把我家当月子中心了', minimum:890, host:'www.suduguu.com' }
];

async function launch(profile,offline=false) {
  const env = { ...process.env };
  if (offline) {
    for (const name of ['http_proxy','https_proxy','all_proxy','HTTP_PROXY','HTTPS_PROXY','ALL_PROXY']) env[name]='http://127.0.0.1:9';
    env.NO_PROXY='';
    env.no_proxy='';
  }
  const app = await _electron.launch({ executablePath, env, args:['--user-data-dir='+profile], timeout:30000 });
  const page = await app.firstWindow();
  await page.setViewportSize({width:1320,height:850});
  await page.getByRole('heading',{name:'我的书架',exact:true}).waitFor();
  return {app,page};
}

async function importSource(page,url,filter,name) {
  return page.evaluate(async ({url,filter,name})=>{
    const api=window.readerApi;
    const report=await api.importSourceLink(url,filter);
    const source=report.items.find(item=>item.name===name&&!item.builtin);
    if(!source)throw new Error(name+' 导入失败 '+report.errors.join('；'));
    return source;
  },{url,filter,name});
}

async function cacheFirst(page,bookId) {
  const until=Date.now()+45000;
  do {
    const row=await page.evaluate(async id=>{
      const api=window.readerApi;
      const item=(await api.detail(id)).chapters[0];
      if(item.state==='failed')throw new Error(item.error);
      const saved=await api.chapter(item.id,false);
      return saved.paragraphs?{...item,...saved}:null;
    },bookId);
    if(row) return row;
    await delay(250);
  } while(Date.now()<until);
  throw new Error('下载首章超时');
}

async function verifyCase(page,entry,source) {
  const result=await page.evaluate(async ({entry,source})=>{
    const api=window.readerApi;
    if(!source.enabled)await api.sourceEnabled(source.id,true);
    const [search]=await api.searchOnline(entry.key,1,source.id);
    const normalize=value=>String(value).normalize('NFKC').replace(/[\p{P}\p{Z}\s]/gu,'');
    const exact=search.books.find(book=>normalize(book.title)===normalize(entry.title));
    if(!exact)throw new Error('没有搜到指定作品 '+entry.title+' '+search.error);
    const preview=await api.previewSource(exact);
    if(!preview.sample.length)throw new Error(preview.warning||'没有解析到首章样稿');
    const book=await api.commit(preview.token,1,1,preview.title,preview.author);
    return {id:book.id,title:preview.title,total:preview.chapters.length,hits:search.books.length};
  },{entry,source});
  assert.equal(result.title,entry.title);
  assert.ok(result.total>=entry.minimum);
  const first=await cacheFirst(page,result.id);
  assert.equal(new URL(first.url).hostname,entry.host);
  assert.ok(first.paragraphs.join('').length>=350,'首章应有完整的正文片段');
  const refreshed=await page.evaluate(id=>window.readerApi.refresh(id),result.id);
  const now=await page.evaluate(id=>window.readerApi.detail(id),result.id);
  assert.equal(now.chapters[0].id,first.id);
  assert.equal(now.chapters[0].state,'ready');
  const outcome={source:entry.source,title:result.title,book:result.id,chapter:first.id,first:first.title,
    hits:result.hits,chapters:result.total,paragraphs:first.paragraphs.length,refreshAdded:refreshed,sha256:digest(first.paragraphs)};
  console.log('CACHED',JSON.stringify(outcome));
  return outcome;
}

async function verifyPublicCatalog(page) {
  const path=join(root,'book-sources','verified','ciweimao-catalog.json');
  const [definition]=JSON.parse(await readFile(path,'utf8'));
  const result=await page.evaluate(async definition=>{
    const api=window.readerApi;
    const report=await api.saveSources(JSON.stringify(definition),null);
    const source=report.items.find(item=>item.name===definition.bookSourceName);
    assertSource(source);
    const tested=await api.testSource(source.id,'');
    if(!tested.ok)throw new Error(JSON.stringify(tested.stages));
    const preview=await api.previewWeb(definition.zhiyeGenerated.sampleUrl);
    const book=await api.commit(preview.token,1,1,preview.title,preview.author);
    return {id:book.id,title:preview.title,total:preview.chapters.length};
    function assertSource(item) {
      if(!item||item.searchable)throw new Error('应导入为目录型书源');
    }
  },definition);
  assert.equal(result.title,'我的格斗仪怎么有点奇怪？');
  assert.ok(result.total>=10 && result.total<92,'目录需保留免费章并排除锁定条目');
  const first=await cacheFirst(page,result.id);
  assert.equal(new URL(first.url).hostname,'mip.ciweimao.com');
  assert.ok(first.paragraphs.join('').length>=1000);
  const outcome={source:definition.bookSourceName,title:result.title,book:result.id,chapter:first.id,first:first.title,
    chapters:result.total,paragraphs:first.paragraphs.length,sha256:digest(first.paragraphs),linkOnly:true};
  console.log('CACHED_CATALOG',JSON.stringify(outcome));
  return outcome;
}

async function diagnostics(page) {
  const entries=[
    [sourceFiles.luan,'刺猬猫备','刺猬猫备','我的格斗仪怎么有点奇怪'],
    [sourceFiles.xiu,'起点中文','起点中文','没钱修什么仙'],
    [sourceFiles.xiu,'sudugu.co','速读谷','师妹？不，我是你师祖'],
    [sourceFiles.xiu,'天天看小说','天天看小说','没钱修什么仙']
  ];
  const reports=[];
  for(const [url,filter,name,key] of entries) {
    const source=await importSource(page,url,filter,name);
    const report=await page.evaluate(({id,key})=>window.readerApi.testSource(id,key),{id:source.id,key});
    const outcome={source:name,key,ok:report.ok,stages:report.stages};
    reports.push(outcome);
    console.log('DIAGNOSTIC',JSON.stringify(outcome));
  }
  return reports;
}

(async()=>{
  const parent=await realpath(tmpdir());
  const profile=await mkdtemp(join(parent,'zhiye-serial-live-'));
  const output=join(root,'test-results');
  await mkdir(output,{recursive:true});
  let app;
  try {
    const online=await launch(profile);
    app=online.app;
    const bundled=await readFile(join(root,'book-sources','verified','serial-tested.json'),'utf8');
    const report=await online.page.evaluate(text=>window.readerApi.saveSources(text,null),bundled);
    assert.ok(report.added>=3);
    const cached=[];
    const sourceIds=new Map();
    for(const entry of cases) {
      if(!sourceIds.has(entry.source)) {
        const selected=entry.collection?await importSource(online.page,sourceFiles[entry.collection],entry.filter,entry.source):
          report.items.find(item=>item.name===entry.source);
        sourceIds.set(entry.source,selected);
      }
      cached.push(await verifyCase(online.page,entry,sourceIds.get(entry.source)));
    }
    assert.notEqual(cached[0].book,cached[1].book);
    cached.push(await verifyPublicCatalog(online.page));
    const failures=await diagnostics(online.page);
    await app.close();
    app=null;
    const offline=await launch(profile,true);
    app=offline.app;
    await assert.rejects(offline.page.evaluate(()=>window.readerApi.searchWeb('网络校验')),/网页搜索/u);
    for(const item of cached) {
      const chapter=await offline.page.evaluate(id=>window.readerApi.chapter(id,true),item.chapter);
      assert.equal(digest(chapter.paragraphs),item.sha256);
      console.log('OFFLINE',item.source,item.title,chapter.paragraphs.length);
    }
    const first=cached[0];
    await offline.page.getByRole('button',{name:'打开作品 '+first.title,exact:true}).click();
    await offline.page.getByRole('button',{name:'开始阅读',exact:true}).click();
    await offline.page.locator('.reader-article h1').getByText(first.first,{exact:true}).waitFor();
    await offline.page.screenshot({path:join(output,'serial-offline.png')});
    await writeFile(join(output,'serial-live-results.json'),JSON.stringify({books:cached,diagnostics:failures},null,2));
  } finally {
    if(app)await app.close().catch(()=>{});
    const actual=await realpath(profile);
    if(dirname(actual)===parent&&basename(actual).startsWith('zhiye-serial-live-')) {
      await rm(actual,{recursive:true,force:true,maxRetries:10,retryDelay:200});
    }
  }
})().catch(error=>{console.error(error);process.exitCode=1;});

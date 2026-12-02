const {test}=require('node:test');
const assert=require('node:assert/strict');
const {Library}=require('../desktop/store.cjs');
const {createFetcher}=require('../desktop/sources.cjs');
const {SourceRegistry,DEFAULT_ID,requestSpec}=require('../desktop/book-sources.cjs');
const {Downloads}=require('../desktop/downloads.cjs');
const {sourceFixture,sourceDefinitions,scriptDefinition}=require('./source-fixture.cjs');

async function setup(t) {
  const fixture=sourceFixture();
  const origin=await fixture.start();
  const db=new Library(':memory:');
  t.after(async()=>{db.close();await fixture.close();});
  const fetcher=createFetcher({localOrigin:origin});
  const registry=new SourceRegistry(db,fetcher);
  registry.toggle(DEFAULT_ID,false);
  return {db,registry,fixture,fetcher,origin,...sourceDefinitions(origin)};
}

test('添加、批量导入、启停、导出与备份保留原始书源字段',async t=>{
  const {db,registry,css,json}=await setup(t);
  const script={...css,bookSourceUrl:css.bookSourceUrl+'script',bookSourceName:'脚本书源',searchUrl:'<js>java.ajax("https://example.com/")</js>'};
  const report=registry.import(JSON.stringify([css,json,css,script,{bookSourceName:'无网址'}]));
  assert.deepEqual([report.added,report.skipped,report.limited,report.errors.length],[3,1,1,1]);
  const saved=report.items.find(item=>item.name===json.bookSourceName);
  assert.equal(registry.definition(saved.id).otherLegacyField.keep,'原样往返');
  assert.throws(()=>registry.toggle(report.items.find(item=>item.name==='脚本书源').id,true),/JavaScript/u);
  registry.toggle(saved.id,false);
  assert.equal(registry.definition(saved.id).enabled,false);
  assert.equal(registry.import(JSON.stringify({...json,bookSourceName:'重命名'}),saved.id).updated,1);
  const snapshot=db.backup();
  db.restore(snapshot);
  assert.equal(registry.definition(saved.id).bookSourceName,'重命名');
  assert.throws(()=>registry.import('bad json'),/有效的 JSON/u);
});

test('CSS 与 XPath 书源全链路，分页、换章边界、更新、停用后离线',async t=>{
  const {db,registry,fixture,fetcher,css}=await setup(t);
  const entry=registry.import(css).items.find(item=>item.name===css.bookSourceName);
  const response=await registry.search('海边',1);
  assert.equal(response[0].books[0].author,'验收作者');
  const check=await registry.test(entry.id,'海边');
  assert.equal(check.ok,true);
  assert.deepEqual(check.stages.map(item=>item.stage),['搜索','目录','正文']);
  const catalog=await registry.catalog(response[0].books[0]);
  assert.equal(catalog.chapters.length,2);
  const {id}=db.add(catalog);
  const queue=new Downloads(db,fetcher,0,item=>registry.chapter(item));
  const first=db.detail(id).chapters[0].id;
  const item=await queue.open(first);
  assert.deepEqual(item.paragraphs,['段落甲，支持离线阅读。','段落乙，原文内容。','第二页的完整内容。']);
  assert.equal(item.updated_at,'2026-10-10T09:00:00+08:00');
  assert.equal(item.word_count,29);
  assert.ok(!fixture.requests.some(record=>record.path==='/css/2'));
  fixture.state.count=3;
  assert.equal(db.refresh(id,await registry.catalogForBook(db.detail(id).book)),1);
  registry.toggle(entry.id,false);
  assert.deepEqual((await queue.open(first)).paragraphs,item.paragraphs);
  await assert.rejects(queue.open(db.detail(id).chapters[1].id),/书源已停用/u);
  await assert.rejects(registry.search('海边',1),/至少一个/u);
});

test('JSONPath 与 POST 模板，多书源并行搜索保留可用结果',async t=>{
  const {registry,fixture,json,css}=await setup(t);
  const broken={...css,bookSourceName:'无法连通',bookSourceUrl:css.bookSourceUrl+'broken/',searchUrl:'/unavailable'};
  registry.import([json,broken]);
  const results=await registry.search('海边',2);
  assert.equal(results[0].books[0].title,'海边的索引');
  assert.match(results[1].error,/HTTP 503/u);
  assert.ok(fixture.requests.some(row=>row.method==='POST'&&JSON.parse(row.body).page==='2'));
  const report=await registry.test(results[0].id,'海边');
  assert.equal(report.ok,true);
  assert.equal(report.stages[2].detail,'2 段');
  const catalog=await registry.catalog(results[0].books[0]);
  assert.equal(catalog.chapters[0].word_count,2133);
  assert.equal(catalog.chapters[0].updated_at,'2026-10-10 09:00');
});

test('搜索请求转义关键词，并支持 GBK 与传统页号变量',()=>{
  const spec=requestSpec('/s?q={{key}}&start={{page-1}},{"charset":"GBK"}','https://example.org','中文',3);
  assert.match(spec.url,/%D6%D0%CE%C4.*start=2/u);
  assert.equal(requestSpec("/s,{method:'POST',body:{text:'{{key}}'}}",'https://example.org','小说').body,'{"text":"小说"}');
  assert.throws(()=>requestSpec('file:///c:/secret','https://example.org'),/http/u);
  assert.throws(()=>requestSpec('/q,{"webView":true}','https://example.org'),/WebView/u);
});


test('镇魂旧书源保留原始脚本，改用分类及作者作品集搜索并缓存正文',async t=>{
  const db=new Library(':memory:');
  t.after(()=>db.close());
  const address='https://www.zhenhunxiaoshuo.com';
  const original={bookSourceName:'镇魂小说（优++）',bookSourceUrl:address+'/chaxun.html',
    searchUrl:'@js:throw new Error("脚本不得执行")',enabled:false};
  const requests=[];
  const fetcher=async value=>{
    const url=new URL(value);
    requests.push(url);
    assert.equal(url.origin,address);
    let html,mime='text/html';
    if(url.pathname.startsWith('/wp-json/')) {
      mime='application/json';
      html=JSON.stringify(url.searchParams.get('search')==='破云'?[{name:'破云',link:address+'/poyun/'}]:[]);
    } else if(url.pathname==='/poyun/') {
      html='<h1 class="focusbox-title">破云</h1><div class="focusbox-text"><p>测试简介</p></div>'+
        '<div class="excerpts"><article><a title="作品简介" href="/summary.html">简介</a></article>'+
        '<article><a title="第一章" href="/1.html">第一章</a></article></div>';
    } else if(url.pathname==='/1.html') {
      html='<article class="article-content"><p>离线测试正文。</p></article>';
    } else if(decodeURIComponent(url.pathname)==='/淮上/') {
      html='<h1 class="article-title">淮上作品集</h1><article class="article-content"><table><tr><td>'+
        '<a href="/poyun/">破云</a><a href="https://example.com/">其他站</a></td></tr></table></article>';
    } else {
      throw new Error('书源返回 HTTP 404。');
    }
    return {url:url.href,html,mime};
  };
  const registry=new SourceRegistry(db,fetcher);
  const imported=registry.import(original);
  const source=imported.items.find(item=>item.name===original.bookSourceName);
  assert.equal(source.enabled,false);
  assert.equal(imported.disabled,1);
  assert.equal(source.adapted,true);
  assert.equal(registry.definition(source.id).searchUrl,original.searchUrl);
  assert.equal((await registry.test(source.id,'破云')).ok,true);
  registry.toggle(source.id,true);
  const [result]=await registry.search('淮上',1,source.id);
  assert.deepEqual(result.books.map(book=>[book.title,book.author]),[['破云','淮上']]);
  const catalog=await registry.catalog(result.books[0]);
  assert.equal(catalog.description,'测试简介');
  assert.equal(catalog.chapters[0].url,address+'/1.html');
  const {id}=db.add(catalog);
  const queue=new Downloads(db,fetcher,0,item=>registry.chapter(item));
  const first=db.detail(id).chapters[0].id;
  await queue.open(first);
  const sent=requests.length;
  assert.deepEqual((await queue.open(first)).paragraphs,['离线测试正文。']);
  assert.equal(requests.length,sent);
  const changed=registry.import({...original,searchUrl:'/chaxun.html',
    ruleSearch:{bookList:'@js:throw new Error("脚本不得执行")'}},source.id);
  assert.equal(changed.items.find(item=>item.id===source.id).adapted,true);
  assert.equal((await registry.test(source.id,'破云')).ok,true);
  const beforeUnknown=requests.length;
  const unknown=registry.import({...original,bookSourceUrl:'https://example.com/chaxun.html',searchUrl:'@js:java.ajax("https://example.com/")',
    ruleSearch:{bookList:'list',name:'text',bookUrl:'@href'},ruleToc:{chapterList:'a',chapterName:'text',chapterUrl:'@href'},
    ruleContent:{content:'article@text'}}).items.at(-1);
  const status=await registry.test(unknown.id,'破云');
  assert.equal(status.stages[0].stage,'规则兼容性');
  assert.match(status.stages[0].detail,/JavaScript.*java\.ajax/u);
  assert.equal(requests.length,beforeUnknown);
});


test('链接导入的 Legado JavaScript 原规则贯通搜索、目录、章节缓存和离线',async t=>{
  const {db,registry,origin,fixture,fetcher}=await setup(t);
  const report=await registry.importLink(origin+'/share-js');
  assert.equal(report.limited,0);
  const source=report.items.find(item=>item.name==='雾港脚本书源');
  assert.equal(source.enabled,true);
  const [result]=await registry.search('雾港',2,source.id);
  assert.equal(result.books[0].title,'雾港的回信');
  assert.equal(fixture.requests.find(item=>item.path==='/js/search').page,'1');
  const check=await registry.test(source.id,'雾港');
  assert.equal(check.ok,true,JSON.stringify(check.stages));
  const catalog=await registry.catalog(result.books[0]);
  assert.deepEqual(catalog.chapters.map(row=>row.title),['第1章 码头','第2章 来信']);
  const {id}=db.add(catalog);
  const first=db.detail(id).chapters[0].id;
  const queue=new Downloads(db,fetcher,0,item=>registry.chapter(item));
  const cached=await queue.open(first);
  assert.equal(cached.paragraphs.length,2);
  const offline=new Downloads(db,fetcher,0,()=>{throw new Error('断网');});
  assert.deepEqual(await offline.open(first),cached);
  assert.equal(registry.definition(source.id).ruleToc.chapterUrl,scriptDefinition(origin).ruleToc.chapterUrl);
});

test('脚本只接收书源数据，访问 Node API 和长时间计算不能干扰其他书源',async t=>{
  const {registry,origin,css}=await setup(t);
  const unsupported={...scriptDefinition(origin),bookSourceUrl:origin+'/blocked-js/',bookSourceName:'脚本权限校验',
    searchUrl:'@js: require("node:fs")'};
  const loop={...unsupported,bookSourceUrl:origin+'/loop-js/',bookSourceName:'脚本超时校验',searchUrl:'@js: while(true){}'};
  const report=registry.import([unsupported,loop,css]);
  assert.equal(report.limited,0);
  const results=await registry.search('海边',1);
  assert.match(results[0].error,/require.*defined/u);
  assert.match(results[1].error,/运行限制|超时/u);
  assert.equal(results[2].books[0].title,'海边的纸船');
});

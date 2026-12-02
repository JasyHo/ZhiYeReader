const {test}=require('node:test');
const assert=require('node:assert/strict');
const {Library}=require('../desktop/store.cjs');
const {createFetcher}=require('../desktop/sources.cjs');
const {SourceRegistry,DEFAULT_ID,requestSpec}=require('../desktop/book-sources.cjs');
const {Downloads}=require('../desktop/downloads.cjs');
const {sourceFixture,sourceDefinitions}=require('./source-fixture.cjs');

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
  const script={...css,bookSourceUrl:css.bookSourceUrl+'script',bookSourceName:'脚本书源',searchUrl:'<js>return "";</js>'};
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
});

test('搜索请求转义关键词，并支持 GBK 与传统页号变量',()=>{
  const spec=requestSpec('/s?q={{key}}&start={{page-1}},{"charset":"GBK"}','https://example.org','中文',3);
  assert.match(spec.url,/%D6%D0%CE%C4.*start=2/u);
  assert.equal(requestSpec("/s,{method:'POST',body:{text:'{{key}}'}}",'https://example.org','小说').body,'{"text":"小说"}');
  assert.throws(()=>requestSpec('file:///c:/secret','https://example.org'),/http/u);
  assert.throws(()=>requestSpec('/q,{"webView":true}','https://example.org'),/WebView/u);
});

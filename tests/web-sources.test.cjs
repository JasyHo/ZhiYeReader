const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Library } = require('../desktop/store.cjs');
const { createFetcher } = require('../desktop/sources.cjs');
const { SourceRegistry, DEFAULT_ID, requestSpec } = require('../desktop/book-sources.cjs');
const { searchWeb } = require('../desktop/web-search.cjs');
const { Downloads } = require('../desktop/downloads.cjs');
const { sourceFixture } = require('./source-fixture.cjs');

async function setup(t) {
  const fixture = sourceFixture();
  const origin = await fixture.start();
  const db = new Library(':memory:');
  const fetcher = createFetcher({ localOrigin: origin });
  const registry = new SourceRegistry(db, fetcher);
  registry.toggle(DEFAULT_ID, false);
  t.after(async () => { db.close(); await fixture.close(); });
  return { origin, fixture, db, fetcher, registry };
}

test('链接导入识别「阅读」分享链接、BOM 与二进制 MIME，支持筛选和安全启停', async t => {
  const { origin, registry } = await setup(t);
  const share = 'legado://import/bookSource?src='+encodeURIComponent(origin + '/share');
  const selected = await registry.importLink(share, '海湾 JSON');
  assert.equal(selected.added, 1);
  assert.equal(selected.items.at(-1).name, '海湾 JSON');
  const repeated = await registry.importLink(origin + '/share', '');
  assert.deepEqual([repeated.added, repeated.skipped], [1, 2]);
  const batch = await registry.importLink(origin + '/share-many', '');
  assert.equal(batch.added, 51);
  assert.equal(batch.disabled, 51);
  assert.equal(batch.items.filter(item => item.enabled).length, 2);
  const original=registry.definition(selected.items.at(-1).id);
  const variant=registry.import({...original,bookSourceName:'同站规则变体',bookSourceUrl:original.bookSourceUrl+'#variant'});
  assert.equal(variant.added,1);
  assert.match(registry.definition(variant.items.at(-1).id).bookSourceUrl,/#variant$/u);
  await assert.rejects(registry.importLink(share, '无匹配'), /没有匹配/u);
  await assert.rejects(registry.importLink(origin + '/fresh/book', ''), /有效的 JSON/u);
  await assert.rejects(registry.importLink('file:///C:/books.json', ''), /http/u);
  await assert.rejects(registry.importLink('http://127.0.0.1:32001/sources.json', ''), /公开访问/u);
});

test('无可用书源时搜网页，生成可搜索书源并使用下载队列离线缓存', async t => {
  const { origin, fixture, db, fetcher, registry } = await setup(t);
  assert.equal(registry.summary().filter(item => item.enabled).length, 0);
  const results = await searchWeb('纸上航线', fetcher, [origin + '/web-results']);
  assert.equal(results.length, 3);
  const found = await registry.inspect(results[0].url);
  assert.equal(found.manifest.chapters.length, 2);
  assert.equal(found.definition.zhiyeGenerated.mode, 'search');
  const saved = registry.saveGenerated(found.definition);
  assert.equal(saved.searchable, true);
  assert.equal((await registry.test(saved.id, '纸上航线')).ok, true);
  const tested = (await registry.search('纸上航线', 1, saved.id))[0].books[0];
  const old={...found.definition,bookSourceName:'站点旧版规则',bookSourceUrl:origin+'/fresh/#old',
    ruleContent:{content:'#old-reader@html'}};
  delete old.zhiyeGenerated;
  const savedOld=registry.import(old).items.at(-1);
  const oldTest=await registry.test(savedOld.id,'纸上航线');
  assert.equal(oldTest.ok,true);
  assert.match(oldTest.stages.at(-1).detail,/通用正文规则/u);
  const manifest = await registry.catalog(tested);
  const { id } = db.add(manifest);
  const queue = new Downloads(db, fetcher, 0, item => registry.chapter(item));
  const chapter = db.detail(id).chapters[0].id;
  const before = await queue.open(chapter);
  assert.match(before.paragraphs.at(-1), /离线验收正文/u);
  await fixture.close();
  assert.deepEqual((await queue.open(chapter)).paragraphs, before.paragraphs);
});

test('无站内搜索的网页生成目录型书源，作品也可独立保存规则', async t => {
  const { origin, fixture, db, fetcher, registry } = await setup(t);
  const found = await registry.inspect(origin + '/fresh/direct');
  assert.equal(found.definition.zhiyeGenerated.mode, 'link');
  const { id } = db.add(found.manifest);
  const queue = new Downloads(db, fetcher, 0, item => registry.chapter(item));
  assert.equal((await registry.catalogForBook(db.detail(id).book)).chapters.length, 2);
  assert.match((await queue.open(db.detail(id).chapters[0].id)).paragraphs.at(-1), /离线验收正文/u);
  const source = registry.saveGenerated(found.definition);
  assert.equal(source.searchable, false);
  assert.deepEqual((await registry.test(source.id, '')).stages.map(item => item.stage), ['目录','正文']);
  await assert.rejects(registry.search('纸上航线', 1), /至少一个/u);
  await assert.rejects(registry.inspect(origin + '/unavailable'), /HTTP 503/u);
  assert.throws(() => registry.saveGenerated(found.definition), /已有书源/u);
  assert.ok(fixture.requests.some(request => request.path === '/fresh/chapter-2'));
});

test('支持社区 JSON 的简写属性、位置选择器与关键词字符规则', () => {
  const { pageContext, rows, field } = require('../desktop/source-rules.cjs');
  const { root, close } = pageContext('<table><tr><td><a href="/head">Title</a></td></tr><tr><td><a href="/book">Book</a></td></tr></table>');
  try {
    assert.equal(rows(root,'tr!0').length,1);
    assert.equal(rows(root,'@css:tbody tr:lt(1)').length,1);
    assert.equal(field(root,'tag.tr[1]@a.0@href'),'/book');
    assert.equal(field(rows(root,'a')[1],'href'),'/book');
    assert.equal(new URL(requestSpec('/q?k={{key[0]}}','https://example.org','红楼梦').url).searchParams.get('k'),'红');
  } finally { close(); }
});

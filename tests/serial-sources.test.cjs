const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Library } = require('../desktop/store.cjs');
const { SourceRegistry, DEFAULT_ID, requestSpec } = require('../desktop/book-sources.cjs');
const { Downloads } = require('../desktop/downloads.cjs');
const { pageContext, rows, field, paragraphs } = require('../desktop/source-rules.cjs');

const host = 'https://serial.example.org';

test('目录规则可以存取作品编号变量，分开的解析请求相互隔离',async t=>{
  const db=new Library(':memory:');t.after(()=>db.close());
  const registry=new SourceRegistry(db,async url=>{
    const address=new URL(url);
    if(address.pathname==='/book')return {url,mime:'application/json',html:'{"id":42,"name":"海风","chapters":[{"title":"第一章","page":1}]}'};
    assert.equal(address.searchParams.get('book'),'42');
    return {url,mime:'application/json',html:'{"content":"正文已取得。"}'};
  });
  const report=registry.import({bookSourceUrl:host,bookSourceName:'变量规则',searchUrl:'/search',ruleSearch:{bookList:'books',name:'name',bookUrl:'url'},
    ruleBookInfo:{name:'name@put:{bid:id}'},ruleToc:{chapterList:'chapters',chapterName:'title',chapterUrl:'/read?page={{$.page}}&book=@get:{bid}'},
    ruleContent:{content:'content'}});
  const sourceId=report.items.find(item=>item.name==='变量规则').id;
  const catalog=await registry.catalog({sourceId,url:host+'/book'});
  assert.equal(catalog.title,'海风');
  assert.equal(new URL(catalog.chapters[0].url).searchParams.get('book'),'42');
  const chapter=await registry.chapter({sourceId,url:catalog.chapters[0].url});
  assert.deepEqual(chapter.paragraphs,['正文已取得。']);
});

test('目录列表的末尾 @a 按子元素解析，属性和正文提取照常工作',()=>{
  const page=pageContext('<div class="accordion-item"><h3><a href="/chapter/1">序章</a></h3><a href="/chapter/2">第一章</a></div>');
  try {
    const chapters=rows(page.root,'.accordion-item@a');
    assert.equal(chapters.length,2);
    assert.equal(field(chapters[0],'text'),'序章');
    assert.equal(field(chapters[0],'href'),'/chapter/1');
    assert.deepEqual(rows(page.root,'.accordion-item@a@href'),['/chapter/1','/chapter/2']);
    assert.deepEqual(paragraphs(page.root,'.accordion-item@html##{{h3@text}}'),['第一章']);
  } finally {page.close();}
});

test('书源替换规则遇到零宽匹配时正常结束，并保留 Unicode 与捕获组', () => {
  const page = pageContext('<section><a class="tag">剧情</a><a class="tag">🌊冒险</a></section>');
  try {
    assert.equal(field(page.root,'{{@@section@a.tag@text##(^|[\\n])##🏷️}}'),'🏷️剧情\n🏷️🌊冒险');
    assert.equal(field({text:'😀甲'},'text##^|$##·'),'·😀甲·');
    assert.equal(field({text:'😀甲'},'text##(?:)##·'),'·😀·甲·');
    assert.equal(field({text:'😀甲😀乙'},'text##😀(.)##<$1>'),'<甲><乙>');
    assert.deepEqual(paragraphs({text:'正文'},'text','^##前缀'),['前缀正文']);
  } finally {page.close();}
});

test('旧式多类名与 tag.a 可使用当前节点，JSON 条件只读取属性', () => {
  const page = pageContext('<section><a class="story compact" href="/book/1">候鸟</a><a class="story" href="/book/2">临海</a></section>');
  try {
    const matches = rows(page.root,'class. story compact');
    assert.equal(matches.length,1);
    assert.equal(field(matches[0],'tag.a@href'),'/book/1');
    assert.equal(field(page.root,'@@a.story@text'),'候鸟\n临海');
  } finally { page.close(); }
  const root = { data: [{genre:'0', title:'<i>候鸟</i>'},{genre:0,title:'临海'},{genre:'1',title:'迷途'}] };
  const [book] = rows(root,"$.data[?(@.genre == '0')]");
  assert.equal(field(book,'$.title##\\<i\\>|\\</i\\>'),'候鸟');
  assert.equal(rows(root,"$.data[?(@.genre == '0')]").length,1);
  assert.throws(()=>rows(root,"$.data[?(@.genre.toString() == '0')]"));
  const spec = requestSpec('/s?offset={{(page-1)*10}}&q={{key}}',host,'候鸟',3);
  assert.equal(new URL(spec.url).searchParams.get('offset'),'20');
  assert.match(requestSpec('/s?q={{key}},{charset:"escape"}',host,'候鸟').url,/%u5019%u9E1F/u);
});

test('共用 POST 目录的不同书籍可导入、下载，并在备份恢复后刷新', async t => {
  let catalogSize = 2;
  const requested = [];
  const fetcher = async (url,options) => {
    requested.push({url,method:options.method,body:options.body});
    const pathname = new URL(url).pathname;
    if (pathname==='/search') {
      return {url,mime:'application/json',html:JSON.stringify({books:[
        {id:'101',title:'海风和候鸟',author:'棠舟'},
        {id:'102',title:'海风里的灯',author:'棠舟'}
      ]})};
    }
    if (pathname==='/catalog') {
      assert.equal(options.method,'POST');
      const bookId=new URLSearchParams(options.body).get('bookId');
      assert.match(bookId,/^10[12]$/u);
      return {url,mime:'application/json',html:JSON.stringify({rows:Array.from({length:catalogSize},(_,i)=>
        ({bookId,seq:i+1,title:'第'+(i+1)+'章'}))})};
    }
    if (pathname==='/chapter/101/1') return {url,mime:'text/html',html:'<h1>第一章</h1><article><p>风从远处吹过，船在海上摇晃。</p></article>'};
    if (pathname==='/chapter/102/1') return {url,mime:'text/html',html:'<h1 class="text">第一章</h1>'};
    throw new Error('unavailable');
  };
  const lib = new Library(':memory:');
  t.after(()=>lib.close());
  const registry=new SourceRegistry(lib,fetcher);
  registry.toggle(DEFAULT_ID,false);
  const {id}=registry.import({
    bookSourceName:'分册接口',bookSourceUrl:host,
    searchUrl:'/search?q={{key}}',
    ruleSearch:{bookList:'$.books[*]',name:'$.title',author:'$.author',
      bookUrl:host+'/catalog,{"method":"POST","body":"bookId={$.id}"}'},
    ruleToc:{chapterList:'$.rows[*]',chapterName:'$.title',chapterUrl:host+'/chapter/{$.bookId}/{{$.seq}}'},
    ruleContent:{content:'article@html||.text@text'}
  }).items.at(-1);
  const [group]=await registry.search('海风',1,id);
  assert.equal(group.books.length,2);
  assert.equal(group.books[0].url,group.books[1].url);
  assert.notEqual(group.books[0].request,group.books[1].request);
  const first=await registry.catalog(group.books[0]);
  const second=await registry.catalog(group.books[1]);
  assert.notEqual(first.key,second.key);
  assert.equal(requested.filter(row=>row.url.endsWith('/catalog')).length,2);
  const firstId=lib.add(first).id;
  const secondId=lib.add(second).id;
  assert.notEqual(firstId,secondId);
  const queue=new Downloads(lib,fetcher,0,item=>registry.chapter(item));
  const chapterId=lib.detail(firstId).chapters[0].id;
  assert.equal((await queue.open(chapterId)).paragraphs[0],'风从远处吹过，船在海上摇晃。');
  const noMatch=await registry.test(id,'不相关作品');
  assert.equal(noMatch.ok,false);
  assert.match(noMatch.stages[0].detail,/没有匹配测试词/u);
  const heading=await registry.test(id,'海风里的灯');
  assert.equal(heading.ok,false);
  assert.match(heading.stages.at(-1).detail,/只匹配到章节标题/u);
  const backup=lib.backup();
  lib.restore(backup);
  catalogSize=3;
  const refreshed=await registry.catalogForBook(lib.detail(firstId).book);
  assert.equal(lib.refresh(firstId,refreshed),1);
  assert.equal(lib.detail(firstId).chapters[0].id,chapterId);
  assert.equal(lib.chapter(chapterId).paragraphs.length,1);
  registry.toggle(id,false);
  assert.equal((await queue.open(chapterId)).paragraphs.length,1);
  await assert.rejects(async()=>registry.catalogForBook(lib.detail(firstId).book),/书源已停用/u);
});

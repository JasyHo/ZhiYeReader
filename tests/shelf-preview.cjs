const assert=require('node:assert/strict');
const {mkdtemp,mkdir,rm}=require('node:fs/promises');
const {tmpdir}=require('node:os');
const {dirname,join,resolve}=require('node:path');
const {_electron}=require('playwright');
const {searchStreamFixture,streamSource}=require('./search-stream-fixture.cjs');

const root=resolve(__dirname,'..'),outputs=join(root,'test-results');
const fixture=searchStreamFixture(),demo=process.argv.includes('--preview');
const exe=process.argv.find(value=>value.startsWith('--exe='))?.slice(6);
const title='潮汐邮局',author='林汀',first='第一章 等潮的人',second='第二章 没有地址的信',third='第三章 灯塔之约';
let app,profile,page;
const errors=[];
const button=(name,scope=page)=>scope.getByRole('button',{name,exact:true});
const nav=name=>button(name,page.getByRole('navigation',{name:'主导航'}));
const visible=locator=>locator.waitFor({state:'visible',timeout:12000});
const shelfNames=()=>page.evaluate(async()=> (await window.readerApi.books()).map(book=>book.title));
const detail=()=>page.locator('.book-page');
const importing=()=>page.getByRole('dialog',{name:'导入图书'});
const shot=name=>page.screenshot({path:join(outputs,(exe?'packaged-':'')+'161-'+name+'.png')});

async function openSearch() {
  await nav('在线搜书').click();
  await page.getByRole('searchbox',{name:'书名或作者'}).fill(title);
  await button('搜索图书').click();
  await page.locator('.online-search-results').getByText(title,{exact:true}).click();
  await visible(importing().getByRole('heading',{name:'已识别 3 章',exact:true}));
}

async function run() {
  await mkdir(outputs,{recursive:true});
  const origin=await fixture.start();
  const fixtureName='sample';
  fixture.state.books.set(fixtureName+':'+title,[{title,author,url:'/book/tide'}]);
  fixture.state.catalogs.set('tide',{title,author,description:'每逢退潮，一间临海邮局便为小镇代收那些写不出地址的信。',chapters:
    [first,second,third].map((title,index)=>({title,url:'/read/tide-'+(index+1)}))});
  fixture.state.chapters.set('tide-1','海水退下去的时候，邮局的钟恰好敲了五下。\n\n阿闻把门上的木牌翻到营业的一面，一只灰色的海鸟落在窗沿。\n\n柜台上放着昨天没有寄走的信。信封上没有姓名，只有一行地址：寄往还没有起风的那一天。\n\n他把信夹进登记簿，听见外面有人踩过盐粒的声音。');
  fixture.state.chapters.set('tide-2','送信的人没有敲门。他把一枚旧邮戳搁在柜台上，朝海那边看了一眼。\n\n从邮局的窗子看出去，灯塔正从晨雾里慢慢显露。\n\n阿闻翻开登记簿，把空着的那一行留给了今天。');
  fixture.state.chapters.set('tide-3','灯塔亮起的那一刻，他才明白那封没有地址的信可以交给谁。');
  profile=await mkdtemp(join(tmpdir(),'zhiye-shelf-preview-'));
  app=await _electron.launch(exe
    ?{executablePath:resolve(root,exe),args:['--user-data-dir='+profile],timeout:25000}
    :{args:[root],env:{...process.env,ZHIYE_TEST:'1',ZHIYE_TEST_DATA:profile,ZHIYE_TEST_ORIGIN:origin},timeout:25000});
  page=await app.firstWindow();
  if(!demo)await page.setViewportSize({width:1320,height:850});
  page.on('pageerror',error=>errors.push(error.message));
  await visible(page.getByRole('heading',{name:'我的书架',exact:true}));
  assert.equal(await page.evaluate(()=>window.readerApi.dataLocation()),profile);
  if(exe) {
    // Allow the local fixture in this isolated test process only.
    await app.evaluate(({app},origin)=>{
      const load=process.getBuiltinModule('node:module').createRequire(app.getAppPath()+'/package.json');
      const {SourceRegistry}=load('./desktop/book-sources.cjs');
      const {createFetcher}=load('./desktop/sources.cjs');
      const original=SourceRegistry.prototype.search;
      SourceRegistry.prototype.search=function(...args) {
        this.fetchPage=createFetcher({localOrigin:origin});
        return original.apply(this,args);
      };
    },origin);
  }
  const source=streamSource(origin,fixtureName);
  source.bookSourceName='本地演示书源';
  source.ruleBookInfo={name:'title',author:'author',intro:'description'};
  await page.evaluate(async source=>{
    const api=window.readerApi;
    for(const existing of await api.sources())if(existing.enabled)await api.sourceEnabled(existing.id,false);
    await api.saveSources(JSON.stringify([source]),null);
    await api.saveStyle(null,{...(await api.style(null)).style,theme:'white',preloadCount:0});
  },source);
  await openSearch();
  if(demo) {
    const pid=app.process().pid;
    await app.evaluate(({BrowserWindow})=>{
      const window=BrowserWindow.getAllWindows()[0];
      window.setTitle('纸页阅读器 1.6.1 · 临时预览');
      window.show();
      window.focus();
      if(!window.isVisible())throw new Error('预览窗口未显示');
    });
    console.log('READY '+pid);
    await app.waitForEvent('close',{timeout:0});
    app=null;
    return;
  }
  assert.match(await button('开始阅读',importing()).getAttribute('class'),/primary/u);
  assert.match(await button('加入书架',importing()).getAttribute('class'),/secondary/u);
  await shot('trial-import');
  await button('开始阅读',importing()).click();
  await visible(detail().getByRole('heading',{name:title,exact:true}));
  await visible(detail().getByText(/3 章 · 0 章已离线/u));
  assert.deepEqual(await shelfNames(),[]);
  assert.deepEqual(await page.evaluate(()=>window.readerApi.jobs()),[]);
  await shot('trial-details');
  await button('开始阅读',detail()).click();
  await visible(page.locator('.reader-article h1').getByText(first,{exact:true}));
  await button('下一章',page.locator('.reader-bottom')).click();
  await visible(page.locator('.reader-article h1').getByText(second,{exact:true}));
  await shot('trial-reader');
  await button('查看书籍详情',page.locator('.reader-top')).click();
  await visible(detail().getByText('继续读 '+second,{exact:false}));
  await button('加入书架',detail()).click();
  await visible(button('移出书架',detail()));
  assert.match(await button('移出书架',detail()).getAttribute('class'),/danger/u);
  assert.deepEqual(await shelfNames(),[title]);
  if(await button('关闭提示').count())await button('关闭提示').click();
  await shot('trial-shelved');
  await button('移出书架',detail()).click();
  await visible(button('加入书架',detail()));
  assert.deepEqual(await shelfNames(),[]);
  const kept=await page.evaluate(async()=>{
    const api=window.readerApi,[book]=await api.books(true);
    return {id:book.id,saved:book.saved,chapter:(await api.detail(book.id)).position.chapter_id};
  });
  assert.equal(kept.saved,2);
  await nav('书架').click();
  await visible(page.getByRole('heading',{name:'我的书架',exact:true}));
  assert.equal(await button('打开作品 '+title).count(),0);
  const trials=page.getByRole('region',{name:'最近试读'});
  await visible(trials);
  await visible(trials.locator('b').getByText(title,{exact:true}));
  await visible(trials.getByText('读至 '+second,{exact:false}));
  await button('继续试读',trials).click();
  await visible(page.locator('.reader-article h1').getByText(second,{exact:true}));
  await button('返回书架',page.locator('.reader-top')).click();
  await visible(page.getByRole('heading',{name:'我的书架',exact:true}));
  await nav('在线搜书').click();
  await visible(page.locator('.online-search-results .search-status-badge.status-trial').getByText('试读过',{exact:true}));
  await openSearch();
  await importing().getByRole('spinbutton',{name:'起始章节'}).fill('3');
  await importing().getByRole('spinbutton',{name:'结束章节'}).fill('3');
  await button('加入书架',importing()).click();
  await visible(detail().getByText(/3 章 · 3 章已离线/u));
  const restored=await page.evaluate(async()=>{
    const api=window.readerApi,[book]=await api.books();
    return {id:book.id,chapter:(await api.detail(book.id)).position.chapter_id};
  });
  assert.deepEqual(restored,{id:kept.id,chapter:kept.chapter});
  await nav('在线搜书').click();
  await visible(page.locator('.online-search-results .search-status-badge.status-shelved').getByText('已在书架',{exact:true}));
  await openSearch();
  await button('开始阅读',importing()).click();
  await visible(button('移出书架',detail()));
  assert.deepEqual(await shelfNames(),[title]);
  assert.deepEqual(errors,[]);
  console.log('PASS 搜书两个按钮、无入架试读、最近试读续读、搜书状态标注、加入并移出书架、保留进度和缓存、按范围重新入架');
}

run().catch(error=>{console.error(error);process.exitCode=1;}).finally(async()=>{
  if(app)await app.close().catch(()=>{});
  await fixture.close();
  const base=resolve(tmpdir());
  if(profile&&dirname(resolve(profile))===base&&resolve(profile).startsWith(join(base,'zhiye-shelf-preview-'))) {
    await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:100});
  }
});

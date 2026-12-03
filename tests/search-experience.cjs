const assert=require('node:assert/strict');
const {mkdtemp,mkdir,rm}=require('node:fs/promises');
const {join,resolve,sep,basename}=require('node:path');
const {tmpdir}=require('node:os');
const {_electron}=require('playwright');
const {searchStreamFixture,streamSource}=require('./search-stream-fixture.cjs');
const root=resolve(__dirname,'..'),fixture=searchStreamFixture(),errors=[];
const exeArg=process.argv.find(value=>value.startsWith('--exe='));
const executablePath=exeArg?resolve(exeArg.slice(6)):undefined;
let app,page,profile;
const shown=item=>item.waitFor({state:'visible',timeout:10000});
const nav=name=>page.getByRole('navigation',{name:'主导航'}).getByRole('button',{name,exact:true});
async function run() {
  profile=await mkdtemp(join(tmpdir(),'zhiye-search160-'));const origin=await fixture.start();
  app=await _electron.launch(executablePath?{executablePath,args:['--user-data-dir='+profile],timeout:25000}:
    {args:[root],env:{...process.env,ZHIYE_TEST:'1',ZHIYE_TEST_DATA:profile,ZHIYE_TEST_ORIGIN:origin},timeout:25000});
  page=await app.firstWindow();await page.setViewportSize({width:1320,height:850});
  page.on('pageerror',error=>errors.push(error.message));
  await shown(page.getByRole('heading',{name:'我的书架',exact:true}));
  if(executablePath) {
    // Permit the local fixture only in this disposable test process.
    await app.evaluate(({app},origin)=>{
      const load=process.getBuiltinModule('node:module').createRequire(app.getAppPath()+'/package.json');
      const {SourceRegistry}=load('./desktop/book-sources.cjs'),{createFetcher}=load('./desktop/sources.cjs');
      const original=SourceRegistry.prototype.search;
      SourceRegistry.prototype.search=function(...args){this.fetchPage=createFetcher({localOrigin:origin});return original.apply(this,args);};
    },origin);
  }
  await page.evaluate(async defs=>{for(const source of await window.readerApi.sources())if(source.enabled)await window.readerApi.sourceEnabled(source.id,false);await window.readerApi.saveSources(JSON.stringify(defs),null);},['fast','slow'].map(name=>streamSource(origin,name)));
  fixture.state.books.set('fast:海边',[{title:'山间夜话',author:'丙',url:'/book/fast'}, {title:'海阔天边',author:'丙',url:'/book/fast-fuzzy'},
    {title:'海边的故事',author:'乙',url:'/book/fast-story'},...Array.from({length:35},(_,i)=>({title:'其他作品'+i,author:'丙',url:'/book/fast-'+i}))]);
  fixture.state.books.set('slow:海边',[{title:'海边',author:'甲',url:'/book/slow'}, {title:'海边的故事',author:'乙',url:'/book/slow-story'}]);
  fixture.state.hold.add('slow');await nav('在线搜书').click();
  await page.getByRole('searchbox',{name:'书名或作者'}).fill('海边');await page.locator('.online-search-form button').click();
  await shown(page.locator('.online-search-results > button').first());
  assert.equal(await page.locator('.online-search-results > button b').first().innerText(),'海边的故事');
  const anchor=page.locator('.online-search-results > button').filter({hasText:'其他作品12'});
  await anchor.evaluate(el=>{const screen=el.closest('.screen');screen.scrollTop+=el.getBoundingClientRect().top-screen.getBoundingClientRect().top-5;});
  const anchorTop=await anchor.evaluate(el=>el.getBoundingClientRect().top);
  fixture.release('slow');await shown(page.getByRole('button',{name:'搜索图书',exact:true}));
  if(!executablePath)assert.ok(Math.abs(await anchor.evaluate(el=>el.getBoundingClientRect().top)-anchorTop)<3,'late result keeps the visible card in place');
  const titles=page.locator('.online-search-results > button b,.book-source-group > summary b');
  assert.equal(await titles.first().innerText(),'海边');
  assert.equal(await titles.nth(2).innerText(),'海阔天边');
  if(!executablePath)await shown(page.getByText('模糊匹配 · 丙',{exact:true}));
  const group=page.locator('.book-source-group').filter({hasText:'海边的故事'});
  assert.match(await group.locator('summary').innerText(),/2 个书源/u);await group.locator('summary').click();
  assert.equal(await group.locator('button').count(),2);
  await group.locator('button').first().click();
  const modal=page.getByRole('dialog',{name:'导入图书'});await shown(modal.getByRole('heading',{name:'已识别 1 章'}));
  await modal.getByRole('button',{name:'关闭',exact:true}).click();
  await page.locator('.screen').evaluate(el=>{el.scrollTop=650;});
  const scroll=await page.locator('.screen').evaluate(el=>el.scrollTop),requests=fixture.state.requests.length;
  await nav('书架').click();await shown(page.getByRole('heading',{name:'我的书架',exact:true}));await nav('在线搜书').click();
  await shown(titles.first());assert.equal(await page.getByRole('searchbox',{name:'书名或作者'}).inputValue(),'海边');
  assert.ok(Math.abs(await page.locator('.screen').evaluate(el=>el.scrollTop)-scroll)<3);
  assert.equal(fixture.state.requests.length,requests);
  assert.equal(await titles.first().innerText(),'海边');
  await page.locator('.screen').evaluate(el=>{el.scrollTop=0;});
  if(!executablePath)await shown(page.getByText('书名完全匹配 · 甲',{exact:true}));
  await shown(page.getByRole('button',{name:'海边',exact:true}));
  await page.getByRole('button',{name:'清空搜索历史',exact:true}).click();
  assert.equal(await page.evaluate(()=>localStorage.getItem('online-search-history')),'[]');
  await mkdir(join(root,'test-results'),{recursive:true});await page.screenshot({path:join(root,'test-results',executablePath?'packaged-search-ranking.png':'161-search.png')});
  await nav('书源管理').click();await shown(page.getByText(/搜索成功 1 \/ 1/u).first());
  assert.deepEqual(errors,[]);
  console.log('PASS 相关性逐步重排、同书多源选择、模糊结果保留、返回保留查询与滚动、搜索历史清空');
}
run().catch(error=>{console.error(error);process.exitCode=1;}).finally(async()=>{
  if(app)await app.close().catch(()=>{});await fixture.close();
  if(profile){assert.ok(resolve(profile).startsWith(resolve(tmpdir())+sep)&&basename(profile).startsWith('zhiye-search160-'));await rm(profile,{recursive:true,force:true});}
});

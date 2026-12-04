const assert=require('node:assert/strict');
const {mkdtemp,mkdir,rm}=require('node:fs/promises');
const {tmpdir}=require('node:os');
const {resolve,join,basename,sep}=require('node:path');
const {_electron}=require('playwright');
const {searchStreamFixture,streamSource}=require('./search-stream-fixture.cjs');
const root=resolve(__dirname,'..'),fixture=searchStreamFixture(),errors=[];
const exeArg=process.argv.find(value=>value.startsWith('--exe='));
const executablePath=exeArg?resolve(exeArg.slice(6)):undefined;
let app,page,profile;
const button=name=>page.getByRole('button',{name,exact:true});
const shown=locator=>locator.waitFor({state:'visible',timeout:10000});
async function wait(check,label) {
  for(let i=0;i<100;i++) {if(await check())return;await new Promise(resolve=>setTimeout(resolve,50));}
  throw new Error('Timed out: '+label);
}
async function search(term) {
  await page.getByRole('searchbox',{name:'书名或作者'}).fill(term);
  const primary=page.locator('.online-search-form button');
  await primary.click();
}
async function main() {
  const origin=await fixture.start();
  profile=await mkdtemp(join(tmpdir(),'zhiye-search-stream-'));
  app=await _electron.launch(executablePath?{executablePath,args:['--user-data-dir='+profile],timeout:25000}:
    {args:[root],env:{...process.env,ZHIYE_TEST:'1',ZHIYE_TEST_DATA:profile,ZHIYE_TEST_ORIGIN:origin},timeout:25000});
  page=await app.firstWindow();await page.setViewportSize({width:1320,height:850});
  page.on('pageerror',error=>errors.push(error.message));
  await shown(page.getByRole('heading',{name:'我的书架',exact:true}));
  assert.equal(await page.evaluate(()=>window.readerApi.dataLocation()),profile);
  if(executablePath) {
    // Only this isolated test process permits the controlled localhost fixture.
    await app.evaluate(({app},origin)=>{
      const load=process.getBuiltinModule('node:module').createRequire(app.getAppPath()+'/package.json');
      const {SourceRegistry}=load('./desktop/book-sources.cjs');
      const {createFetcher}=load('./desktop/sources.cjs');
      const original=SourceRegistry.prototype.search;
      SourceRegistry.prototype.search=function(...args) {this.fetchPage=createFetcher({localOrigin:origin});return original.apply(this,args);};
    },origin);
  }
  await page.evaluate(async definitions=>{
    for(const source of await window.readerApi.sources())if(source.enabled)await window.readerApi.sourceEnabled(source.id,false);
    await window.readerApi.saveSources(JSON.stringify(definitions),null);
  },['slow','fast','failed'].map(name=>streamSource(origin,name)));
  await page.getByRole('navigation',{name:'主导航'}).getByRole('button',{name:'在线搜书',exact:true}).click();
  fixture.state.hold.add('slow');fixture.state.fail.add('failed');
  await search('先显示');
  const fast=page.locator('.online-search-results button').filter({hasText:'先显示 · fast'});
  await shown(fast);await shown(button('停止搜索'));
  await shown(page.getByText('1 个书源搜索失败',{exact:true}));
  assert.equal(await fast.isEnabled(),true);
  assert.equal(await page.getByRole('heading',{name:'没有找到图书',exact:true}).count(),0);
  await fast.click();
  const preview=page.getByRole('dialog',{name:'导入图书'});
  await shown(preview.getByRole('heading',{name:'已识别 1 章'}));
  await preview.getByRole('button',{name:'关闭',exact:true}).click();
  await shown(button('停止搜索'));
  await page.locator('.search-source-progress summary').click();
  await mkdir(join(root,'test-results'),{recursive:true});
  await page.screenshot({path:join(root,'test-results',executablePath?'packaged-progressive-search.png':'progressive-search.png')});
  fixture.release('slow');
  await shown(button('搜索图书'));
  assert.deepEqual(await page.locator('.online-search-results b').allTextContents(),['先显示 · fast','先显示 · slow']);
  console.log('PASS 慢源未完成时快源已显示且可预览，失败不阻挡，后到结果追加');

  fixture.state.fail.clear();
  const before=fixture.state.requests.filter(item=>item.name==='fast').length;
  await page.locator('.source-errors summary').click();
  await button('重试失败书源').click();
  await shown(page.locator('.online-search-results b').getByText('先显示 · failed',{exact:true}));
  await shown(button('搜索图书'));
  assert.equal(fixture.state.requests.filter(item=>item.name==='fast').length,before);
  assert.equal(await page.locator('.online-search-results button').count(),3);
  assert.equal(await page.locator('.source-errors').count(),0);
  console.log('PASS 仅重试失败书源，成功结果保留且不重复查询');

  fixture.state.hold.add('slow');
  await search('旧词');
  await shown(page.locator('.online-search-results b').getByText('旧词 · fast',{exact:true}));
  await search('新词');
  await shown(page.locator('.online-search-results b').getByText('新词 · fast',{exact:true}));
  fixture.release('slow','旧词');fixture.release('slow','新词');
  await shown(button('搜索图书'));
  assert.equal(await page.locator('.online-search-results button').count(),3);
  assert.ok((await page.locator('.online-search-results b').allTextContents()).every(title=>title.startsWith('新词')));
  console.log('PASS 搜索中换词重搜，旧请求取消，迟到结果不会混入新查询');

  await search('停止验收');
  await shown(page.locator('.online-search-results b').getByText('停止验收 · fast',{exact:true}));
  await button('停止搜索').click();
  await wait(()=>fixture.state.aborted.some(item=>item.keyword==='停止验收'),'cancelled request closed');
  fixture.release('slow');
  assert.match(await page.locator('.online-search-progress').innerText(),/搜索已停止/u);
  assert.ok(!(await page.locator('.online-search-results b').allTextContents()).some(title=>title.endsWith('slow')));
  assert.equal(await button('停止搜索').count(),0);
  console.log('PASS 停止搜索中止网络请求，保留已完成结果');

  for(const name of ['slow','fast','failed'])fixture.state.hold.add(name);
  await search('等待中');await shown(button('停止搜索'));
  assert.equal(await page.getByRole('heading',{name:'没有找到图书',exact:true}).count(),0);
  await page.getByRole('navigation',{name:'主导航'}).getByRole('button',{name:'书架',exact:true}).click();
  await shown(page.getByRole('heading',{name:'我的书架',exact:true}));
  await wait(()=>fixture.state.aborted.some(item=>item.keyword==='等待中'),'leaving cancels search');
  for(const name of ['slow','fast','failed'])fixture.release(name);
  await button('在线搜书').click();
  fixture.state.hold.add('catalog-fast');
  const term='潮声记';
  for(const [name,author] of [['fast','川舟'],['slow','川舟'],['failed','同名作者']]) {
    fixture.state.books.set(name+':'+term,[{title:term,author,url:'/book/'+name}]);
    fixture.state.catalogs.set(name,{title:term,chapters:[{title:'第一章 渐进验收',url:'/read/'+name}]});
  }
  await search(term);
  const paired=page.locator('.book-source-group').filter({hasText:term});
  await paired.locator('summary').click();
  const first=paired.getByRole('button').filter({hasText:'fast'});
  await first.click();
  await wait(()=>fixture.state.requests.some(item=>item.name==='catalog-fast'),'slow catalog requested');
  await button('取消预览').click();
  await wait(()=>fixture.state.aborted.some(item=>item.name==='catalog-fast'),'cancelled catalog request closed');
  assert.equal(await preview.count(),0);
  assert.equal(await first.isEnabled(),true);
  fixture.release('catalog-fast');
  await first.click();
  await shown(preview.getByRole('heading',{name:'已识别 1 章'}));
  await preview.getByRole('button',{name:'开始阅读',exact:true}).click();
  await shown(page.getByRole('heading',{name:term,exact:true}));
  console.log('PASS 慢目录可取消，连接已中断，搜索结果保留且可立即重新预览');

  const details=page.locator('.book-page');
  await details.getByRole('button',{name:'更换书源',exact:true}).click();
  const sourceDialog=page.getByRole('dialog',{name:'更换书源'});
  const candidates=sourceDialog.getByRole('region',{name:'在线候选书源'});
  await shown(candidates.getByRole('button',{name:'预览章节对照'}));
  await shown(candidates.getByText(/已完成 3 \/ 3/u));
  const switchCandidate=candidates.getByRole('listitem').filter({hasText:'slow'});
  assert.equal(await candidates.getByRole('listitem').count(),1);
  assert.equal(await sourceDialog.getByRole('heading',{name:'已保存的书源'}).count(),0);
  await page.screenshot({path:join(root,'test-results','source-switch-search.png')});
  await switchCandidate.getByRole('button',{name:'预览章节对照'}).click();
  const comparison=page.getByRole('dialog',{name:'换源对照'});
  await comparison.getByRole('button',{name:'确认切换',exact:true}).click();
  await shown(page.getByText('已切换当前书源',{exact:true}));
  await shown(sourceDialog.getByText(origin+'/book/slow',{exact:true}));
  const previous=sourceDialog.locator('.source-item').filter({hasText:origin+'/book/fast'});
  await previous.getByRole('button',{name:'预览章节对照'}).click();
  await comparison.getByRole('button',{name:'确认切换',exact:true}).click();
  await shown(sourceDialog.getByText(origin+'/book/fast',{exact:true}));
  console.log('PASS 自动搜同书候选，过滤当前来源和不同作者，直接确认换源，并可切回原来源');
  assert.deepEqual(errors,[]);
  console.log('PASS 等待中不误报无结果，离开页面取消查询，无页面报错');
}
main().catch(async error=>{
  console.error(error);process.exitCode=1;
  if(page)await page.screenshot({path:join(root,'test-results','progressive-search-failure.png')}).catch(()=>{});
}).finally(async()=>{
  if(app)await app.close().catch(()=>{});
  await fixture.close();
  if(profile) {
    assert.ok(resolve(profile).startsWith(resolve(tmpdir())+sep)&&basename(profile).startsWith('zhiye-search-stream-'));
    await rm(profile,{recursive:true,force:true});
  }
});

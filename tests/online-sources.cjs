const assert=require('node:assert/strict');
const {mkdtemp,realpath,mkdir,writeFile,readFile,rm}=require('node:fs/promises');
const {tmpdir}=require('node:os');
const {resolve,join,dirname,basename}=require('node:path');
const {_electron}=require('playwright');
const {sourceFixture,sourceDefinitions}=require('./source-fixture.cjs');

const root=resolve(__dirname,'..');
const fixture=sourceFixture();
const errors=[];
let app,page,profile,parent,origin;
const buttons=(label,scope=page)=>scope.getByRole('button',{name:label,exact:true});
const shown=target=>target.first().waitFor({state:'visible',timeout:12000});
const nav=label=>buttons(label,page.getByRole('navigation',{name:'主导航'}));
const modal=label=>page.getByRole('dialog',{name:label});

async function launch() {
  app=await _electron.launch({args:[root],env:{...process.env,ZHIYE_TEST:'1',ZHIYE_TEST_DATA:join(profile,'profile'),
    ZHIYE_TEST_ORIGIN:origin,ZHIYE_TEST_WEB_SEARCH:origin+'/web-results'},timeout:25000});
  page=await app.firstWindow();
  await page.setViewportSize({width:1320,height:850});
  page.on('pageerror',error=>errors.push(error.message));
  await shown(page.getByRole('heading',{name:'我的书架',exact:true}));
}

async function selectFile(kind,file) {
  await app.evaluate(({dialog},{kind,file})=>{
    if(kind==='open')dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});
    if(kind==='save')dialog.showSaveDialog=async()=>({canceled:false,filePath:file});
  },{kind,file});
}

async function search() {
  await page.getByRole('searchbox',{name:'书名或作者'}).fill('海边');
  await buttons('搜索图书').click();
  await shown(page.locator('.online-search-results button').first());
  await shown(buttons('搜索图书'));
}

async function disableSource(name) {
  const label='启用 '+name;
  const checkbox=page.getByRole('checkbox',{name:label,exact:true});
  assert.equal(await checkbox.isChecked(),true);
  await checkbox.click();
  // 启停经异步 IPC 持久化，等待 React 回写状态，而非假定点击后立即完成。
  await page.waitForFunction(label=>{
    const input=Array.from(document.querySelectorAll('input[type="checkbox"]')).find(el=>el.getAttribute('aria-label')===label);
    return input&&!input.checked&&!input.disabled;
  },label);
}

async function run() {
  parent=await realpath(tmpdir());
  profile=await mkdtemp(join(parent,'zhiye-sources-test-'));
  origin=await fixture.start();
  const {css,json}=sourceDefinitions(origin);
  await launch();
  await nav('书源管理').click();
  await disableSource('速读谷');
  await buttons('删除 速读谷').click();
  await buttons('确认删除',modal('删除书源')).click();
  await shown(buttons('恢复内置书源'));
  assert.equal(await page.getByRole('heading',{name:'速读谷',exact:true}).count(),0);
  await buttons('恢复内置书源').click();
  await shown(page.getByRole('heading',{name:'速读谷',exact:true}));
  await disableSource('速读谷');
  await buttons('链接导入').click();
  const suite=modal('链接导入书源');
  await suite.getByRole('textbox',{name:'书源链接'}).fill(origin+'/share-many');
  await buttons('导入链接',suite).click();
  await shown(page.getByText(/51 个已导入为停用/u));
  const filter=page.getByRole('searchbox',{name:'筛选书源'});
  await filter.fill('套装');
  await buttons('全选筛选结果').click();
  await shown(page.getByText('已选 51 个',{exact:true}));
  await buttons('下一页').click();
  const last=page.getByRole('checkbox',{name:'选中 套装 50',exact:true});
  assert.equal(await last.isChecked(),true);
  await last.uncheck();
  await shown(page.getByText('已选 50 个',{exact:true}));
  await buttons('启用选中').click();
  await shown(page.getByText('已启用 50 个书源',{exact:true}));
  assert.equal(await page.getByRole('checkbox',{name:'启用 套装 50',exact:true}).isChecked(),false);
  await buttons('停用选中').click();
  await shown(page.getByText('已停用 50 个书源',{exact:true}));
  await buttons('删除选中').click();
  await buttons('取消',modal('删除书源')).click();
  await shown(page.getByText('已选 50 个',{exact:true}));
  await buttons('删除选中').click();
  await buttons('确认删除',modal('删除书源')).click();
  await shown(page.getByText('已删除 50 个书源',{exact:true}));
  await shown(buttons('删除 套装 50'));
  assert.equal(await page.locator('.source-row').count(),1);
  await buttons('删除 套装 50').click();
  await buttons('确认删除',modal('删除书源')).click();
  await shown(page.getByRole('heading',{name:'没有匹配的书源'}));
  console.log('PASS 筛选后跨页全选、独立勾选、批量启停、取消删除、批量删除、单条删除和恢复内置书源');
  const auditIds=await page.evaluate(async ({css,origin})=>{
    const api=window.readerApi;
    const definitions=['目录失败','未命中','未测试'].map(name=>({...css,
      bookSourceName:'停用验收 '+name,bookSourceUrl:origin+'/audit/'+encodeURIComponent(name),
      searchUrl:origin+'/css/search?q={{key}}',
      ruleToc:{...css.ruleToc,chapterList:'.missing-directory'}
    }));
    const result=await api.saveSources(JSON.stringify(definitions),null);
    const ids=result.items.filter(item=>item.name.startsWith('停用验收')).map(item=>item.id);
    await api.testSource(result.items.find(item=>item.name==='停用验收 目录失败').id,'海边');
    await api.testSource(result.items.find(item=>item.name==='停用验收 未命中').id,'无此作品');
    return ids;
  },{css,origin});
  await nav('书架').click();
  await nav('书源管理').click();
  await filter.fill('停用验收');
  await shown(page.getByText(/目录测试失败/u));
  await page.getByRole('button',{name:'一键停用不可用书源（1）',exact:true}).click();
  await shown(page.getByText('已停用 1 个不可用书源',{exact:true}));
  assert.equal(await page.getByRole('checkbox',{name:'启用 停用验收 目录失败',exact:true}).isChecked(),false);
  assert.equal(await page.getByRole('checkbox',{name:'启用 停用验收 未命中',exact:true}).isChecked(),true);
  assert.equal(await page.getByRole('checkbox',{name:'启用 停用验收 未测试',exact:true}).isChecked(),true);
  await page.screenshot({path:join(root,'test-results','disable-unusable-sources.png')});
  await page.evaluate(ids=>window.readerApi.deleteSources(ids),auditIds);
  console.log('PASS 一键停用已确认目录失败书源，保留未命中与未测试书源，可手动恢复启用');
  await nav('在线搜书').click();
  await page.getByRole('searchbox',{name:'书名或作者'}).fill('纸上航线');
  await buttons('搜索网页').click();
  await shown(page.getByRole('heading',{name:'「纸上航线」网页结果',exact:true}));
  await page.locator('.online-search-results button').filter({hasText:'样例坏结果'}).click();
  await shown(page.getByRole('alert').getByText(/HTTP 503/u));
  await page.locator('.online-search-results button').filter({hasText:'小说目录'}).click();
  const webImport=modal('导入图书');
  await shown(webImport.getByRole('heading',{name:'已识别 2 章'}));
  await buttons('保存为书源',webImport).click();
  await shown(webImport.getByText(/保存到书源管理/u));
  await webImport.getByRole('spinbutton',{name:'结束章节'}).fill('1');
  await buttons('加入书架',webImport).click();
  await shown(page.getByText(/2 章 · 1 章已离线/u));
  console.log('PASS 零书源网页搜索，失败结果恢复，目录预览、保存成可搜索书源并下载');
  await nav('书源管理').click();
  await buttons('链接导入').click();
  const importLink=modal('链接导入书源');
  await importLink.getByRole('textbox',{name:'书源链接'}).fill('legado://import/bookSource?src='+encodeURIComponent(origin+'/share'));
  await importLink.getByRole('searchbox',{name:'只导入匹配的书源（选填）'}).fill('海湾 CSS');
  await buttons('导入链接',importLink).click();
  await shown(page.getByRole('heading',{name:'海湾 CSS',exact:true}));
  console.log('PASS 粘贴「阅读」链接，筛选并导入 JSON');
  await buttons('添加书源').click();
  await modal('添加书源').getByRole('textbox',{name:'书源 JSON'}).fill(JSON.stringify(css));
  await buttons('保存书源',modal('添加书源')).click();
  await shown(page.getByRole('heading',{name:'海湾 CSS',exact:true}));

  const file=join(profile,'sources.json');
  const scripted={...css,bookSourceName:'脚本示例',bookSourceUrl:origin+'/legacy-app-js/',searchUrl:'@js:java.ajax("https://example.com/")'};
  const broken={...css,bookSourceName:'失败示例',bookSourceUrl:origin+'/broken/',searchUrl:'/unavailable'};
  await writeFile(file,JSON.stringify([css,json,scripted,broken,{bookSourceName:'错误结构'}]));
  await selectFile('open',file);
  await buttons('导入 JSON').click();
  await shown(page.getByText(/新增 3 个，更新 0 个，重复 1 个/u));
  assert.equal(await page.getByRole('checkbox',{name:'启用 脚本示例',exact:true}).isEnabled(),false);
  await buttons('编辑 海湾 JSON').click();
  await modal('编辑 海湾 JSON').getByRole('textbox',{name:'书源 JSON'}).fill(JSON.stringify({...json,bookSourceName:'海湾 API'}));
  await buttons('保存书源',modal('编辑 海湾 JSON')).click();
  await shown(page.getByRole('heading',{name:'海湾 API',exact:true}));
  const exportPath=join(profile,'export.json');
  await selectFile('save',exportPath);
  await buttons('导出全部').click();
  await shown(page.getByText('已导出书源 JSON',{exact:true}));
  const exported=JSON.parse(await readFile(exportPath,'utf8'));
  assert.equal(exported.find(item=>item.bookSourceName==='海湾 API').otherLegacyField.keep,'原样往返');
  assert.equal(exported.find(item=>item.bookSourceName==='速读谷').enabled,false);
  console.log('PASS 添加、文件导入、去重、编辑、启停、原格式导出');

  await disableSource('海湾 CSS');
  await buttons('测试 海湾 CSS').click();
  let testing=modal('测试 海湾 CSS');
  await testing.getByRole('searchbox',{name:'测试书名或作者'}).fill('海边');
  await buttons('开始测试',testing).click();
  await shown(testing.getByRole('heading',{name:'完整测试通过'}));
  await shown(testing.getByText('目录 · 通过 · 2 章',{exact:true}));
  await shown(testing.getByText('正文 · 通过 · 3 段',{exact:true}));
  await buttons('启用此书源',testing).click();
  await shown(page.getByText('已启用 海湾 CSS',{exact:true}));
  await buttons('关闭',testing).click();
  await buttons('测试 失败示例').click();
  testing=modal('测试 失败示例');
  await testing.getByRole('searchbox',{name:'测试书名或作者'}).fill('海边');
  await buttons('开始测试',testing).click();
  await shown(testing.getByText(/搜索 · 失败 · 书源返回 HTTP 503/u));
  await buttons('关闭',testing).click();

  await nav('在线搜书').click();
  await search();
  await shown(page.locator('.online-search-results').getByText('海边的纸船',{exact:true}));
  await shown(page.locator('.online-search-results').getByText('海边的索引',{exact:true}));
  await shown(page.getByText('1 个书源搜索失败',{exact:true}));
  await page.getByRole('combobox',{name:'搜索范围'}).selectOption({label:'海湾 CSS'});
  await search();
  await shown(page.getByRole('heading',{name:'「海边」1 条结果',exact:true}));
  await page.locator('.online-search-results button').click();
  const importing=modal('导入图书');
  await shown(importing.getByRole('heading',{name:'已识别 2 章'}));
  await importing.getByRole('spinbutton',{name:'结束章节'}).fill('1');
  await buttons('加入书架',importing).click();
  await shown(page.locator('.book-page').getByText(/2 章 · 1 章已离线/u));
  console.log('PASS 测试分阶段，跨源搜索、失败隔离、单源筛选、预览和选章下载');

  await nav('书源管理').click();
  await disableSource('海湾 CSS');
  await nav('在线搜书').click();
  await search();
  assert.equal(await page.locator('.online-search-results').getByText('海边的纸船',{exact:true}).count(),0);
  await nav('书源管理').click();
  await buttons('链接导入').click();
  const scriptedImport=modal('链接导入书源');
  await scriptedImport.getByRole('textbox',{name:'书源链接'}).fill(origin+'/share-js');
  await buttons('导入链接',scriptedImport).click();
  await shown(page.getByRole('heading',{name:'雾港脚本书源'}));
  await buttons('测试 雾港脚本书源').click();
  const scriptedTest=modal('测试 雾港脚本书源');
  await scriptedTest.getByRole('searchbox',{name:'测试书名或作者'}).fill('雾港');
  await buttons('开始测试',scriptedTest).click();
  await shown(scriptedTest.getByRole('heading',{name:'完整测试通过'}));
  await buttons('关闭',scriptedTest).click();
  await nav('在线搜书').click();
  await page.getByRole('combobox',{name:'搜索范围'}).selectOption({label:'雾港脚本书源'});
  await page.getByRole('searchbox',{name:'书名或作者'}).fill('雾港');
  await buttons('搜索图书').click();
  await page.locator('.online-search-results button').click();
  await shown(importing.getByRole('heading',{name:'已识别 2 章'}));
  await importing.getByRole('spinbutton',{name:'结束章节'}).fill('1');
  await buttons('加入书架',importing).click();
  await shown(page.locator('.book-page').getByText(/2 章 · 1 章已离线/u));
  await nav('在线搜书').click();
  await mkdir(join(root,'test-results'),{recursive:true});
  await page.screenshot({path:join(root,'test-results','online-search.png')});
  await nav('书源管理').click();
  await page.screenshot({path:join(root,'test-results','source-manager.png')});
  await app.close();app=null;
  await fixture.close();
  await launch();
  await buttons('打开作品 海边的纸船').click();
  await buttons('开始阅读').click();
  await shown(page.locator('.reader-article p').getByText('第二页的完整内容。',{exact:true}));
  await buttons('返回书架',page.locator('.reader-top')).click();
  await buttons('打开作品 纸上航线').click();
  await buttons('开始阅读').click();
  await shown(page.locator('.reader-article p').getByText(/fresh\/chapter-1 的离线验收正文/u));
  await buttons('返回书架',page.locator('.reader-top')).click();
  await buttons('打开作品 雾港的回信').click();
  await buttons('开始阅读').click();
  await shown(page.locator('.reader-article p').getByText('这段正文经 Legado 脚本读取。',{exact:true}));
  assert.deepEqual(errors,[]);
  console.log('PASS 停用书源从在线搜索排除；停站并重启后仍可阅读已保存的两页正文');
  console.log('PASS 原始 Legado 脚本通过链接导入、搜索、目录和下载，停站重启后可离线阅读');
}

run().catch(async error=>{
  console.error(error,errors);
  if(page) await page.screenshot({path:join(root,'test-results','source-failure.png')}).catch(()=>{});
  process.exitCode=1;
}).finally(async()=>{
  if(app)await app.close().catch(()=>{});
  await fixture.close().catch(()=>{});
  if(profile) {
    const target=await realpath(profile);
    if(dirname(target)===parent&&basename(target).startsWith('zhiye-sources-test-'))await rm(target,{recursive:true,force:true});
  }
});

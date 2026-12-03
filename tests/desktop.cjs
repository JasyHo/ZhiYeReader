const assert = require('node:assert/strict');
const { mkdtemp, mkdir, writeFile, readFile, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { _electron } = require('playwright');
const { novelFixture,coverPng } = require('./fixture.cjs');
const { parseEpub } = require('../desktop/epub.cjs');

const root=resolve(__dirname,'..');
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const outputs=resolve(root,'test-results');
const web=novelFixture();
let electron;
let page;
let scratch;
let chapterPosition;
const failures=[];

function log(label) {console.log('PASS '+label);}
const button=(label,scope=page)=>scope.getByRole('button',{name:label,exact:true});
const visible=locator=>locator.first().waitFor({state:'visible',timeout:12000});

async function waitFor(check,label) {
  for(let i=0;i<80;i++) {
    if(await check()) return;
    await wait(120);
  }
  throw new Error('Timed out: '+label);
}

async function launch(origin) {
  electron=await _electron.launch({
    args:[root],
    env:{...process.env,ZHIYE_TEST:'1',ZHIYE_TEST_DATA:join(scratch,'profile'),ZHIYE_TEST_ORIGIN:origin},
    timeout:25000
  });
  page=await electron.firstWindow();
  // CI 的桌面可能小于应用默认窗口；固定视口以验收桌面排版。
  await page.setViewportSize({width:1320,height:850});
  page.on('pageerror',error=>failures.push(error.message));
  page.on('dialog',value=>void value.dismiss());
  await page.waitForLoadState('networkidle');
  await visible(page.getByRole('heading',{name:'我的书架',exact:true}));
}

async function leaveReader() {
  await button('书架',page.locator('.reader-top')).click();
  await visible(page.getByRole('heading',{name:'章节目录',exact:true}));
}

async function selectedParagraph() {
  return page.locator('.reader-scroll').evaluate(scroller=>{
    const y=scroller.getBoundingClientRect().top+19;
    const element=Array.from(scroller.querySelectorAll('[data-paragraph]')).find(row=>row.getBoundingClientRect().bottom>y);
    return Number(element?.dataset.paragraph ?? 0);
  });
}

async function dialogStub(kind,filename) {
  await electron.evaluate(({dialog},{kind,filename})=>{
    if(kind==='open') dialog.showOpenDialog=async()=>({canceled:false,filePaths:Array.isArray(filename)?filename:[filename]});
    if(kind==='save') dialog.showSaveDialog=async()=>({canceled:false,filePath:filename});
    if(kind==='confirm') dialog.showMessageBox=async()=>({response:1});
  },{kind,filename});
}

async function openWeb(url, end=1) {
  await button('导入图书').first().click();
  const dialog=page.getByRole('dialog',{name:'导入图书'});
  await button('小说链接',dialog).click();
  await dialog.getByRole('textbox',{name:'小说链接'}).fill(url);
  await button('解析目录',dialog).click();
  await visible(dialog.getByRole('heading',{name:/已识别 \d+ 章/u}));
  await dialog.getByRole('spinbutton',{name:'结束章节'}).fill(String(end));
  await button('加入书架',dialog).click();
  await visible(page.getByRole('heading',{name:'章节目录',exact:true}));
}

async function run() {
  await mkdir(outputs,{recursive:true});
  scratch=await mkdtemp(join(tmpdir(),'zhiye-e2e-'));
  const origin=await web.start();
  await launch(origin);
  await page.evaluate(async()=>{
    const saved=await window.readerApi.style(null);
    await window.readerApi.saveStyle(null,{...saved.style,preloadCount:0});
  });
  await button('添加示例小说').click();
  await visible(page.getByRole('heading',{name:'雨停之前',exact:true}));
  await button('返回').click();
  await visible(button('打开作品 雨停之前'));
  await page.screenshot({path:join(outputs,'bookshelf.png')});
  await button('切换列表视图').click();
  assert.equal(await page.locator('.list-view').count(),1);
  await page.getByRole('searchbox',{name:'搜索书架'}).fill('无匹配书名');
  await visible(page.getByRole('heading',{name:'没有匹配的书'}));
  await page.getByRole('searchbox',{name:'搜索书架'}).fill('');
  log('空库启动、示例入库、封面/列表、书架搜索');

  const file=join(scratch,'测试长篇.txt');
  const long=Array.from({length:150},(_,i)=>'第'+(i+1)+'段。河面起了风，这是可以定位的中文段落，钥匙和回信都夹在同一页里。').join('\r\n\r\n');
  await writeFile(file,'\ufeff第一章 江边\r\n'+long+'\r\n第二章 信纸\r\n这一章适合验证章节跳转。');
  await button('导入图书').first().click();
  await page.locator('.dropzone').evaluate(target=>{
    const dataTransfer=new DataTransfer();
    dataTransfer.items.add(new File(['第一章 远山\n拖入文件测试正文。'],'拖拽导入.txt',{type:'text/plain'}));
    target.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer}));
  });
  await visible(page.getByRole('heading',{name:'已识别 1 章'}));
  await button('关闭',page.getByRole('dialog',{name:'导入图书'})).click();
  await dialogStub('open',file);
  await button('导入图书').first().click();
  let dialog=page.getByRole('dialog',{name:'导入图书'});
  await dialog.getByRole('button',{name:/选择文件或拖到这里/u}).click();
  await visible(dialog.getByRole('heading',{name:'已识别 2 章'}));
  await dialog.getByRole('textbox',{name:'作者'}).fill('测试作者');
  await button('加入书架',dialog).click();
  await visible(page.getByRole('heading',{name:'测试长篇',exact:true}));
  await button('编辑书籍').click();
  dialog=page.getByRole('dialog',{name:'编辑书籍'});
  await dialog.getByRole('textbox',{name:'分类'}).fill('测试分类');
  await dialog.getByRole('textbox',{name:'简介'}).fill('手动填写的本地书简介。');
  await dialog.locator('input[type=file]').setInputFiles({name:'封面.png',mimeType:'image/png',buffer:coverPng});
  await button('保存',dialog).click();
  await visible(page.getByText('本地 TXT / 测试分类',{exact:true}));
  await visible(page.getByText('手动填写的本地书简介。',{exact:true}));
  await waitFor(()=>page.locator('.book-hero img').evaluateAll(images=>images.some(img=>img.naturalWidth>0)),'local cover decoded');
  await button('置顶').click();
  await visible(button('取消置顶'));
  await page.locator('.book-tools').getByRole('combobox',{name:'阅读状态'}).selectOption('later');
  await button('返回').click();
  await button('待读').click();
  await visible(button('打开作品 测试长篇'));
  await button('发现',page.getByRole('navigation',{name:'主导航'})).click();
  await button('最近更新').click();
  await visible(page.locator('.online-list').getByText('线上发现示例',{exact:true}));
  await button('完本作品').click();
  await visible(page.locator('.online-list').getByText('线上发现示例',{exact:true}));
  await page.locator('.online-list button').first().click();
  await visible(page.getByRole('dialog',{name:'导入图书'}));
  await button('关闭',page.getByRole('dialog',{name:'导入图书'})).click();
  await page.getByRole('combobox',{name:'按分类筛选'}).selectOption('测试分类');
  await visible(page.locator('.discover-list button strong').getByText('测试长篇',{exact:true}));
  await page.getByRole('combobox',{name:'按来源筛选'}).selectOption('txt');
  await page.locator('.discover-list button strong').getByText('测试长篇',{exact:true}).click();
  await page.getByRole('searchbox',{name:'搜索目录'}).fill('信纸');
  assert.equal(await page.locator('.chapter-open').count(),1);
  await page.getByRole('searchbox',{name:'搜索目录'}).fill('');
  await page.getByRole('combobox',{name:'目录顺序'}).selectOption('desc');
  assert.match(await page.locator('.chapter-open').first().innerText(),/第二章/u);
  log('TXT 文件选择、预览、元数据、状态、置顶、发现筛选与目录排序');

  await button('开始阅读').click();
  await visible(page.locator('.reader-article h1').getByText('第一章 江边'));
  await visible(page.locator('.chapter-metadata').getByText('测试作者',{exact:true}));
  await visible(page.locator('.chapter-metadata').getByText('测试长篇',{exact:true}));
  assert.match(await page.locator('.chapter-metadata [title="正文字数（不含空白）"]').innerText(),/^\d+字$/u);
  assert.equal(await page.locator('.chapter-metadata [title="章节更新时间"]').count(),0);
  await electron.evaluate(async({clipboard})=>{global.__originalClipboardText=await clipboard.readText();global.__clipboardSaved=true;const write=clipboard.writeText.bind(clipboard);clipboard.writeText=async text=>{await write(text);global.__copiedText=text;};});
  async function selectQuote() {
    await page.locator('[data-paragraph="0"]').evaluate(el=>{
      const node=el.firstChild,offset=node.textContent.indexOf('钥匙'),range=document.createRange();
      range.setStart(node,offset);range.setEnd(node,offset+2);const selected=window.getSelection();selected.removeAllRanges();selected.addRange(range);
      el.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:400,clientY:300}));
    });
  }
  await selectQuote();await page.getByRole('menuitem',{name:'复制选中文字',exact:true}).click();
  await waitFor(async()=>await electron.evaluate(()=>global.__copiedText==='钥匙'),'native clipboard write receives selection');
  await electron.evaluate(async({clipboard})=>{await clipboard.writeText(global.__originalClipboardText);global.__clipboardSaved=false;});
  await selectQuote();await page.getByRole('menuitem',{name:'添加笔记',exact:true}).click();
  let quoteDialog=page.getByRole('dialog',{name:'添加书签'});
  await visible(quoteDialog.getByText('钥匙',{exact:true}));
  await quoteDialog.getByRole('textbox',{name:'笔记（可选）'}).fill('右键选文笔记');await button('保存书签',quoteDialog).click();
  assert.equal(await page.evaluate(async()=>{
    const book=(await window.readerApi.books()).find(row=>row.title==='测试长篇'),marks=await window.readerApi.marks(book.id),mark=marks.find(row=>row.note==='右键选文笔记');
    const quote=mark.quote;await window.readerApi.deleteMark(book.id,mark.id);return quote;
  }),'钥匙');
  await page.locator('.reader-scroll').evaluate(el=>{el.scrollTop=el.scrollHeight*0.35;});
  await wait(210);
  const before=await selectedParagraph();
  const normalWidth=await page.locator('.reader-scroll').evaluate(el=>el.clientWidth);
  assert.ok(before>20,'long TXT should scroll to middle');
  await button('阅读设置').click();
  const panel=page.getByRole('complementary',{name:'阅读设置面板'});
  await waitFor(()=>page.locator('.reader-scroll').evaluate(el=>el.clientWidth).then(width=>width<normalWidth),'settings reserve space beside text');
  await panel.getByRole('combobox',{name:'字体'}).selectOption('kai');
  await panel.getByRole('slider',{name:'字号',exact:true}).fill('27');
  await panel.getByRole('slider',{name:'行距',exact:true}).fill('2.15');
  await panel.getByRole('slider',{name:'段距',exact:true}).fill('1.25');
  await panel.getByRole('slider',{name:'正文宽度',exact:true}).fill('620');
  await panel.getByRole('checkbox',{name:'首行缩进'}).uncheck();
  await button('深色',panel).click();
  await waitFor(()=>page.locator('.reader').evaluate(el=>el.classList.contains('theme-night')),'night theme');
  const values=await page.locator('.reader-article p').first().evaluate(el=>{
    const computed=getComputedStyle(el);
    return {font:computed.fontFamily,size:computed.fontSize,line:Number.parseFloat(computed.lineHeight),
      gap:Number.parseFloat(computed.marginBottom),indent:computed.textIndent,bg:getComputedStyle(el.closest('.reader')).backgroundColor};
  });
  assert.match(values.font,/KaiTi/u);
  assert.equal(values.size,'27px');
  assert.ok(Math.abs(values.line-58.05)<0.1);
  assert.equal(values.gap,33.75);
  assert.equal(values.indent,'0px');
  assert.equal(values.bg,'rgb(32, 38, 50)');
  assert.ok(Math.abs((await selectedParagraph())-before)<=1,'typography must keep the visible paragraph');
  await page.screenshot({path:join(outputs,'reader-settings.png')});
  const backgroundInput=panel.getByLabel('背景图片文件');
  await backgroundInput.setInputFiles({name:'损坏.png',mimeType:'image/png',buffer:Buffer.from('invalid image')});
  await visible(panel.getByRole('alert'));
  assert.match(await page.locator('.reader').getAttribute('class'),/theme-night/u);
  await backgroundInput.setInputFiles({name:'背景.png',mimeType:'image/png',buffer:coverPng});
  await waitFor(()=>page.locator('.reader').evaluate(el=>el.classList.contains('theme-custom')),'custom background uploaded');
  assert.match(await page.locator('.reader-scroll').evaluate(el=>getComputedStyle(el).backgroundImage),/data:image\/png;base64/u);
  assert.ok(Math.abs((await selectedParagraph())-before)<=1,'background upload keeps paragraph');
  await button('移除图片',panel).click();
  await waitFor(()=>page.locator('.reader').evaluate(el=>el.classList.contains('theme-paper')),'remove custom background');
  await backgroundInput.setInputFiles({name:'背景.png',mimeType:'image/png',buffer:coverPng});
  await waitFor(()=>page.locator('.reader').evaluate(el=>el.classList.contains('theme-custom')),'background uploaded again');
  await panel.getByRole('checkbox',{name:'仅对这本书生效'}).check();
  await button('浅绿',panel).click();
  await button('自定义',panel).click();
  await panel.getByRole('combobox',{name:'阅读模式'}).selectOption('page');
  await button('关闭侧栏').click();
  await page.locator('.reader-scroll').focus();
  await page.keyboard.press('ArrowRight');
  await waitFor(async()=>await selectedParagraph()>before,'page mode traverses text');
  await button('全屏',page.getByRole('navigation',{name:'阅读工具'})).click();
  await waitFor(()=>electron.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].isFullScreen()),'enter fullscreen');
  await button('全屏',page.getByRole('navigation',{name:'阅读工具'})).click();
  await waitFor(async()=>!await electron.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].isFullScreen()),'exit fullscreen');
  log('字体、字号、行距、段距、正文宽度、背景、缩进、单书样式、逐屏、全屏和位置保持');

  await page.evaluate(()=>{
    window.__spoken=[];
    speechSynthesis.speak=utterance=>window.__spoken.push(utterance.text);
    speechSynthesis.cancel=()=>window.__spoken.push('STOP');
  });
  await button('朗读').click();
  await visible(button('停止朗读'));
  assert.match((await page.evaluate(()=>window.__spoken))[0],/中文段落/u);
  await button('停止朗读').click();
  assert.equal((await page.evaluate(()=>window.__spoken)).at(-1),'STOP');
  await button('书签和笔记').click();
  await button('添加书签',page.getByRole('complementary',{name:'书签面板'})).click();
  dialog=page.getByRole('dialog',{name:'添加书签'});
  await dialog.getByRole('textbox',{name:'笔记（可选）'}).fill('夜读记号');
  await button('保存书签',dialog).click();
  await visible(page.getByText('夜读记号',{exact:true}));
  await button('删除书签',page.getByRole('complementary',{name:'书签面板'})).click();
  await visible(page.getByRole('heading',{name:'还没有书签'}));
  await button('书内搜索').click();
  await page.getByRole('searchbox',{name:'书内关键词'}).fill('钥匙');
  await button('执行搜索').click();
  await visible(page.locator('.results button').first());
  assert.equal(await page.locator('.reader-highlight').count(),150);
  await button('下一处').click();await waitFor(async()=>Math.abs(await selectedParagraph()-1)<=1,'next highlighted occurrence');
  await button('上一处').click();await waitFor(async()=>await selectedParagraph()===0,'previous highlighted occurrence');
  await page.locator('.results button').nth(5).click();
  await waitFor(async()=>Math.abs((await selectedParagraph())-5)<=1,'search jump');
  await page.screenshot({path:join(outputs,'reader160-search-highlight.png')});
  await button('目录',page.getByRole('navigation',{name:'阅读工具'})).click();
  const order=page.getByRole('combobox',{name:'目录顺序'});
  assert.equal(await order.inputValue(),'desc');
  assert.match(await page.locator('.reader-toc button').first().innerText(),/第二章/u);
  await order.selectOption('asc');
  assert.match(await page.locator('.reader-toc button').first().innerText(),/第一章/u);
  await page.getByRole('searchbox',{name:'搜索章节'}).fill('信纸');
  await page.locator('.reader-toc button').first().click({button:'right'});
  await page.getByRole('menuitem',{name:'标记为已读',exact:true}).click();
  await visible(page.locator('.reader-toc .toc-read'));
  await page.locator('.reader-toc button').first().click({button:'right'});
  await page.getByRole('menuitem',{name:'标记为未读',exact:true}).click();
  await waitFor(async()=>await page.locator('.reader-toc .toc-read').count()===0,'context marks chapter unread');
  await page.locator('.reader-toc button').first().click();
  await visible(page.locator('.reader-article h1').getByText('第二章 信纸'));
  await visible(page.getByRole('complementary',{name:'目录面板'}));
  assert.equal(await page.getByRole('searchbox',{name:'搜索章节'}).inputValue(),'信纸');
  assert.equal(await order.inputValue(),'asc');
  assert.equal(await page.locator('.reader-toc .selected [aria-label="已下载"]').count(),1);
  assert.equal(await page.locator('.reader-toc .selected .chapter-word-count').innerText(),'12字');
  await button('上一章',page.locator('.reader-bottom')).click();
  await visible(page.locator('.reader-article h1').getByText('第一章 江边'));
  await visible(page.getByRole('complementary',{name:'目录面板'}));
  await button('关闭侧栏').click();
  await page.locator('.reader-scroll').evaluate(el=>{el.scrollTop=el.scrollHeight*0.51;});
  await wait(380);
  chapterPosition=await selectedParagraph();
  log('书内中文搜索跳转、保存书签和笔记、查目录、上一章');

  await leaveReader();
  await visible(page.getByText(/继续读 第一章 江边 · 目录第 1 \/ 2 项 · 本章 \d+%/u));
  const epub=join(scratch,'导出图书.epub');
  await dialogStub('save',epub);
  await button('导出').click();
  await button('导出 EPUB').click();
  await visible(page.getByText('已导出 EPUB',{exact:true}));
  assert.equal(parseEpub(await readFile(epub),'').chapters.length,2);
  const txt=join(scratch,'导出图书.txt');
  await dialogStub('save',txt);
  await button('导出').click();
  await button('导出 TXT').click();
  await visible(page.getByText('已导出 TXT',{exact:true}));
  assert.match((await readFile(txt,'utf8')),/第二章 信纸/u);
  await dialogStub('open',epub);
  await button('导入图书').first().click();
  dialog=page.getByRole('dialog',{name:'导入图书'});
  await dialog.getByRole('button',{name:/选择文件或拖到这里/u}).click();
  await visible(dialog.getByRole('heading',{name:'已识别 2 章'}));
  await dialog.getByRole('textbox',{name:'书名'}).fill('EPUB 往返');
  await button('加入书架',dialog).click();
  await visible(page.getByRole('heading',{name:'EPUB 往返',exact:true}));
  log('TXT 和 EPUB 导出，EPUB 从桌面窗口重新导入');

  await openWeb(origin+'/novel',2);
  await visible(page.getByText(/3 章 · 2 章已离线/u));
  await visible(page.getByText('暂无简介，可在「编辑书籍」补充。',{exact:true}));
  web.state.metadata=true;
  await button('返回').click();
  await button('全部').click();
  await button('打开作品 离线演示小说').click();
  await visible(page.locator('.book-synopsis').getByText(/这是原站简介。/u));
  await waitFor(()=>page.locator('.book-hero img').evaluateAll(images=>images.some(img=>img.naturalWidth>0)),'web cover auto-filled');
  await page.screenshot({path:join(outputs,'book-details.png')});
  web.state.count=4;
  await button('检查更新').click();
  await visible(page.getByText('新增 1 章',{exact:true}));
  web.state.fail.add(3);
  await button('下载剩余章节').click();
  await button('下载与更新',page.getByRole('navigation',{name:'主导航'})).click();
  await visible(page.locator('.job [data-state=failed]'));
  await waitFor(()=>button('重试失败').isEnabled(),'failed job');
  web.state.fail.clear();
  await button('重试失败').click();
  await waitFor(async()=>await page.locator('.job [data-state=done]').count()===4,'retry finishes');
  await button('检查书架更新').click();
  await visible(page.getByText('暂无新章',{exact:true}));
  await button('清除已完成').click();
  await visible(page.getByRole('heading',{name:'没有匹配的下载任务'}));
  log('网页预览和按范围下载、增量追更、失败重试、清除已完成任务');

  await button('书架',page.getByRole('navigation',{name:'主导航'})).click();
  if(await button('全部').count()) await button('全部').click();
  await button('打开作品 离线演示小说').click();
  await button('备用书源').click();
  dialog=page.getByRole('dialog',{name:'备用书源'});
  await dialog.getByRole('textbox',{name:'备用目录链接'}).fill(origin+'/other');
  await button('验证并添加',dialog).click();
  await visible(button('切换',dialog));
  await button('切换',dialog).click();
  await visible(page.getByText('已切换当前书源',{exact:true}));
  await button('关闭',dialog).click();
  await button('开始阅读').click();
  await visible(page.locator('.reader-article h1').getByText('第1章 雾中的来信'));
  assert.equal(await page.locator('[data-paragraph]').count(),50);
  await visible(page.locator('.chapter-metadata').getByText('2026-10-10 09:00',{exact:true}));
  await page.screenshot({path:join(outputs,'reader-chapter-metadata.png')});
  await leaveReader();
  await button('设置',page.getByRole('navigation',{name:'主导航'})).click();
  await visible(page.getByRole('heading',{name:'书库与备份'}));
  web.state.count=5;
  await page.getByRole('checkbox',{name:'自动检查更新'}).check();
  await visible(page.getByText('新增 1 章',{exact:true}));
  await page.getByRole('checkbox',{name:'自动检查更新'}).uncheck();
  await button('书架',page.getByRole('navigation',{name:'主导航'})).click();
  await button('打开作品 离线演示小说').click();
  await button('继续阅读',page.locator('.book-page')).click();
  await visible(page.locator('.reader-article h1').getByText('第1章 雾中的来信'));
  await button('目录',page.getByRole('navigation',{name:'阅读工具'})).click();
  const toc=page.getByRole('complementary',{name:'目录面板'});
  const fifth=toc.locator('.reader-toc button').filter({hasText:'第5章 雾中的来信'});
  await visible(fifth.getByRole('img',{name:'未下载',exact:true}));
  assert.equal(await fifth.locator('.chapter-word-count').innerText(),'—');
  assert.equal(await toc.getByText('离线',{exact:true}).count(),0);
  web.state.fail.add(5);
  await fifth.click();
  await visible(page.getByRole('alert'));
  await visible(toc);
  await visible(fifth.getByRole('img',{name:'未下载',exact:true}));
  web.state.fail.clear();
  await fifth.click();
  await visible(page.locator('.reader-article h1').getByText('第5章 雾中的来信'));
  await visible(toc);
  await visible(fifth.getByRole('img',{name:'已下载',exact:true}));
  assert.equal(await fifth.locator('.chapter-word-count').innerText(),await page.locator('.chapter-metadata [title="正文字数（不含空白）"]').innerText());
  web.state.count=6;
  await page.evaluate(async()=>{
    const books=await window.readerApi.books();
    const book=books.find(row=>row.title==='离线演示小说');
    await window.readerApi.refresh(book.id);
  });
  const sixth=toc.locator('.reader-toc button').filter({hasText:'第6章 雾中的来信'});
  await visible(sixth.getByRole('img',{name:'未下载',exact:true}));
  await page.evaluate(async()=>{
    const book=(await window.readerApi.books()).find(row=>row.title==='离线演示小说');
    const detail=await window.readerApi.detail(book.id);
    await window.readerApi.enqueue(book.id,[detail.chapters[5].id]);
  });
  await visible(sixth.getByRole('img',{name:'已下载',exact:true}));
  assert.match(await sixth.locator('.chapter-word-count').innerText(),/^\d+字$/u);
  await toc.locator('.reader-toc button').filter({hasText:'第1章 雾中的来信'}).click();
  await visible(page.locator('.reader-article h1').getByText('第1章 雾中的来信'));
  await visible(toc);
  await page.screenshot({path:join(outputs,'reader-toc-enhancements.png')});
  web.state.count=10;
  await page.evaluate(async()=>{
    const book=(await window.readerApi.books()).find(row=>row.title==='离线演示小说');
    await window.readerApi.refresh(book.id);
  });
  const seventh=toc.locator('.reader-toc button').filter({hasText:'第7章 雾中的来信'});
  await visible(seventh);
  await seventh.click();
  await visible(page.locator('.reader-article h1').getByText('第7章 雾中的来信'));
  await button('阅读设置').click();
  const preloadChoice=page.getByRole('combobox',{name:'章节预加载'});
  assert.equal(await preloadChoice.inputValue(),'0');
  await preloadChoice.selectOption('2');
  await waitFor(()=>page.evaluate(async()=>{
    const book=(await window.readerApi.books()).find(row=>row.title==='离线演示小说');
    const detail=await window.readerApi.detail(book.id);
    return detail.chapters[7].state==='ready'&&detail.chapters[8].state==='ready';
  }),'next two chapters preloaded');
  assert.equal(await page.evaluate(async()=>{
    const book=(await window.readerApi.books()).find(row=>row.title==='离线演示小说');
    return (await window.readerApi.detail(book.id)).chapters[9].state;
  }),'available');
  await preloadChoice.selectOption('0');
  const cachedRequests=web.state.requests.get('/other/8');
  await button('目录',page.getByRole('navigation',{name:'阅读工具'})).click();
  await toc.locator('.reader-toc button').filter({hasText:'第8章 雾中的来信'}).click();
  await visible(page.locator('.reader-article h1').getByText('第8章 雾中的来信'));
  assert.equal(web.state.requests.get('/other/8'),cachedRequests);
  await toc.locator('.reader-toc button').filter({hasText:'第9章 雾中的来信'}).click();
  await visible(page.locator('.reader-article h1').getByText('第9章 雾中的来信'));
  web.state.fail.add(10);
  await button('阅读设置').click();
  await preloadChoice.selectOption('1');
  await waitFor(()=>page.evaluate(async()=>(await window.readerApi.jobs()).some(row=>row.title==='第10章 雾中的来信'&&row.state==='failed')),'preload failure recorded');
  await visible(page.locator('.reader-article h1').getByText('第9章 雾中的来信'));
  assert.equal(await page.getByRole('alert').count(),0);
  web.state.fail.clear();
  await preloadChoice.selectOption('0');
  await preloadChoice.selectOption('1');
  await waitFor(()=>page.evaluate(async()=>(await window.readerApi.jobs()).some(row=>row.title==='第10章 雾中的来信'&&row.state==='done')),'preload can be retried');
  await page.screenshot({path:join(outputs,'reader-preload-settings.png')});
  await preloadChoice.selectOption('0');
  await button('目录',page.getByRole('navigation',{name:'阅读工具'})).click();
  await toc.locator('.reader-toc button').filter({hasText:'第1章 雾中的来信'}).click();
  await visible(page.locator('.reader-article h1').getByText('第1章 雾中的来信'));
  log('预加载开关和数量、仅取后续两章、缓存直接换章、失败不打断阅读与重试');
  web.state.count=12;
  await page.evaluate(async()=>{const book=(await window.readerApi.books()).find(row=>row.title==='离线演示小说');await window.readerApi.refresh(book.id);});
  const eleventh=toc.locator('.reader-toc button').filter({hasText:'第11章 雾中的来信'});await visible(eleventh);
  await eleventh.click({button:'right'});await page.getByRole('menuitem',{name:'下载本章',exact:true}).click();
  await visible(eleventh.getByRole('img',{name:'已下载',exact:true}));
  const twelfth=toc.locator('.reader-toc button').filter({hasText:'第12章 雾中的来信'});
  await twelfth.click({button:'right'});await page.getByRole('menuitem',{name:'从本章往后下载',exact:true}).click();
  await visible(twelfth.getByRole('img',{name:'已下载',exact:true}));
  await visible(page.locator('.reader-article h1').getByText('第1章 雾中的来信'));
  log('正文右键复制与选文笔记、目录右键已读切换、下载本章和后续章节');
  await leaveReader();
  await button('设置',page.getByRole('navigation',{name:'主导航'})).click();
  log('目录字数、空心圆与下载勾选、下载失败重试、后台下载刷新、点击换章保持展开');
  const backup=join(scratch,'backup.json');
  await dialogStub('save',backup);
  await button('备份书库').click();
  await visible(page.getByText('书库备份已保存',{exact:true}));
  const previous=JSON.parse(await readFile(backup,'utf8'));
  assert.equal(previous.tables.books.length,4);
  await dialogStub('open',backup);
  await dialogStub('confirm','');
  await button('恢复书库').click();
  await visible(page.getByText('书库已恢复',{exact:true}));
  log('切换备用书源、分页合并在阅读页可见、文件备份与恢复');

  await electron.close();electron=null;
  const requests=Array.from(web.state.requests.values()).reduce((a,b)=>a+b,0);
  await web.stop();
  await launch(origin);
  await visible(button('切换到 测试长篇',page.getByRole('navigation',{name:'已打开的图书'})));
  await visible(button('切换到 离线演示小说',page.getByRole('navigation',{name:'已打开的图书'})));
  await button('打开作品 离线演示小说').click();
  await button('继续阅读',page.locator('.book-page')).click();
  await visible(page.locator('.reader-article h1').getByText('第1章 雾中的来信'));
  assert.equal(await page.locator('[data-paragraph]').count(),50);
  assert.equal(Array.from(web.state.requests.values()).reduce((a,b)=>a+b,0),requests);
  await leaveReader();
  await button('书架',page.getByRole('navigation',{name:'主导航'})).click();
  await button('打开作品 测试长篇').click();
  await button('继续阅读',page.locator('.book-page')).click();
  await visible(page.locator('.reader-article h1').getByText('第一章 江边'));
  assert.ok(Math.abs((await selectedParagraph())-chapterPosition)<=1,'resume after process restart');
  assert.match((await page.locator('.reader').getAttribute('class')),/theme-custom/u);
  assert.match(await page.locator('.reader-scroll').evaluate(el=>getComputedStyle(el).backgroundImage),/data:image\/png;base64/u);
  log('关闭程序并停止书源，重启后离线读网页书并恢复 TXT 段落、主题');
  const artwork=await page.evaluate(async()=>{
    const books=await window.readerApi.books();
    return Promise.all(books.filter(book=>['离线演示小说','测试长篇'].includes(book.title)).map(async book=>
      ({description:book.description,image:await window.readerApi.bookCover(book.id)})));
  });
  assert.equal(artwork.length,2);
  assert.ok(artwork.every(item=>item.description&&item.image.startsWith('data:image/png;base64,')));
  log('网络书自动补全、TXT 手动封面简介、停站重启后元数据可离线读取');

  const anchorBeforeSwitch=await selectedParagraph();
  await button('阅读设置').click();
  const scriptChoice=page.getByRole('complementary',{name:'阅读设置面板'}).getByRole('combobox',{name:'文字显示'});
  await scriptChoice.selectOption('traditional');
  await visible(page.locator('.reader-article h1').getByText('第一章 江邊',{exact:true}));
  assert.match(await page.locator('.reader-article [data-paragraph]').first().textContent(),/鑰匙/u);
  assert.ok(Math.abs((await selectedParagraph())-anchorBeforeSwitch)<=1,'script switch keeps position');
  await page.screenshot({path:join(outputs,'reading-tabs.png')});
  await button('关闭侧栏').click();
  await page.locator('.reader-scroll').focus();
  await page.keyboard.press('Control+Tab');
  await visible(page.locator('.reader-title b').getByText('离线演示小说',{exact:true}));
  await page.getByRole('navigation',{name:'已打开的图书'}).getByRole('button',{name:'关闭 离线演示小说 标签',exact:true}).click();
  await visible(page.locator('.reader-article h1').getByText('第一章 江邊',{exact:true}));
  assert.ok(Math.abs((await selectedParagraph())-anchorBeforeSwitch)<=1,'switching away and back keeps the book position');
  await waitFor(async()=>await page.evaluate(async()=> (await window.readerApi.workspaceTabs()).length)===1,'closed tab is persisted');
  await button('书内搜索').click();
  await page.getByRole('searchbox',{name:'书内关键词'}).fill('鑰匙');
  await button('执行搜索').click();
  await visible(page.locator('.results button').first());
  await page.locator('.results button').nth(3).click();
  await waitFor(async()=>Math.abs((await selectedParagraph())-3)<=1,'converted search finds original text');
  log('重开后恢复多书标签、键盘切换和关闭、离线简繁切换与搜索定位');

  await button('标为已读',page.locator('.chapter-end')).click();
  await visible(button('标为未读',page.locator('.chapter-end')));
  await leaveReader();
  await visible(page.getByText('已读 1 / 2 章',{exact:true}));
  await page.getByRole('combobox',{name:'章节阅读状态'}).selectOption('unread');
  assert.equal(await page.locator('.chapter-open').count(),1);
  assert.match(await page.locator('.chapter-open').first().innerText(),/第二章/u);
  await button('打开第一章未读').click();
  await visible(page.locator('.reader-article h1').getByText('第二章 信紙',{exact:true}));
  await leaveReader();
  await button('标为未读 第一章 江边').click();
  await visible(page.getByText('已读 0 / 2 章',{exact:true}));
  await button('打开第一章未读').click();
  await visible(page.locator('.reader-article h1').getByText('第一章 江邊',{exact:true}));
  await button('下一章',page.locator('.reader-bottom')).click();
  await visible(page.locator('.reader-article h1').getByText('第二章 信紙',{exact:true}));
  await leaveReader();
  await visible(page.getByText('已读 1 / 2 章',{exact:true}));
  log('手动已读与未读、目录筛选、跳到第一章未读和换章自动标记');

  await page.locator('.chapter-open').filter({hasText:'第一章 江边'}).click();
  await visible(page.locator('.reader-article h1').getByText('第一章 江邊',{exact:true}));
  await button('阅读设置').click();
  await page.getByRole('slider',{name:'自动滚动速度'}).fill('100');
  await button('关闭侧栏').click();
  const offset=()=>page.locator('.reader-scroll').evaluate(el=>el.scrollTop);
  const beforeAuto=await offset();
  await button('开启自动滚动').click();
  await waitFor(async()=>await offset()>beforeAuto+24,'auto-scroll advances');
  await page.locator('.reader-scroll').focus();
  await page.keyboard.press('a');
  await visible(button('开启自动滚动'));
  const stopped=await offset();
  await wait(240);
  assert.equal(await offset(),stopped);
  await page.locator('.reader-scroll').evaluate(el=>{el.scrollTop=el.scrollHeight-el.clientHeight-16;});
  await button('开启自动滚动').click();
  await waitFor(()=>button('开启自动滚动').isVisible(),'automatic pause at chapter end');
  assert.equal(await page.locator('.reader-article h1').textContent(),'第一章 江邊');
  await leaveReader();
  log('自动滚动速度、快捷键暂停、章末停止和原章保留');

  await button('书架',page.getByRole('navigation',{name:'主导航'})).click();
  await button('管理书单').click();
  let collection=page.getByRole('dialog',{name:'管理书单'});
  await collection.getByRole('textbox',{name:'书单名称'}).fill('通勤书单');
  await button('新建书单',collection).click();
  await visible(button('重命名 通勤书单',collection));
  await collection.getByRole('textbox',{name:'书单名称'}).fill('假日阅读');
  await button('新建书单',collection).click();
  await visible(button('重命名 假日阅读',collection));
  await button('关闭',collection).click();
  await button('打开作品 测试长篇').click();
  await button('加入书单').click();
  collection=page.getByRole('dialog',{name:'加入书单'});
  await collection.getByRole('checkbox',{name:/通勤书单/u}).check();
  await collection.getByRole('checkbox',{name:/假日阅读/u}).check();
  await button('保存书单归属',collection).click();
  await visible(page.locator('.collection-chip').getByText('通勤书单',{exact:true}));
  await button('返回').click();
  await page.getByRole('combobox',{name:'按书单筛选'}).selectOption({label:'通勤书单'});
  await visible(button('打开作品 测试长篇'));
  assert.equal(await button('打开作品 离线演示小说').count(),0);
  await button('管理书单').click();
  collection=page.getByRole('dialog',{name:'管理书单'});
  await button('重命名 通勤书单',collection).click();
  await collection.getByRole('textbox',{name:'书单名称'}).fill('夜读书单');
  await button('保存名称',collection).click();
  await visible(button('删除 夜读书单',collection));
  await button('删除 假日阅读',collection).click();
  await button('删除书单',collection).click();
  await waitFor(async()=>await button('删除 假日阅读',collection).count()===0,'collection deletion');
  await button('关闭',collection).click();
  await visible(button('打开作品 测试长篇'));
  await page.screenshot({path:join(outputs,'collections.png')});
  log('多书单归属、书单筛选、重命名和删除后图书保留');

  const batchFolder=join(scratch,'批量目录');
  await mkdir(batchFolder);
  await writeFile(join(batchFolder,'第一本.txt'),'批量导入的原创正文。');
  await writeFile(join(batchFolder,'另一个版本.epub'),await readFile(epub));
  await writeFile(join(batchFolder,'损坏文件.epub'),'not a zip');
  await writeFile(join(batchFolder,'排除说明.md'),'无需导入');
  await dialogStub('open',batchFolder);
  await button('导入图书').first().click();
  dialog=page.getByRole('dialog',{name:'导入图书'});
  await button('从文件夹导入',dialog).click();
  await visible(dialog.getByRole('heading',{name:'批量导入 3 本图书'}));
  await button('开始批量导入',dialog).click();
  await visible(dialog.getByText('导入 1 本，已在书架 1 本，失败 1 本',{exact:true}));
  await visible(dialog.getByText('EPUB 文件损坏或格式无效。',{exact:true}));
  await page.screenshot({path:join(outputs,'batch-import.png')});
  await button('完成',dialog).click();
  await visible(button('打开作品 第一本'));

  await dialogStub('open',[file,join(batchFolder,'第一本.txt')]);
  await button('导入图书').first().click();
  dialog=page.getByRole('dialog',{name:'导入图书'});
  await dialog.getByRole('button',{name:/选择文件或拖到这里/u}).click();
  await visible(dialog.getByRole('heading',{name:'批量导入 2 本图书'}));
  await button('开始批量导入',dialog).click();
  await visible(dialog.getByText('导入 0 本，已在书架 2 本，失败 0 本',{exact:true}));
  await button('完成',dialog).click();

  await button('导入图书').first().click();
  dialog=page.getByRole('dialog',{name:'导入图书'});
  await page.locator('.dropzone').evaluate(target=>{
    const dataTransfer=new DataTransfer();
    dataTransfer.items.add(new File(['第一章 初雪\n山路上落满了细雪。'],'拖入-初雪.txt',{type:'text/plain'}));
    dataTransfer.items.add(new File(['第一章 归来\n今天在屋里等候。'],'拖入-归来.txt',{type:'text/plain'}));
    target.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer}));
  });
  await visible(dialog.getByRole('heading',{name:'批量导入 2 本图书'}));
  await button('开始批量导入',dialog).click();
  await visible(dialog.getByText('导入 2 本，已在书架 0 本，失败 0 本',{exact:true}));
  await button('完成',dialog).click();
  await visible(button('打开作品 拖入-归来'));
  log('多文件选择、从文件夹和拖拽批量导入，按文件处理重复与损坏');
  await button('打开作品 第一本').click();
  await button('开始阅读').click();
  await visible(page.locator('.reader-article h1'));
  await leaveReader();
  await visible(button('关闭 第一本 标签'));
  await button('删除书籍').click();
  let deletion=page.getByRole('dialog',{name:'删除书籍'});
  await button('取消',deletion).click();
  await visible(page.getByRole('heading',{name:'第一本',exact:true}));
  await button('删除书籍').click();
  deletion=page.getByRole('dialog',{name:'删除书籍'});
  await button('确认删除',deletion).click();
  await visible(page.getByRole('heading',{name:'我的书架',exact:true}));
  await waitFor(async()=>await button('打开作品 第一本').count()===0,'book deletion');
  assert.equal(await button('关闭 第一本 标签').count(),0);
  assert.equal(await page.evaluate(async()=>!(await window.readerApi.books()).some(book=>book.title==='第一本')),true);
  assert.equal(await readFile(join(batchFolder,'第一本.txt'),'utf8'),'批量导入的原创正文。');
  log('详情取消及确认删除、清理阅读标签、原始文件保留');
  const catalogFile=join(scratch,'目录定位验收.txt');
  await writeFile(catalogFile,Array.from({length:3200},(_,i)=>'第'+(i+1)+'章 长目录\n'+('用于验证目录宽度和定位的原创正文。'.repeat(20))).join('\n'));
  await dialogStub('open',catalogFile);
  await button('导入图书').first().click();
  dialog=page.getByRole('dialog',{name:'导入图书'});
  await dialog.getByRole('button',{name:/选择文件或拖到这里/u}).click();
  await visible(dialog.getByRole('heading',{name:'已识别 3200 章'}));
  await button('加入书架',dialog).click();
  await page.getByRole('searchbox',{name:'搜索目录'}).fill('第2145章');
  await page.locator('.chapter-open').filter({hasText:'第2145章 长目录'}).click();
  await visible(page.locator('.reader-article h1').getByText('第2145章 长目录'));
  await button('目录',page.getByRole('navigation',{name:'阅读工具'})).click();
  const longToc=page.getByRole('complementary',{name:'目录面板'});
  const selected=longToc.locator('[aria-current=true]');
  await visible(selected);
  assert.ok(await longToc.locator('.reader-toc button').count()<80,'long catalog mounts only nearby rows');
  await selected.focus();
  await page.keyboard.press('End');
  await visible(longToc.getByRole('button',{name:/第3200章 长目录/u}));
  await waitFor(()=>page.evaluate(()=>document.activeElement?.textContent.includes('第3200章')),'keyboard reaches the end of the virtual list');
  await button('定位当前章',longToc).click();
  await waitFor(()=>selected.evaluate(row=>{
    const list=row.closest('.reader-toc').getBoundingClientRect(),bounds=row.getBoundingClientRect();
    return bounds.top>=list.top&&bounds.bottom<=list.bottom;
  }),'opening long catalog reveals current chapter');
  await page.locator('.reader-scroll').evaluate(el=>{el.scrollTop=el.scrollHeight*0.35;});
  const paragraphBeforeResize=await selectedParagraph();
  const separator=page.getByRole('separator',{name:'调整目录宽度'});
  const handle=await separator.boundingBox();
  await page.mouse.move(handle.x+handle.width/2,handle.y+handle.height/2);
  await page.mouse.down();await page.mouse.move(handle.x+handle.width/2+100,handle.y+handle.height/2,{steps:8});await page.mouse.up();
  assert.equal(await separator.getAttribute('aria-valuenow'),'400');
  assert.equal(Math.round(await longToc.evaluate(el=>el.getBoundingClientRect().width)),400);
  assert.ok(Math.abs(await selectedParagraph()-paragraphBeforeResize)<=1,'resizing catalog preserves paragraph');
  await separator.focus();await page.keyboard.press('ArrowRight');
  assert.equal(await separator.getAttribute('aria-valuenow'),'420');
  await visible(page.locator('.reader-article h1').getByText('第2145章 长目录'));
  await page.getByRole('searchbox',{name:'搜索章节'}).fill('第1章');
  await button('定位当前章',longToc).click();
  assert.equal(await page.getByRole('searchbox',{name:'搜索章节'}).inputValue(),'');
  await waitFor(()=>selected.evaluate(row=>{
    const list=row.closest('.reader-toc').getBoundingClientRect(),bounds=row.getBoundingClientRect();
    return bounds.top>=list.top&&bounds.bottom<=list.bottom;
  }),'locate clears filtering and reveals current chapter');
  await page.screenshot({path:join(outputs,'161-long-toc.png')});
  await leaveReader();
  await button('书架',page.getByRole('navigation',{name:'主导航'})).click();
  log('长目录自动定位、拖动及键盘调整宽度、正文位置保持、一键定位清除筛选');
  for(const method of ['window','quit']) {
    await button('打开作品 测试长篇').click();
    await button('继续阅读',page.locator('.book-page')).click();
    await visible(page.locator('.reader-article h1'));
    if(method==='quit') {
      await button('目录',page.getByRole('navigation',{name:'阅读工具'})).click();
      assert.equal(await page.getByRole('separator',{name:'调整目录宽度'}).getAttribute('aria-valuenow'),'420');
      await button('关闭侧栏').click();
    }
    const expected=await page.locator('.reader-scroll').evaluate((el,ratio)=>{
      el.scrollTop=(el.scrollHeight-el.clientHeight)*ratio;
      const y=el.getBoundingClientRect().top+14;
      const row=Array.from(el.querySelectorAll('[data-paragraph]')).find(item=>item.getBoundingClientRect().bottom>y);
      return Number(row.dataset.paragraph);
    },method==='window'?0.64:0.78);
    const closed=electron.waitForEvent('close');
    await electron.evaluate(({app,BrowserWindow},method)=>{
      if(method==='quit')app.quit();else BrowserWindow.getAllWindows()[0].close();
    },method);
    await closed;electron=null;
    await launch(origin);
    const saved=await page.evaluate(async()=>{
      const book=(await window.readerApi.books()).find(item=>item.title==='测试长篇');
      return (await window.readerApi.detail(book.id)).position;
    });
    assert.ok(Math.abs(saved.paragraph-expected)<=1,'immediate '+method+' saves the final paragraph');
    await button('打开作品 测试长篇').click();
    await button('继续阅读',page.locator('.book-page')).click();
    await visible(page.locator('.reader-article h1'));
    assert.ok(Math.abs(await selectedParagraph()-expected)<=1,'resume after '+method);
    await leaveReader();
    await button('书架',page.getByRole('navigation',{name:'主导航'})).click();
  }
  log('滚动后立即关窗与应用退出均完成最后位置保存，重启准确续读且无页面报错');
  await electron.evaluate(({dialog})=>{
    global.__closeErrorShown=false;
    dialog.showMessageBox=async(_window,options)=>{global.__closeErrorShown=options.title==='阅读记录保存失败';return {response:0};};
  });
  await page.evaluate(()=>window.readerApi.onBeforeClose(async()=>{throw new Error('模拟保存失败');}));
  await electron.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].close());
  await waitFor(()=>electron.evaluate(()=>global.__closeErrorShown),'save failure reported');
  assert.equal(await electron.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().length),1);
  await visible(page.getByRole('heading',{name:'我的书架',exact:true}));
  await page.evaluate(()=>window.readerApi.onBeforeClose(async()=>{}));
  log('退出保存失败时保留窗口，避免无提示退出');
  assert.deepEqual(failures,[]);
}

run().catch(async error=>{
  console.error(error);
  if(failures.length) console.error('Renderer errors:',failures);
  if(page) await page.screenshot({path:join(outputs,'desktop-failure.png')}).catch(()=>{});
  process.exitCode=1;
}).finally(async()=>{
  if(electron)await electron.evaluate(async({clipboard})=>{if(global.__clipboardSaved)await clipboard.writeText(global.__originalClipboardText);}).catch(()=>{});
  if(electron) await electron.close().catch(()=>{});
  await web.stop();
  if(scratch) await rm(scratch,{recursive:true,force:true}).catch(()=>{});
});

const assert = require('node:assert/strict');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { resolve, join } = require('node:path');
const { _electron } = require('playwright');

(async()=>{
  const profile=await mkdtemp(join(tmpdir(),'zhiye-release-check-'));
  let app;
  try {
    const {version}=require('../package.json');
    const executablePath=resolve(__dirname,'..','release',version,'ZhiYeReader-win32-x64','ZhiYeReader.exe');
    app=await _electron.launch({executablePath,args:['--user-data-dir='+profile],timeout:25000});
    const page=await app.firstWindow();
    await page.waitForLoadState('networkidle');
    assert.equal(await page.evaluate(()=>window.readerApi.dataLocation()),profile);
    await page.getByRole('heading',{name:'我的书架',exact:true}).waitFor();
    await page.getByRole('button',{name:'添加示例小说',exact:true}).click();
    await page.getByRole('heading',{name:'雨停之前',exact:true}).waitFor();
    await page.getByRole('button',{name:'开始阅读',exact:true}).click();
    await page.locator('.reader-article h1').getByText('第一章 来信',{exact:true}).waitFor();
    assert.ok(await page.locator('[data-paragraph]').count()>10);
    await page.getByRole('button',{name:'开启自动滚动',exact:true}).click();
    await page.getByRole('button',{name:'暂停自动滚动',exact:true}).waitFor();
    await page.getByRole('button',{name:'暂停自动滚动',exact:true}).click();
    const check=await page.evaluate(async()=>{
      const book=(await window.readerApi.books())[0];
      const [collection]=await window.readerApi.saveCollection(null,'发布验收书单');
      const [saved]=await window.readerApi.setBookCollections(book.id,[collection.id]);
      let importError='';
      try {await window.readerApi.importFile('损坏.epub',new TextEncoder().encode('invalid zip'));}
      catch(error){importError=error.message;}
      return {name:saved.name,members:saved.bookIds.length,importError};
    });
    assert.equal(check.name,'发布验收书单');
    assert.equal(check.members,1);
    assert.match(check.importError,/EPUB 文件损坏或格式无效/u);
    console.log('PASS Windows x64 发布程序启动、阅读与滚动、书单管理、损坏 EPUB 提示');
    if(process.env.ZHIYE_VERIFY_LIVE==='1') {
      await page.locator('.reader-top').getByRole('button',{name:/^(返回)?书架$/u}).click();
      await page.getByRole('navigation',{name:'主导航'}).getByRole('button',{name:'在线搜书',exact:true}).click();
      await page.getByRole('searchbox',{name:'书名或作者'}).fill('文豪1879');
      await page.getByRole('button',{name:'搜索图书',exact:true}).click();
      const book=page.locator('.online-search-results button').filter({hasText:'文豪1879：独行法兰西'}).first();
      await book.waitFor({timeout:40000});
      assert.match(await book.innerText(),/长夜风过/u);
      await book.click();
      const modal=page.getByRole('dialog',{name:'导入图书'});
      await modal.getByRole('heading',{name:/已识别 \d+ 章/u}).waitFor({timeout:40000});
      await modal.getByRole('spinbutton',{name:'结束章节'}).fill('1');
      await modal.getByRole('button',{name:'加入书架',exact:true}).click();
      await page.getByText(/\d+ 章 · 1 章已离线/u).waitFor({timeout:40000});
      await page.getByRole('button',{name:'开始阅读',exact:true}).click();
      await page.locator('.reader-article h1').waitFor();
      assert.ok(await page.locator('[data-paragraph]').count()>1);
      await page.locator('.reader-top').getByRole('button',{name:/^(返回)?书架$/u}).click();
      await page.getByRole('navigation',{name:'主导航'}).getByRole('button',{name:'书源管理',exact:true}).click();
      await page.getByRole('button',{name:'测试 速读谷',exact:true}).click();
      const test=page.getByRole('dialog',{name:'测试 速读谷'});
      await test.getByRole('button',{name:'开始测试',exact:true}).click();
      await test.getByRole('heading',{name:'完整测试通过',exact:true}).waitFor({timeout:40000});
      await test.getByRole('button',{name:'关闭',exact:true}).click();
      await page.getByRole('checkbox',{name:'启用 速读谷',exact:true}).uncheck();
      await page.getByRole('navigation',{name:'主导航'}).getByRole('button',{name:'书架',exact:true}).click();
      await page.getByRole('button',{name:'打开作品 文豪1879：独行法兰西',exact:true}).click();
      await page.locator('.book-page').getByRole('button',{name:'继续阅读',exact:true}).click();
      await page.locator('.reader-article h1').waitFor();
      assert.ok(await page.locator('[data-paragraph]').count()>1);
      console.log('PASS 发布程序按书名搜索速读谷，验证搜索、目录和正文，下载首章并在停用书源后继续离线读');
    }
  } finally {
    if(app) await app.close().catch(()=>{});
    await rm(profile,{recursive:true,force:true});
  }
})().catch(error=>{console.error(error);process.exitCode=1;});

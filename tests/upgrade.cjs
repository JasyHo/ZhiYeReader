const assert=require('node:assert/strict');
const { mkdtemp, rm, realpath }=require('node:fs/promises');
const { tmpdir }=require('node:os');
const { resolve,join,dirname,basename }=require('node:path');
const { _electron }=require('playwright');
const { version }=require('../package.json');

const root=resolve(__dirname,'..');
const fromArgument=process.argv.find(value=>value.startsWith('--from='));
const fromFull=fromArgument?fromArgument.slice('--from='.length):process.argv.includes('--from-1.0')?'1.0.0':process.argv.includes('--from-1.1')?'1.1.0':'1.2.0';
assert.match(fromFull,/^\d+\.\d+\.\d+$/u,'旧版本必须使用 X.Y.Z 格式');
const fromVersion=fromFull==='1.0.0'?'1.0':fromFull;
const oldExe=join(root,'release',...(fromFull==='1.0.0'?[]:[fromFull]),'ZhiYeReader-win32-x64','ZhiYeReader.exe');
const newExe=join(root,'release',version,'ZhiYeReader-win32-x64','ZhiYeReader.exe');

async function withRelease(executablePath,profile,fn) {
  const app=await _electron.launch({executablePath,args:['--user-data-dir='+profile],timeout:25000});
  try {
    const page=await app.firstWindow();
    await page.getByRole('heading',{name:'我的书架',exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.readerApi.dataLocation()),profile);
    return await fn(page);
  } finally { await app.close(); }
}

(async()=>{
  const parent=await realpath(tmpdir());
  const profile=await mkdtemp(join(parent,'zhiye-upgrade-'));
  try {
    const before=await withRelease(oldExe,profile,page=>page.evaluate(async()=>{
      const {id}=await window.readerApi.sample();
      const item=await window.readerApi.detail(id);
      const chapter=item.chapters[0].id;
      await window.readerApi.progress(id,chapter,{paragraph:7,offset:5,percent:60});
      await window.readerApi.saveStyle(id,{font:'kai',size:23,line:2.1,gap:1.2,indent:true,width:680,theme:'night',mode:'scroll'});
      await window.readerApi.addMark(id,chapter,7,'迁移前留下的书签');
      if(window.readerApi.setRead) {
        await window.readerApi.setRead(id,chapter,true);
        await window.readerApi.saveWorkspaceTabs([id]);
      }
      return {id,chapter};
    }));
    await withRelease(newExe,profile,async page=>{
      const detail=await page.evaluate(id=>window.readerApi.detail(id),before.id);
      assert.equal(detail.book.title,'雨停之前');
      assert.equal(detail.position.chapter_id,before.chapter);
      assert.equal(detail.position.paragraph,7);
      assert.equal(detail.position.offset,5);
      assert.equal(detail.book.read_count,fromVersion==='1.0'?0:1);
      assert.equal(Boolean(detail.chapters[0].read_at),fromVersion!=='1.0');
      assert.deepEqual(await page.evaluate(()=>window.readerApi.workspaceTabs()),fromVersion==='1.0'?[]:[before.id]);
      assert.deepEqual(await page.evaluate(()=>window.readerApi.collections()),[]);
      assert.ok((await page.evaluate(()=>window.readerApi.sources())).some(item=>item.name==='速读谷'));
      const prefs=await page.evaluate(id=>window.readerApi.style(id),before.id);
      assert.equal(prefs.style.theme,'night');
      assert.equal(prefs.style.size,23);
      assert.equal(prefs.style.script,'original');
      assert.equal(prefs.style.scrollSpeed,32);
      const marks=await page.evaluate(id=>window.readerApi.marks(id),before.id);
      assert.equal(marks[0].note,'迁移前留下的书签');
      await page.getByRole('button',{name:'打开作品 雨停之前',exact:true}).click();
      await page.getByRole('button',{name:'继续阅读',exact:true}).click();
      await page.locator('.reader-article h1').getByText('第一章 来信',{exact:true}).waitFor();
      assert.equal(await page.locator('.reader.theme-night').count(),1);
    });
    console.log('PASS 从 '+fromVersion+' 实际打包版升级到 '+version+'，保留书籍、进度、排版、书签及已有阅读状态');
  } finally {
    const actual=await realpath(profile);
    if(dirname(actual)===parent && basename(actual).startsWith('zhiye-upgrade-')) await rm(actual,{recursive:true,force:true,maxRetries:10,retryDelay:200});
  }
})().catch(error=>{console.error(error);process.exitCode=1;});

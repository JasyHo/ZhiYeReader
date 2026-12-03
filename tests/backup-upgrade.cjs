const assert=require('node:assert/strict');
const {mkdtemp,mkdir,rm}=require('node:fs/promises');
const {tmpdir}=require('node:os');
const {join,resolve,dirname}=require('node:path');
const {_electron}=require('playwright');
const {coverPng}=require('./fixture.cjs');
const {version}=require('../package.json');
const root=resolve(__dirname,'..');
const option=name=>process.argv.find(value=>value.startsWith('--'+name+'='))?.slice(name.length+3);
const oldExe=resolve(root,option('from-exe')||'release/1.5.0-search-trial-86abfd1/ZhiYeReader-win32-x64/ZhiYeReader.exe');
const target=option('exe');
let scratch,app,page;const errors=[];
async function waitFor(check) {
  for(let index=0;index<100;index++){if(await check())return;await new Promise(done=>setTimeout(done,100));}
  throw new Error('等待书库操作完成超时');
}
async function launch(exe) {
  app=await _electron.launch({...(exe?{executablePath:resolve(root,exe)}:{}),
    args:[...(!exe?[root]:[]),'--user-data-dir='+join(scratch,'profile')],
    env:{...process.env,ZHIYE_TEST:'1'},timeout:30000});
  page=await app.firstWindow();await page.setViewportSize({width:1320,height:850});
  page.on('pageerror',error=>errors.push(error.message));
  await page.getByRole('heading',{name:'我的书架',exact:true}).waitFor({timeout:20000});
}
async function close() {await app.close();app=null;}
async function run() {
  scratch=await mkdtemp(join(tmpdir(),'zhiye-upgrade160-'));await mkdir(join(root,'test-results'),{recursive:true});
  await launch(oldExe);
  const old=await page.evaluate(async png=>{
    const api=window.readerApi,saved=await api.sample(),detail=await api.detail(saved.id),chapter=detail.chapters[0];
    await api.progress(saved.id,chapter.id,{paragraph:1,offset:2,percent:0.35});
    await api.addMark(saved.id,chapter.id,1,'升级保留笔记');await api.setRead(saved.id,chapter.id,true);
    const style=(await api.style(null)).style;
    const {style:storedStyle}=await api.saveStyle(null,{...style,size:24,theme:'custom',backgroundImage:png});
    return {id:saved.id,chapter:chapter.id,body:(await api.chapter(chapter.id,false)).paragraphs,
      theme:storedStyle.theme,backgroundImage:storedStyle.backgroundImage??''};
  },'data:image/png;base64,'+coverPng.toString('base64'));
  await close();await launch(target);
  assert.equal(await app.evaluate(({app})=>app.getVersion()),version);
  let entries=await page.evaluate(()=>window.readerApi.automaticBackups());
  assert.equal(entries.length,1);assert.equal(entries[0].reason,'upgrade');assert.equal(entries[0].toVersion,version);
  async function retained() {
    return page.evaluate(async old=>{
      const api=window.readerApi,detail=await api.detail(old.id);
      return {offset:detail.position.offset,paragraph:detail.position.paragraph,read:!!detail.chapters[0].read_at,
        note:(await api.marks(old.id))[0].note,style:(await api.style(null)).style,body:(await api.chapter(old.chapter,false)).paragraphs};
    },old);
  }
  const kept=await retained();assert.equal(kept.offset,2);assert.equal(kept.paragraph,1);assert.equal(kept.read,true);
  assert.equal(kept.note,'升级保留笔记');assert.equal(kept.style.size,24);assert.equal(kept.style.theme,old.theme);
  assert.equal(kept.style.backgroundImage,old.backgroundImage);assert.deepEqual(kept.body,old.body);
  console.log('PASS 旧程序书库升级至 '+version+'，正文、进度、已有背景、笔记和已读保留，迁移前生成快照');
  await page.getByRole('navigation',{name:'主导航'}).getByRole('button',{name:'设置',exact:true}).click();
  await page.getByRole('heading',{name:'升级自动备份',exact:true}).waitFor();
  await page.evaluate(id=>window.readerApi.deleteBook(id),old.id);
  await app.evaluate(({dialog})=>{global.__restoreDialogs=0;dialog.showMessageBox=async()=>{global.__restoreDialogs++;return {response:0};};});
  await page.getByRole('button',{name:'恢复此备份',exact:true}).click();
  await waitFor(()=>app.evaluate(()=>global.__restoreDialogs===1));
  await waitFor(()=>page.getByRole('button',{name:'恢复此备份',exact:true}).isEnabled());
  assert.equal((await page.evaluate(()=>window.readerApi.books())).length,0);
  await app.evaluate(({dialog})=>{dialog.showMessageBox=async()=>({response:1});});
  await page.getByRole('button',{name:'恢复此备份',exact:true}).click();
  await waitFor(()=>page.evaluate(async()=> (await window.readerApi.books()).length===1));
  assert.deepEqual(await retained(),kept);
  entries=await page.evaluate(()=>window.readerApi.automaticBackups());assert.equal(entries.length,2);assert.equal(entries[0].reason,'restore');
  await page.locator('.automatic-backup').nth(1).waitFor();
  await page.screenshot({path:join(root,'test-results',target?'packaged160-automatic-backups.png':'automatic-backups160.png')});
  console.log('PASS 设置页查看备份、取消恢复、确认恢复，以及恢复前保护当前书库');
  await close();await launch(target);
  assert.equal((await page.evaluate(()=>window.readerApi.automaticBackups())).length,2);
  assert.deepEqual(await retained(),kept);assert.deepEqual(errors,[]);
  console.log('PASS 同版本重启不重复备份，恢复后的书库完整保留且无页面报错');
}
run().catch(error=>{console.error(error);process.exitCode=1;}).finally(async()=>{
  if(app)await app.close().catch(()=>{});
  if(scratch&&dirname(resolve(scratch))===resolve(tmpdir())&&resolve(scratch).startsWith(join(resolve(tmpdir()),'zhiye-upgrade160-')))await rm(scratch,{recursive:true,force:true});
});

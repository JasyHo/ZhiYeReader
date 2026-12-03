const {test}=require('node:test');
const assert=require('node:assert/strict');
const {mkdtemp,rm,writeFile,readFile,readdir}=require('node:fs/promises');
const {tmpdir}=require('node:os');
const {join}=require('node:path');
const {Library}=require('../desktop/store.cjs');
const {sampleBook}=require('../desktop/sample.cjs');
const {AutomaticBackups}=require('../desktop/automatic-backups.cjs');

test('升级前备份包含 WAL 中的正文和进度，同版不重复，恢复不修改原始快照',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'zhiye-backup-test-'));let library;
  try {
    const backups=new AutomaticBackups(dir);
    assert.equal(await backups.prepareUpgrade('1.6.0'),null);
    library=new Library(join(dir,'library.sqlite'));
    const saved=library.add(sampleBook()),detail=library.detail(saved.id),chapter=detail.chapters[0];
    library.saveProgress(saved.id,chapter.id,{paragraph:1,offset:2,percent:0.2});
    const entry=await backups.prepareUpgrade('1.6.0');assert.equal(entry.fromVersion,null);
    const contents=await readFile(join(backups.folder,entry.id+'.sqlite'));
    await backups.recordVersion('1.6.0');assert.equal(await backups.prepareUpgrade('1.6.0'),null);
    library.deleteBook(saved.id);assert.equal(library.books().length,0);
    const snapshot=await backups.read(entry.id);library.restore(snapshot);
    assert.equal(library.books().length,1);assert.equal(library.detail(saved.id).position.offset,2);
    assert.deepEqual(await readFile(join(backups.folder,entry.id+'.sqlite')),contents);
    assert.equal((await backups.prepareUpgrade('1.7.0')).fromVersion,'1.6.0');
    await assert.rejects(backups.read('../outside'),/编号无效/u);
    await writeFile(join(backups.folder,entry.id+'.sqlite'),Buffer.alloc(contents.length));
    await assert.rejects(backups.read(entry.id),/校验失败/u);
  } finally {library?.close();await rm(dir,{recursive:true,force:true});}
});

test('自动备份只保留最近五份，保留人工文件，失败时不记录新版本',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'zhiye-backup-test-'));let library;
  try {
    const backups=new AutomaticBackups(dir);library=new Library(join(dir,'library.sqlite'));
    for(let index=0;index<7;index++)await backups.snapshot('upgrade','1.5.0','1.6.0');
    await writeFile(join(backups.folder,'人工保存.sqlite'),'keep');await writeFile(join(backups.folder,'人工保存.json'),'keep');
    await backups.snapshot('restore','1.6.0','1.6.0');
    assert.equal((await backups.list()).length,5);
    assert.equal((await readdir(backups.folder)).length,12);
    assert.equal(await readFile(join(backups.folder,'人工保存.sqlite'),'utf8'),'keep');
    library.close();library=null;await writeFile(join(dir,'library.sqlite'),'not sqlite');
    await assert.rejects(backups.prepareUpgrade('1.6.0'));
    await assert.rejects(readFile(join(dir,'library-version.json')),{code:'ENOENT'});
  } finally {library?.close();await rm(dir,{recursive:true,force:true});}
});

const {DatabaseSync,backup}=require('node:sqlite');
const {mkdir,readFile,writeFile,rename,readdir,lstat,unlink,copyFile,mkdtemp,rm}=require('node:fs/promises');
const {createReadStream}=require('node:fs');
const {join,resolve,dirname}=require('node:path');
const {tmpdir}=require('node:os');
const {createHash,randomUUID}=require('node:crypto');
const {Library}=require('./store.cjs');
const ID=/^(?:upgrade|restore)-\d{13}-[a-f0-9-]{36}$/u;
async function checksum(file) {
  const hash=createHash('sha256');for await(const chunk of createReadStream(file))hash.update(chunk);return hash.digest('hex');
}
class AutomaticBackups {
  constructor(dataDir) {this.dataDir=dataDir;this.folder=join(dataDir,'automatic-backups');this.database=join(dataDir,'library.sqlite');}
  async list() {
    let files;try {files=await readdir(this.folder);}catch(error){if(error.code==='ENOENT')return [];throw error;}
    const entries=[];
    for(const file of files) {
      const id=file.replace(/\.json$/u,'');if(!file.endsWith('.json')||!ID.test(id))continue;
      try {
        const info=await lstat(join(this.folder,file));if(!info.isFile()||info.size>4096)continue;
        const item=JSON.parse(await readFile(join(this.folder,file),'utf8'));
        if(item.format!=='zhiye-automatic-backup'||item.id!==id||!Number.isFinite(item.created)||!Number.isSafeInteger(item.size)||
          !['upgrade','restore'].includes(item.reason)||typeof item.toVersion!=='string'||
          item.fromVersion!==null&&typeof item.fromVersion!=='string'||!/^[a-f0-9]{64}$/u.test(item.sha256))continue;
        const db=await lstat(join(this.folder,id+'.sqlite'));if(!db.isFile()||db.size!==item.size)continue;
        entries.push(item);
      } catch { /* Incomplete or damaged entries are never offered for recovery. */ }
    }
    return entries.sort((a,b)=>b.created-a.created||b.id.localeCompare(a.id));
  }
  async prune() {
    for(const item of (await this.list()).slice(5)) {
      await unlink(join(this.folder,item.id+'.json'));
      await unlink(join(this.folder,item.id+'.sqlite'));
    }
  }
  async snapshot(reason,fromVersion,toVersion) {
    if(!['upgrade','restore'].includes(reason))throw new Error('备份类型无效。');
    await mkdir(this.folder,{recursive:true});
    const created=Date.now(),id=reason+'-'+created+'-'+randomUUID(),file=join(this.folder,id+'.sqlite');
    let source;
    try {
      source=new DatabaseSync(this.database,{readOnly:true});
      await backup(source,file);
    } catch(error) {await unlink(file).catch(()=>{});throw error;}
    finally {source?.close();}
    const item={format:'zhiye-automatic-backup',id,created,reason,fromVersion:fromVersion||null,toVersion,size:(await lstat(file)).size,sha256:await checksum(file)};
    await writeFile(join(this.folder,id+'.json'),JSON.stringify(item,null,2),{flag:'wx'});
    await this.prune();return item;
  }
  async prepareUpgrade(version) {
    try {await lstat(this.database);}catch(error){if(error.code==='ENOENT')return null;throw error;}
    let previous=null;
    try {previous=JSON.parse(await readFile(join(this.dataDir,'library-version.json'),'utf8')).version;}
    catch(error){if(error.code!=='ENOENT'&&!(error instanceof SyntaxError))throw error;}
    if(previous===version)return null;
    return this.snapshot('upgrade',typeof previous==='string'?previous:null,version);
  }
  async recordVersion(version) {
    const file=join(this.dataDir,'library-version.json'),temp=file+'.'+randomUUID()+'.tmp';
    try {await writeFile(temp,JSON.stringify({version}));await rename(temp,file);}
    finally {await unlink(temp).catch(()=>{});}
  }
  async read(id) {
    if(typeof id!=='string'||!ID.test(id))throw new Error('自动备份编号无效。');
    const item=(await this.list()).find(row=>row.id===id);
    if(!item)throw new Error('这份自动备份不存在或已经损坏。');
    const source=join(this.folder,id+'.sqlite');
    if(await checksum(source)!==item.sha256)throw new Error('自动备份校验失败，请使用其他备份。');
    // Migrate a disposable copy so recovery never alters the original snapshot.
    const scratch=await mkdtemp(join(tmpdir(),'zhiye-auto-'));let library;
    try {
      await copyFile(source,join(scratch,'library.sqlite'));
      library=new Library(join(scratch,'library.sqlite'));return library.backup();
    } finally {
      library?.close();
      const target=resolve(scratch),root=resolve(tmpdir());
      if(dirname(target)===root&&target.startsWith(join(root,'zhiye-auto-')))await rm(target,{recursive:true,force:true});
    }
  }
}
module.exports={AutomaticBackups};

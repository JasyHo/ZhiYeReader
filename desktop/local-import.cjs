const { basename,extname,join }=require('node:path');
const { open,readdir }=require('node:fs/promises');
const { parseTxt }=require('./text.cjs');
const { parseEpub }=require('./epub.cjs');

const MAX_FILE=32*1024*1024;
const supported=name=>['.txt','.epub'].includes(extname(name).toLowerCase());

function localBook(filename,bytes) {
  if (typeof filename!=='string'||!supported(filename)) throw new Error('目前支持 TXT 和 EPUB 文件。');
  if (!ArrayBuffer.isView(bytes)||bytes.byteLength>MAX_FILE) throw new Error('文件不能超过 32 MB。');
  const extension=extname(filename);
  const title=basename(filename,extension).trim()||'未命名图书';
  if(extension.toLowerCase()==='.txt')return parseTxt(bytes,title);
  try {return parseEpub(bytes,title);}
  catch(error) {
    if(typeof error.code==='number'||error instanceof URIError) throw new Error('EPUB 文件损坏或格式无效。',{cause:error});
    throw error;
  }
}

async function readBook(path) {
  if (!supported(path)) throw new Error('目前支持 TXT 和 EPUB 文件。');
  const file=await open(path,'r');
  try {
    const info=await file.stat();
    if (!info.isFile()) throw new Error('请选择普通文件。');
    if (info.size>MAX_FILE) throw new Error('文件不能超过 32 MB。');
    const bytes=Buffer.allocUnsafe(info.size+1);
    let length=0;
    while (length<bytes.length) {
      const {bytesRead}=await file.read(bytes,length,bytes.length-length,length);
      if (!bytesRead) break;
      length+=bytesRead;
    }
    if (length!==info.size) throw new Error('读取时文件发生变化，请重新选择。');
    return localBook(path,bytes.subarray(0,length));
  } finally { await file.close(); }
}

async function booksInFolder(path) {
  return (await readdir(path,{withFileTypes:true})).filter(item=>item.isFile()&&supported(item.name))
    .sort((a,b)=>a.name.localeCompare(b.name,'zh-CN',{numeric:true})).map(item=>join(path,item.name));
}

module.exports={localBook,readBook,booksInFolder};

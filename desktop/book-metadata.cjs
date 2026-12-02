const { htmlParagraphs } = require('./content.cjs');

const MAX_COVER_BYTES = 2 * 1024 * 1024;

function descriptionText(value) {
  const text=String(value??'').trim();
  return (/<[a-z][\w:-]*(?:\s|\/?>)/iu.test(text)?
    htmlParagraphs(text).join('\n'):text).slice(0,2000);
}

function suduDescriptionPlaceholder(value) {
  return /^(?:速读谷提供|《[^》]+》无错字精校版).{4,}(?:免费阅读|最新章节|全文阅读|全本|清爽|精校|在线阅读)/us.test(String(value??'').trim());
}

function coverAddress(value,base) {
  if(!value)return '';
  try {
    const url=new URL(value,base);
    return /^https?:$/u.test(url.protocol)&&!url.username&&!url.password?url.href:'';
  } catch { return ''; }
}

function coverData(value) {
  if(!(value instanceof Uint8Array)||value.byteLength>MAX_COVER_BYTES)return '';
  const bytes=Buffer.from(value);
  let type;
  if(bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')))type='png';
  else if(bytes.subarray(0,3).equals(Buffer.from('ffd8ff','hex')))type='jpeg';
  else if(/^GIF8[79]a$/u.test(bytes.toString('ascii',0,6)))type='gif';
  else if(bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP')type='webp';
  return type?'data:image/'+type+';base64,'+bytes.toString('base64'):'';
}

async function fetchCover(url,fetchPage) {
  if(!url)return '';
  try {
    const {bytes}=await fetchPage(url,{image:true,timeout:5000,maxBytes:MAX_COVER_BYTES,
      headers:{Accept:'image/png,image/jpeg,image/webp,image/gif,*/*;q=0.1'}});
    return coverData(bytes);
  } catch { return ''; }
}

module.exports={MAX_COVER_BYTES,descriptionText,suduDescriptionPlaceholder,coverAddress,coverData,fetchCover};

// Counts visible characters, including punctuation, but excluding paragraph breaks and whitespace.
function countWords(paragraphs) {
  return paragraphs.reduce((sum,line)=>sum+Array.from(line.replace(/\s/gu,'')).length,0);
}

function wordCount(value) {
  if(value===null||value===undefined||value==='')return null;
  const text=String(value).replace(/[,，\s]/gu,'').replace(/字$/u,'');
  const match=text.match(/^(\d+(?:\.\d+)?)(万|千|[wk])?$/iu);
  if(!match)return null;
  const count=Math.round(Number(match[1])*({万:10000,千:1000,w:10000,k:1000}[match[2]?.toLowerCase()]??1));
  return Number.isSafeInteger(count)&&count>=0?count:null;
}

function updateTime(value) {
  if(value===null||value===undefined)return '';
  const text=String(value).replace(/^(?:更新时间|更新于|发布时间|发表时间)\s*[:：]?\s*/u,'').trim();
  if(/^\d{10}(?:\d{3})?$/u.test(text)) {
    const stamp=Number(text)*(text.length===10?1000:1);
    return new Date(stamp).toISOString();
  }
  return text.slice(0,80);
}

// read(selector, attribute?) works with both Cheerio and the rule engine's DOM.
function chapterMetadata(read) {
  const explicit=read('meta[property="article:modified_time"],meta[name="chapter:updated_time"],meta[property="chapter:updated_time"]','content')||
    read('.chapter-info time[datetime],.chapter-meta time[datetime],.bookinfo time[datetime],.textinfo time[datetime],.chapter-header time[datetime]','datetime');
  const info=read('.chapter-info,.chapter-meta,.bookinfo,.textinfo,.chapter-header,.info');
  const date=info.match(/(?:更新时间|更新于|发布时间|发表时间)\s*[:：]?\s*(\d{4}[-/.年]\d{1,2}[-/.月]\d{1,2}日?(?:[ T]\d{1,2}:\d{2}(?::\d{2})?)?)/u)?.[1];
  return {updated_at:updateTime(explicit||date)};
}

module.exports={countWords,wordCount,updateTime,chapterMetadata};

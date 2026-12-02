const { randomUUID }=require('node:crypto');
const iconv=require('iconv-lite');
const JSON5=require('json5');
const { inputUrl,getCatalog,fetchChapter }=require('./sources.cjs');
const { pageContext,rows,field,paragraphs,javascript }=require('./source-rules.cjs');

const DEFAULT_ID='builtin:suduguu';
const isDefault=value=>/^(?:www\.)?suduguu\.com$/iu.test(inputUrl(value).hostname);
const DEFAULT_SOURCE={
  bookSourceName:'速读谷',bookSourceUrl:'https://www.suduguu.com',bookSourceGroup:'内置',bookSourceType:0,enabled:true,
  searchUrl:'/i/sor.aspx?key={{key}}&page={{page}}',
  ruleSearch:{bookList:'.item .itemtxt',name:'h3 a@text',author:'p a@text##^作者[：:]\\s*##',bookUrl:'h3 a@href',
    kind:'p span@text',lastChapter:'ul li:first-child a@text'},
  ruleBookInfo:{name:'.itemtxt h1 a@text',author:'.itemtxt p a@text##^作者[：:]\\s*##',intro:'.intro@text'},
  ruleToc:{chapterList:'#list a[href$=".html"]',chapterName:'text',chapterUrl:'@href'},
  ruleContent:{content:'.con@html',nextContentUrl:'//a[normalize-space(.)="下一页"]/@href'}
};

function message(error) {
  if(error.name==='TimeoutError'||error.name==='AbortError')return '书源请求超时。';
  if(error.message==='fetch failed')return '连接书源失败。';
  return error.message;
}

function identity(value) { return inputUrl(value).href.replace(/\/$/u,''); }

function normalize(definition) {
  if(!definition||typeof definition!=='object'||Array.isArray(definition))throw new Error('书源必须是 JSON 对象。');
  const { bookSourceName,bookSourceUrl }=definition;
  if(typeof bookSourceName!=='string'||!bookSourceName.trim())throw new Error('缺少书源名称 bookSourceName。');
  if(typeof bookSourceUrl!=='string'||!bookSourceUrl.trim())throw new Error('缺少书源网址 bookSourceUrl。');
  const base=inputUrl(bookSourceUrl);
  const raw={...definition,bookSourceName:bookSourceName.trim(),bookSourceUrl:base.href};
  return raw;
}

function compatibility(source) {
  if(Number(source.bookSourceType??0)!==0)return '当前支持文字小说书源。';
  if(typeof source.searchUrl!=='string'||!source.searchUrl.trim())return '缺少在线搜索地址 searchUrl。';
  if(!source.ruleSearch?.bookList||!source.ruleSearch?.name||!source.ruleSearch?.bookUrl)return '搜索规则缺少列表、书名或作品链接。';
  if(!source.ruleToc?.chapterList||!source.ruleToc?.chapterName||!source.ruleToc?.chapterUrl)return '缺少章节目录规则。';
  if(!source.ruleContent?.content)return '缺少正文规则。';
  const rules=[source.searchUrl,source.ruleSearch.bookList,source.ruleSearch.name,source.ruleSearch.bookUrl,
    source.ruleBookInfo?.init,source.ruleBookInfo?.tocUrl,source.ruleToc.chapterList,source.ruleToc.chapterName,
    source.ruleToc.chapterUrl,source.ruleToc.nextTocUrl,source.ruleContent.content,source.ruleContent.nextContentUrl];
  if(rules.some(rule=>typeof rule==='string'&&javascript.test(rule))||source.ruleContent.webJs) return '核心规则依赖 JavaScript。';
  if(/["']?webView["']?\s*:\s*true/iu.test(source.searchUrl))return '搜索需要 WebView。';
  return '';
}

function splitRequest(value) {
  const divider=value.search(/,\s*\{/u);
  if(divider<0)return {address:value,options:{}};
  try {return {address:value.slice(0,divider),options:JSON5.parse(value.slice(divider+1))};}
  catch {throw new Error('请求参数无法解析为 JSON 配置。');}
}

function substitute(template,key,page,charset,encoded=true) {
  const encode=term=>{
    if(!encoded)return term;
    if(!charset||/^utf-?8$/iu.test(charset))return encodeURIComponent(term);
    if(!iconv.encodingExists(charset))throw new Error('此书源的搜索编码暂不支持。');
    return Array.from(iconv.encode(term,charset),byte=>'%'+byte.toString(16).padStart(2,'0')).join('').toUpperCase();
  };
  return String(template).replace(/\{\{\s*(key|searchKey|page(?:\s*-\s*1)?)\s*\}\}/gu,(_,value)=>
    value==='key'||value==='searchKey'?encode(key):String(value.includes('-')?page-1:page));
}

function requestSpec(template,base,key='',page=1) {
  if(typeof template!=='string'||javascript.test(template))throw new Error('本请求依赖脚本规则。');
  const {address,options}=splitRequest(template.trim());
  if(!options||typeof options!=='object'||Array.isArray(options))throw new Error('无效的书源请求配置。');
  if(options.webView===true)throw new Error('本请求依赖 WebView。');
  const method=String(options.method??'GET').toUpperCase();
  if(!['GET','POST'].includes(method))throw new Error('书源搜索支持 GET 或 POST。');
  const charset=String(options.charset??'');
  const resolved=substitute(address,key,page,charset);
  if(/\{\{.*?\}\}/u.test(resolved))throw new Error('包含当前无法计算的网址变量。');
  const url=inputUrl(new URL(resolved,base).href).href;
  const headers={};
  if(options.headers&&typeof options.headers==='object') {
    for(const [name,value] of Object.entries(options.headers)) {
      if(typeof value==='string'&&/^(accept|content-type)$/iu.test(name)&&!/[\r\n]/u.test(value))headers[name.toLowerCase()]=value;
    }
  }
  let body;
  if(method==='POST') {
    if(options.body&&typeof options.body==='object') {
      const replaceValues=value=>{
        if(typeof value==='string')return substitute(value,key,page,charset,false);
        if(Array.isArray(value))return value.map(replaceValues);
        if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,replaceValues(v)]));
        return value;
      };
      body=JSON.stringify(replaceValues(options.body));
      headers['content-type']??='application/json';
    } else {
      body=String(options.body??'');
      if(/^\s*[\[{]/u.test(body)) {
        body=body.replace(/\{\{\s*(?:key|searchKey)\s*\}\}/gu,()=>JSON.stringify(key).slice(1,-1));
        body=substitute(body,key,page,charset,false);
        headers['content-type']??='application/json';
      } else {
        body=substitute(body,key,page,charset);
        headers['content-type']??='application/x-www-form-urlencoded';
      }
    }
  }
  return {url,method,body,headers,encoding:charset};
}

function fieldOr(root,rule) {
  if(!rule)return '';
  try {return field(root,rule);}
  catch {return '';}
}

function links(root,rule,base,bookUrl=base) {
  if(!rule)return [];
  const value=String(rule).replace(/\{\{\s*book\.bookUrl\s*\}\}/gu,bookUrl)
    .replace(/\{\{\s*baseUrl\s*\}\}/gu,base);
  const direct=/^https?:/iu.test(value)||(/^\/(?!\/)/u.test(value)&&!/[\[\]()@]/u.test(value)&&!/^\/(?:html|body)(?:\/|$)/iu.test(value));
  const result=direct?value:field(root,value);
  return result.split(/\r?\n/u).flatMap(item=>{
    if(!item.trim())return [];
    try {
      const spec=requestSpec(item,base);
      if(spec.method!=='GET')throw new Error('章节链接需要 GET。');
      return [spec.url];
    } catch(error) {
      if(/WebView|脚本|JSON 配置|网址变量|GET/u.test(error.message))throw error;
      return [];
    }
  });
}

async function parsePage(spec,fetchPage,parse) {
  const response=await fetchPage(spec.url,spec);
  const {root,close}=pageContext(response.html,response.mime);
  try {return parse(root,response.url);}
  finally {close();}
}

async function searchSource(entry,key,page,fetchPage) {
  const {definition}=entry;
  const spec=requestSpec(definition.searchUrl,definition.bookSourceUrl,key,page);
  const rule=definition.ruleSearch;
  return parsePage(spec,fetchPage,(root,base)=>{
    const unique=new Set();
    const results=[];
    for(const item of rows(root,rule.bookList)) {
      const title=field(item,rule.name);
      const url=links(item,rule.bookUrl,base)[0];
      if(!title||!url||unique.has(url))continue;
      unique.add(url);
      results.push({title,author:fieldOr(item,rule.author),kind:fieldOr(item,rule.kind).replace(/\s*\n\s*/gu,' · '),
        lastChapter:fieldOr(item,rule.lastChapter),url,sourceId:entry.id,sourceName:definition.bookSourceName});
    }
    return results;
  });
}

async function sourceCatalog(entry,result,fetchPage) {
  if(entry.id===DEFAULT_ID)return {...await getCatalog(result.url,fetchPage),sourceId:entry.id};
  const raw=entry.definition;
  const infoRule=raw.ruleBookInfo??{};
  const tocRule=raw.ruleToc;
  const info=await parsePage(requestSpec(result.url,raw.bookSourceUrl),fetchPage,(page,url)=>{
    const root=infoRule.init?rows(page,infoRule.init)[0]??page:page;
    return {url,title:fieldOr(root,infoRule.name)||result.title||field(root,root?.nodeType?'h1@text':'name'),
    author:fieldOr(root,infoRule.author)||result.author||'',
    categories:fieldOr(root,infoRule.kind)||result.kind||'',
    description:fieldOr(root,infoRule.intro).slice(0,800),
    toc:links(root,infoRule.tocUrl,url,result.url)[0]||url};
  });
  const seen=new Set(), chapterUrls=new Set(),chapters=[],next=[info.toc];
  while(next.length) {
    const url=next.shift();
    if(seen.has(url))continue;
    if(seen.size>=30)throw new Error('目录分页超过 30 页。');
    seen.add(url);
    const parsed=await parsePage(requestSpec(url,info.url),fetchPage,(root,base)=>({
      chapters:rows(root,tocRule.chapterList).flatMap(item=>{
        const title=field(item,tocRule.chapterName);
        const link=links(item,tocRule.chapterUrl,base,info.url)[0];
        return title&&link?[{key:link,url:link,title}]:[];
      }),
      next:links(root,tocRule.nextTocUrl,base,info.url)
    }));
    for(const chapter of parsed.chapters) {
      if(chapterUrls.has(chapter.key))continue;
      chapterUrls.add(chapter.key);chapters.push(chapter);
    }
    next.push(...parsed.next.filter(item=>!seen.has(item)));
  }
  if(String(tocRule.chapterList).startsWith('-'))chapters.reverse();
  if(!info.title||!chapters.length)throw new Error('没有解析到书名或章节目录。');
  return {title:info.title,author:info.author,categories:info.categories,description:info.description,
    source:'web',sourceId:entry.id,url:info.url,key:'web:'+info.url,chapters};
}

async function sourceChapter(entry,value,fetchPage,nextChapter) {
  if(entry.id===DEFAULT_ID)return fetchChapter(value,fetchPage);
  const rule=entry.definition.ruleContent;
  const seen=new Set(), output=[];
  let current=value;
  while(current&&current!==nextChapter&&!seen.has(current)) {
    if(seen.size>=20)throw new Error('本章分页超过 20 页。');
    seen.add(current);
    const page=await parsePage(requestSpec(current,entry.definition.bookSourceUrl),fetchPage,(root,base)=>({
      paragraphs:paragraphs(root,rule.content,rule.replaceRegex),next:links(root,rule.nextContentUrl,base)[0]
    }));
    if(!page.paragraphs.length)throw new Error('正文规则没有匹配到内容。');
    for(const line of page.paragraphs)if(output.at(-1)!==line)output.push(line);
    current=page.next;
  }
  return {paragraphs:output};
}

class SourceRegistry {
  constructor(library,fetchPage) {this.library=library;this.fetchPage=fetchPage;}

  entries() {
    const custom=this.library.getSetting('book-sources',[]);
    const enabled=this.library.getSetting('builtin-source-enabled',true);
    return [{id:DEFAULT_ID,definition:DEFAULT_SOURCE,enabled,builtin:true},...custom];
  }

  summary() {
    const checks=this.library.getSetting('source-tests',{});
    return this.entries().map(item=>({id:item.id,name:item.definition.bookSourceName,url:item.definition.bookSourceUrl,
      group:item.definition.bookSourceGroup??'',builtin:Boolean(item.builtin),enabled:item.enabled,
      warning:compatibility(item.definition),checked:checks[item.id]??null}));
  }

  one(id,requireEnabled=false) {
    const entry=this.entries().find(item=>item.id===id);
    if(!entry)throw new Error('这个书源已不存在。');
    if(requireEnabled&&!entry.enabled)throw new Error('这个书源已停用，请先在书源管理启用。');
    return entry;
  }

  import(data,id=null) {
    let input=data;
    if(typeof data==='string') {
      if(data.length>4*1024*1024)throw new Error('书源 JSON 超过 4 MB。');
      try {input=JSON.parse(data.replace(/^\uFEFF/u,''));}
      catch {throw new Error('书源文件不是有效的 JSON。');}
    }
    const items=Array.isArray(input)?input:input?.bookSources??input?.sources??[input];
    if(!Array.isArray(items)||!items.length)throw new Error('没有书源可导入。');
    if(id&&items.length!==1)throw new Error('编辑书源时只接受一个 JSON 对象。');
    const custom=this.entries().filter(item=>!item.builtin);
    const known=new Map(this.entries().map(item=>[identity(item.definition.bookSourceUrl),item.id]));
    const report={added:0,updated:0,skipped:0,limited:0,errors:[]};
    items.forEach((definition,index)=>{
      try {
        const source=normalize(definition);
        const key=identity(source.bookSourceUrl);
        const duplicate=known.get(key);
        if(duplicate&&duplicate!==id){if(id)throw new Error('该网址已被另一个书源使用。');report.skipped++;return;}
        const warning=compatibility(source);
        if(id) {
          const at=custom.findIndex(item=>item.id===id);
          if(at<0)throw new Error('内置书源支持启停和导出。');
          custom[at]={id,definition:source,enabled:!warning&&custom[at].enabled};
          const tests=this.library.getSetting('source-tests',{});
          delete tests[id];this.library.putSetting('source-tests',tests);
          report.updated++;
        } else {
          const entry={id:randomUUID(),definition:source,enabled:!warning&&source.enabled!==false};
          known.set(key,entry.id);custom.push(entry);report.added++;
        }
        if(warning)report.limited++;
      } catch(error) {report.errors.push('第 '+(index+1)+' 项：'+message(error));}
    });
    this.library.putSetting('book-sources',custom);
    return {...report,items:this.summary()};
  }

  toggle(id,enabled) {
    const entry=this.one(id);
    const warning=compatibility(entry.definition);
    if(enabled&&warning)throw new Error(warning);
    if(entry.builtin)this.library.putSetting('builtin-source-enabled',Boolean(enabled));
    else this.library.putSetting('book-sources',this.entries().filter(item=>!item.builtin)
      .map(item=>item.id===id?{...item,enabled:Boolean(enabled)}:item));
    return this.summary();
  }

  definition(id) {
    const entry=this.one(id);
    return {...entry.definition,enabled:entry.enabled};
  }

  async search(key,page,id=null) {
    const keyword=String(key??'').trim().slice(0,120);
    if(!keyword)throw new Error('请输入书名或作者。');
    const current=Math.max(1,Math.floor(Number(page)||1));
    const entries=id?[this.one(id,true)]:this.entries().filter(item=>item.enabled&&!compatibility(item.definition));
    if(!entries.length)throw new Error('请先启用至少一个可以搜索的书源。');
    const result=new Array(entries.length);
    let cursor=0;
    await Promise.all(Array.from({length:Math.min(4,entries.length)},async()=>{
      for(let index=cursor++;index<entries.length;index=cursor++) {
        const entry=entries[index];
        const base={id:entry.id,name:entry.definition.bookSourceName};
        try {result[index]={...base,books:await searchSource(entry,keyword,current,this.fetchPage),error:''};}
        catch(error) {result[index]={...base,books:[],error:message(error)};}
      }
    }));
    return result;
  }

  async test(id,key) {
    const entry=this.one(id);
    const keyword=String(key??'').trim().slice(0,120);
    if(!keyword)throw new Error('请输入该书源中已知的书名或作者。');
    const stages=[];
    let title='';
    let stage='搜索';
    try {
      const warning=compatibility(entry.definition);
      if(warning)throw new Error(warning);
      const results=await searchSource(entry,keyword,1,this.fetchPage);
      if(!results.length)throw new Error('没有匹配结果，请换一本该书源有收录的书。');
      stages.push({stage,ok:true,detail:results.length+' 条结果'});
      stage='目录';
      const manifest=await sourceCatalog(entry,results[0],this.fetchPage);
      title=manifest.title;
      stages.push({stage,ok:true,detail:manifest.chapters.length+' 章'});
      stage='正文';
      const item=await sourceChapter(entry,manifest.chapters[0].url,this.fetchPage,manifest.chapters[1]?.url);
      if(!item.paragraphs.length)throw new Error('没有可读正文。');
      stages.push({stage,ok:true,detail:item.paragraphs.length+' 段'});
    } catch(error) {stages.push({stage,ok:false,detail:message(error)});}
    const report={when:Date.now(),title,stages,ok:stages.length===3&&stages.every(item=>item.ok)};
    const tests=this.library.getSetting('source-tests',{});
    this.library.putSetting('source-tests',{...tests,[id]:report});
    return report;
  }

  catalog(result) {return sourceCatalog(this.one(result.sourceId,true),result,this.fetchPage);}

  catalogForBook(book) {
    const id=this.library.getSetting('source-for-book:'+book.id,null);
    if(!id)return isDefault(book.url)?this.catalog({sourceId:DEFAULT_ID,url:book.url}):getCatalog(book.url,this.fetchPage);
    return this.catalog({sourceId:id,url:book.url,title:book.title,author:book.author,kind:book.categories});
  }

  catalogForUrl(value) {
    const url=inputUrl(value);
    if(isDefault(url.href))return this.catalog({sourceId:DEFAULT_ID,url:url.href});
    const compatible=this.entries().filter(item=>!item.builtin&&item.enabled&&!compatibility(item.definition)&&
      inputUrl(item.definition.bookSourceUrl).hostname===url.hostname);
    const matches=compatible.filter(item=>url.pathname.startsWith(inputUrl(item.definition.bookSourceUrl).pathname));
    if(matches.length===1)return this.catalog({sourceId:matches[0].id,url:url.href});
    return getCatalog(url.href,this.fetchPage);
  }

  chapter(item) {
    const id=item.sourceId??this.library.getSetting('source-for-book:'+item.book_id,null)??(isDefault(item.url)?DEFAULT_ID:null);
    if(!id)return fetchChapter(item.url,this.fetchPage);
    const next=item.nextUrl??(item.book_id?this.library.get('SELECT n.url FROM chapters n JOIN chapters c ON n.book_id=c.book_id WHERE c.id=? AND n.ordinal>c.ordinal ORDER BY n.ordinal LIMIT 1',item.id)?.url:undefined);
    return sourceChapter(this.one(id,true),item.url,this.fetchPage,next);
  }
}

module.exports={SourceRegistry,DEFAULT_SOURCE,DEFAULT_ID,compatibility,requestSpec,searchSource,sourceCatalog,sourceChapter};

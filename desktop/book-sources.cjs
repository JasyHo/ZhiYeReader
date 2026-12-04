const { createHash, randomUUID }=require('node:crypto');
const iconv=require('iconv-lite');
const JSON5=require('json5');
const { inputUrl,getCatalog,fetchChapter,isSudu }=require('./sources.cjs');
const { pageContext,rows,field,paragraphs,templateValues }=require('./source-rules.cjs');
const {javascript,bindingExpression,scriptNeeded,scriptRestriction,withScript}=require('./legado-script.cjs');
const { coverAddress,descriptionText }=require('./book-metadata.cjs');
const { wordCount,updateTime,chapterMetadata }=require('./chapter-metadata.cjs');
const {updatedHealth,healthPriority,unusableReason}=require('./source-health.cjs');

const { inspectWebsite } = require('./website-source.cjs');
const { decodeSources, sourceList, readSourceLink, SOURCE_BATCH_LIMIT } = require('./source-link.cjs');

const catalogOnly = source => source.zhiyeGenerated?.mode === 'link' && !source.searchUrl;

const DEFAULT_ID='builtin:suduguu';
const comparable=value=>String(value??'').normalize('NFKC').toLowerCase().replace(/[\p{P}\p{Z}\s]/gu,'');
const isDefault=isSudu;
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
  if(['ENOTFOUND','ENOENT','EAI_AGAIN'].includes(error.code))return '无法解析书源域名。';
  return error.message;
}

function sourceUrl(value) {
  const address = inputUrl(value);
  address.hash = new URL(value.trim()).hash;
  return address;
}

function identity(value) {
  const address = sourceUrl(value);
  const hash = address.hash;
  address.hash = '';
  return address.href.replace(/\/$/u,'') + hash;
}

function normalize(definition) {
  if(!definition||typeof definition!=='object'||Array.isArray(definition))throw new Error('书源必须是 JSON 对象。');
  const { bookSourceName,bookSourceUrl }=definition;
  if(typeof bookSourceName!=='string'||!bookSourceName.trim())throw new Error('缺少书源名称 bookSourceName。');
  if(typeof bookSourceUrl!=='string'||!bookSourceUrl.trim())throw new Error('缺少书源网址 bookSourceUrl。');
  const base=sourceUrl(bookSourceUrl);
  const raw={...definition,bookSourceName:bookSourceName.trim(),bookSourceUrl:base.href};
  return raw;
}

function usesZhenhunAdapter(source) {
  const url=sourceUrl(source.bookSourceUrl);
  return ['www.zhenhunxiaoshuo.com','zhenhunxiaoshuo.com'].includes(url.hostname)&&
    url.pathname==='/chaxun.html'&&scriptNeeded(source);
}

function usableSource(source) {
  if(!usesZhenhunAdapter(source))return source;
  return {...source,bookSourceUrl:'https://www.zhenhunxiaoshuo.com/',
    searchUrl:'/wp-json/wp/v2/categories?search={{key}}&page={{page}}&per_page=20&_fields=name,link,description',
    ruleSearch:{bookList:'$[*]',name:'name',bookUrl:'link',intro:'description'},
    ruleBookInfo:{name:'.focusbox-title@text',author:'title@text##^[^_]+_([^_]+?)(?:小说作品|_).*##$1',intro:'.focusbox-text p@text'},
    ruleToc:{chapterList:'.excerpts article a[title][href]:not([title$="简介"])',chapterName:'text',chapterUrl:'@href'},
    ruleContent:{content:'article.article-content@html'}
  };
}

function compatibility(definition) {
  const source=usableSource(definition);
  if(Number(source.bookSourceType??0)!==0)return '当前支持文字小说书源。';
  if (!catalogOnly(source)) {
    if(typeof source.searchUrl!=='string'||!source.searchUrl.trim())return '缺少在线搜索地址 searchUrl。';
    if(!source.ruleSearch?.bookList||!source.ruleSearch?.name||!source.ruleSearch?.bookUrl)return '搜索规则缺少列表、书名或作品链接。';
  }
  if(!source.ruleToc?.chapterList||!source.ruleToc?.chapterName||!source.ruleToc?.chapterUrl)return '缺少章节目录规则。';
  if(!source.ruleContent?.content)return '缺少正文规则。';
  const restriction=scriptRestriction(source);
  if(restriction)return restriction;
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
    if(/^escape$/iu.test(charset))return term.replace(/[^\w@*+./-]/gu,letter=>letter.split('').map(unit=>{
      const code=unit.charCodeAt(0);
      return code<256?'%'+code.toString(16).padStart(2,'0').toUpperCase():'%u'+code.toString(16).padStart(4,'0').toUpperCase();
    }).join(''));
    if(!charset||/^utf-?8$/iu.test(charset))return encodeURIComponent(term);
    if(!iconv.encodingExists(charset))throw new Error('此书源的搜索编码暂不支持。');
    return Array.from(iconv.encode(term,charset),byte=>'%'+byte.toString(16).padStart(2,'0')).join('').toUpperCase();
  };
  const input=String(template).replace(/\{\{\s*\(\s*page\s*-\s*1\s*\)\s*\*\s*(\d{1,3})\s*\}\}/gu,(_,size)=>String((page-1)*Number(size)));
  return input.replace(/\{\{\s*(key(?:\[\d{1,2}\])?|searchKey|page(?:\s*-\s*1)?)\s*\}\}/gu,(_,value)=>{
    if (value.startsWith('page')) return String(value.includes('-')?page-1:page);
    const index = value.match(/\[(\d+)\]/u);
    return encode(index ? Array.from(key)[Number(index[1])] ?? '' : key);
  });
}

function requestSpec(template,base,key='',page=1,script) {
  if(typeof template!=='string')throw new Error('书源请求地址无效。');
  if(javascript.test(template))template=field('',template,'text',script);
  if(!template.trim())throw new Error('书源没有生成请求地址。');
  const {address,options}=splitRequest(template.trim());
  const expand=value=>script?value.replace(/\{\{([\s\S]*?)\}\}/gu,(match,expression)=>
    bindingExpression.test(expression)?String(script.run(expression,'')??''):match):value;
  if(!options||typeof options!=='object'||Array.isArray(options))throw new Error('无效的书源请求配置。');
  if(options.webView===true)throw new Error('本请求依赖 WebView。');
  const method=String(options.method??'GET').toUpperCase();
  if(!['GET','POST'].includes(method))throw new Error('书源搜索支持 GET 或 POST。');
  const charset=String(options.charset??'');
  const resolved=substitute(expand(address),key,page,charset);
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
        if(typeof value==='string')return substitute(expand(value),key,page,charset,false);
        if(Array.isArray(value))return value.map(replaceValues);
        if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,replaceValues(v)]));
        return value;
      };
      body=JSON.stringify(replaceValues(options.body));
      headers['content-type']??='application/json';
    } else {
      body=expand(String(options.body??''));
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

function fieldOr(root,rule,script) {
  if(!rule)return '';
  try {return field(root,rule,'text',script);}
  catch {return '';}
}

function linkSpecs(root,rule,base,bookUrl=base,script) {
  if(!rule)return [];
  const value=String(rule).replace(/@get:\{([^{}]+)\}/gu,(_,key)=>{
    if(!script)throw new Error('书源变量需要解析上下文。');
    return String(script.run('java.get('+JSON.stringify(key.trim())+')','')??'');
  }).replace(/\{\{\s*book\.bookUrl\s*\}\}/gu,bookUrl)
    .replace(/\{\{\s*baseUrl\s*\}\}/gu,base);
  const shape=value.replace(/\{\{[\s\S]*?\}\}|\{(\$\.[\w.[\]-]+)\}/gu,'field');
  const direct=!javascript.test(value)&&(/^https?:/iu.test(shape)||(/^\/(?!\/)/u.test(shape)&&!/[\[\]()@]/u.test(shape)&&!/^\/(?:html|body)(?:\/|$)/iu.test(shape)));
  let missing=false;
  const required=text=>{if(!text)missing=true;return text;};
  const result=direct?templateValues(value,root,script,'text',required)
    .replace(/\{(\$\.[\w.[\]-]+)\}/gu,(_,expression)=>required(field(root,expression,'text',script))):
    field(root,value,'text',script);
  if(missing)return [];
  return result.split(/\r?\n/u).flatMap(item=>{
    if(!item.trim())return [];
    try {
      return [requestSpec(item,base,'',1,script)];
    } catch(error) {
      if(/WebView|脚本|JSON 配置|网址变量|GET/u.test(error.message))throw error;
      return [];
    }
  });
}

function getLinks(root,rule,base,bookUrl,script) {
  return linkSpecs(root,rule,base,bookUrl,script).map(spec=>{
    if(spec.method!=='GET')throw new Error('章节正文链接需要 GET。');
    return spec.url;
  });
}

function postReference(spec) {
  return spec.method==='POST'?spec.url+','+JSON.stringify({
    method:spec.method,body:spec.body,headers:spec.headers,charset:spec.encoding
  }):undefined;
}

async function parsePage(spec,fetchPage,parse,script) {
  const response=await fetchPage(spec.url,spec);
  const {root,close}=pageContext(response.html,response.mime);
  if(script)script.bindings.baseUrl=response.url;
  try {return parse(root,response.url);}
  finally {close();}
}

async function searchSource(entry,key,page,fetchPage) {
  const definition=usableSource(entry.definition);
  return withScript(definition,script=>searchWithRules(entry,definition,key,page,fetchPage,script));
}

async function searchWithRules(entry,definition,key,page,fetchPage,script) {
  if(script)Object.assign(script.bindings,{key,searchKey:key,page});
  const spec=requestSpec(definition.searchUrl,definition.bookSourceUrl,key,page,script);
  const rule=definition.ruleSearch;
  const books=await parsePage(spec,fetchPage,(root,base)=>{
    const unique=new Set();
    const results=[];
    for(const item of rows(root,rule.bookList,script)) {
      const title=field(item,rule.name,'text',script);
      const spec=linkSpecs(item,rule.bookUrl,base,base,script)[0];
      if(!title||!spec)continue;
      const request=postReference(spec);
      const locator=request??spec.url;
      if(unique.has(locator))continue;
      unique.add(locator);
      results.push({title,author:fieldOr(item,rule.author,script),kind:fieldOr(item,rule.kind,script).replace(/\s*\n\s*/gu,' · '),
        lastChapter:fieldOr(item,rule.lastChapter,script),description:descriptionText(fieldOr(item,rule.intro,script)),
        coverUrl:coverAddress(fieldOr(item,rule.coverUrl,script),base),url:spec.url,request,sourceId:entry.id,sourceName:definition.bookSourceName});
    }
    return results;
  },script);
  if(books.length||page!==1||!usesZhenhunAdapter(entry.definition))return books;
  const authorPage=new URL('/'+encodeURIComponent(key)+'/',definition.bookSourceUrl);
  try {
    return await parsePage(requestSpec(authorPage.href,definition.bookSourceUrl),fetchPage,(root,base)=>{
      if(comparable(field(root,'.article-title@text'))!==comparable(key+'作品集'))return [];
      return rows(root,'.article-content table a[href]').slice(0,40).flatMap(item=>{
        const title=field(item,'text');
        const link=linkSpecs(item,'@href',base)[0];
        return title&&link&&new URL(link.url).origin===authorPage.origin?
          [{title,author:key,kind:'',lastChapter:'',url:link.url,sourceId:entry.id,sourceName:definition.bookSourceName}]:[];
      });
    });
  } catch(error) {
    if(error.message==='书源返回 HTTP 404。')return [];
    throw error;
  }
}

async function sourceCatalog(entry,result,fetchPage,metadataOnly=false) {
  if(entry.id===DEFAULT_ID||!result.request&&isSudu(result.url)&&/^\/\d+(?:\/|$)/u.test(inputUrl(result.url).pathname)) {
    return {...await getCatalog(result.url,fetchPage,metadataOnly),sourceId:entry.id};
  }
  const raw=usableSource(entry.definition);
  return withScript(raw,script=>catalogWithRules(entry,raw,result,fetchPage,metadataOnly,script));
}

async function catalogWithRules(entry,raw,result,fetchPage,metadataOnly,script) {
  if(script)script.bindings.book={bookUrl:result.url,name:result.title??'',author:result.author??''};
  const infoRule=raw.ruleBookInfo??{};
  const tocRule=raw.ruleToc;
  const request=requestSpec(result.request??result.url,raw.bookSourceUrl);
  if(result.request && request.url!==inputUrl(result.url).href)throw new Error('作品请求与搜索结果地址不一致。');
  const reference=postReference(request);
  const parseToc=(root,base)=>({
    chapters:rows(root,tocRule.chapterList,script).flatMap(item=>{
      const title=field(item,tocRule.chapterName,'text',script);
      if(script)script.bindings.chapter={title};
      const link=getLinks(item,tocRule.chapterUrl,base,result.url,script)[0];
      return title&&link?[{key:link,url:link,title,word_count:wordCount(field(item,tocRule.wordCount||tocRule.chapterWordCount,'text',script)),
        updated_at:updateTime(field(item,tocRule.updateTime,'text',script))}]:[];
    }),
    next:linkSpecs(root,tocRule.nextTocUrl,base,result.url,script)
  });
  const info=await parsePage(request,fetchPage,(page,url)=>{
    const root=infoRule.init?rows(page,infoRule.init,script)[0]??page:page;
    const html=page?.nodeType===9;
    const fallback=rule=>html?fieldOr(page,rule):'';
    const description=descriptionText(fieldOr(root,infoRule.intro,script)||result.description||
      fallback('meta[property="og:novel:description"]@content||meta[property="og:description"]@content||meta[name="description"]@content||.intro@html||#intro@html'));
    const coverUrl=coverAddress(fieldOr(root,infoRule.coverUrl,script),url)||coverAddress(result.coverUrl,url)||
      coverAddress(fallback('meta[property="og:image"]@content||meta[name="twitter:image"]@content||img.book-cover@src||.book-cover img@src||#fmimg img@src'),url);
    const coverPage=!coverUrl&&usesZhenhunAdapter(entry.definition)?
      coverAddress(fallback('.excerpts article a[title$="简介"]@href'),url):'';
    const toc=metadataOnly?null:linkSpecs(root,infoRule.tocUrl,url,result.url,script)[0];
    return {url,title:fieldOr(root,infoRule.name,script)||result.title||field(root,root?.nodeType?'h1@text':'name'),
      author:fieldOr(root,infoRule.author,script)||result.author||'',
      categories:fieldOr(root,infoRule.kind,script)||result.kind||'',
      description,coverUrl,coverPage,toc,initial:metadataOnly||toc?null:parseToc(page,url)};
  },script);
  if(script)Object.assign(script.bindings.book,{name:info.title,author:info.author});
  if(info.coverPage&&new URL(info.coverPage).origin===new URL(raw.bookSourceUrl).origin) {
    try {
      info.coverUrl=await parsePage({url:info.coverPage,timeout:5000},fetchPage,(root,base)=>
        coverAddress(fieldOr(root,'article.article-content .wp-caption img@src'),base));
    } catch { /* The public catalog can be read even when artwork is unavailable. */ }
  }
  const details={title:info.title,author:info.author,categories:info.categories,description:info.description,coverUrl:info.coverUrl};
  if(metadataOnly)return details;
  const seen=new Set(), chapterUrls=new Set(),chapters=[];
  const next=[];
  function append(parsed) {
    for(const chapter of parsed.chapters) {
      if(chapterUrls.has(chapter.key))continue;
      chapterUrls.add(chapter.key);chapters.push(chapter);
    }
    next.push(...parsed.next);
  }
  if(info.initial) {
    append(info.initial);
    seen.add(reference??info.url);
  } else next.push(info.toc);
  while(next.length) {
    const spec=next.shift();
    const locator=postReference(spec)??spec.url;
    if(seen.has(locator))continue;
    if(seen.size>=30)throw new Error('目录分页超过 30 页。');
    seen.add(locator);
    append(await parsePage(spec,fetchPage,parseToc,script));
  }
  if(String(tocRule.chapterList).startsWith('-'))chapters.reverse();
  if(!info.title||!chapters.length)throw new Error('没有解析到书名或章节目录。');
  const suffix=reference?'#post-'+createHash('sha256').update(reference).digest('hex'):'';
  return {...details,source:'web',sourceId:entry.id,sourceRequest:reference,url:reference?chapters[0].url:info.url,key:'web:'+info.url+suffix,chapters};
}

async function sourceChapter(entry,value,fetchPage,nextChapter) {
  if(entry.id===DEFAULT_ID)return fetchChapter(value,fetchPage);
  const definition=usableSource(entry.definition);
  return withScript(definition,script=>chapterWithRules(definition,value,fetchPage,nextChapter,script));
}

async function chapterWithRules(definition,value,fetchPage,nextChapter,script) {
  if(script)script.bindings.chapter={url:value};
  const rule=definition.ruleContent;
  const seen=new Set(), output=[];
  let current=value;
  let generic=false;
  let updated_at='';
  while(current&&current!==nextChapter&&!seen.has(current)) {
    if(seen.size>=20)throw new Error('本章分页超过 20 页。');
    seen.add(current);
    const page=await parsePage(requestSpec(current,definition.bookSourceUrl),fetchPage,(root,base)=>{
      let content=paragraphs(root,rule.content,rule.replaceRegex,script);
      if (root?.nodeType===9 && content.length===1) {
        const only=comparable(content[0]);
        if (only && Array.from(root.querySelectorAll('h1,h2,h3')).some(node=>comparable(node.textContent)===only)) content=[];
      }
      if (!content.length && root?.nodeType === 9 && !definition.zhiyeGenerated) {
        const selector = [
          'article.article-content', '.reading-content', '#chaptercontent', '#chapter-content', '.read-content', '.chapter-content'
        ].find(item => root.querySelectorAll(item).length === 1);
        if (selector) {
          const fallback = paragraphs(root,selector+'@html');
          if (fallback.join('').length >= 150) { content=fallback; generic=true; }
        }
      }
      const metadata=root?.nodeType===9?chapterMetadata((selector,attribute)=>{
        const nodes=Array.from(root.querySelectorAll(selector));
        return attribute?nodes[0]?.getAttribute(attribute):nodes.map(node=>node.textContent).join(' ');
      }):{updated_at:''};
      return {paragraphs:content,...metadata,next:getLinks(root,rule.nextContentUrl,base,base,script)[0]};
    },script);
    if(!page.paragraphs.length)throw new Error('正文规则没有匹配到内容，或只匹配到章节标题。');
    if(seen.size===1)updated_at=page.updated_at;
    for(const line of page.paragraphs)if(output.at(-1)!==line)output.push(line);
    current=page.next;
  }
  return {paragraphs:output,generic,updated_at};
}

class SourceRegistry {
  constructor(library,fetchPage) {this.library=library;this.fetchPage=fetchPage;}

  entries() {
    const custom=this.library.getSetting('book-sources',[]);
    const enabled=this.library.getSetting('builtin-source-enabled',true);
    const builtin=this.library.getSetting('builtin-source-removed',false)?[]:[{id:DEFAULT_ID,definition:DEFAULT_SOURCE,enabled,builtin:true}];
    return [...builtin,...custom];
  }

  summary() {
    const checks=this.library.getSetting('source-tests',{});
    return this.entries().map(item=>{
      const warning=compatibility(item.definition),checked=checks[item.id]??null,health=this.library.getSetting('source-health:'+item.id,null);
      return {id:item.id,name:item.definition.bookSourceName,url:item.definition.bookSourceUrl,
      group:item.definition.bookSourceGroup??'',builtin:Boolean(item.builtin),enabled:item.enabled,
      warning,adapted:usesZhenhunAdapter(item.definition),scripted:scriptNeeded(usableSource(item.definition)),searchable:!catalogOnly(item.definition),checked,
      health,unusableReason:unusableReason(warning,checked,health)};});
  }

  one(id,requireEnabled=false) {
    const entry=this.entries().find(item=>item.id===id);
    if(!entry)throw new Error('这个书源已不存在。');
    if(requireEnabled&&!entry.enabled)throw new Error('这个书源已停用，请先在书源管理启用。');
    return entry;
  }

  async importLink(value, filter) {
    const items = await readSourceLink(value, filter, this.fetchPage);
    return this.import(items, null, items.length > SOURCE_BATCH_LIMIT);
  }

  import(data,id=null,keepDisabled=false) {
    const items=sourceList(decodeSources(data));
    if(!Array.isArray(items)||!items.length)throw new Error('没有书源可导入。');
    if(id&&items.length!==1)throw new Error('编辑书源时只接受一个 JSON 对象。');
    const custom=this.entries().filter(item=>!item.builtin);
    const known=new Map(this.entries().map(item=>[identity(item.definition.bookSourceUrl),item.id]));
    const report={added:0,updated:0,skipped:0,limited:0,disabled:0,errors:[]};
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
          const entry={id:randomUUID(),definition:source,enabled:!warning&&!keepDisabled&&source.enabled!==false};
          known.set(key,entry.id);custom.push(entry);report.added++;
          if(!warning&&!entry.enabled)report.disabled++;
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
    return this.setEnabled([id],enabled).items;
  }

  disableUnusable() {
    return this.setEnabled(this.summary().filter(item=>item.enabled&&item.unusableReason).map(item=>item.id),false);
  }

  setEnabled(ids,enabled) {
    const selected=new Set(Array.isArray(ids)?ids:[]);
    const entries=this.entries();
    const blocked=entries.filter(item=>selected.has(item.id)&&enabled&&compatibility(item.definition));
    for(const item of blocked)selected.delete(item.id);
    const changed=entries.filter(item=>selected.has(item.id)&&item.enabled!==Boolean(enabled));
    const changes=new Set(changed.map(item=>item.id));
    this.library.transaction(()=>{
      if(changes.has(DEFAULT_ID))this.library.putSetting('builtin-source-enabled',Boolean(enabled));
      if(changes.size-(changes.has(DEFAULT_ID)?1:0)>0)this.library.putSetting('book-sources',entries.filter(item=>!item.builtin)
        .map(item=>changes.has(item.id)?{...item,enabled:Boolean(enabled)}:item));
    });
    return {changed:changed.length,blocked:blocked.length,items:this.summary()};
  }

  remove(ids) {
    const selected=new Set(Array.isArray(ids)?ids:[]);
    const entries=this.entries();
    const removed=entries.filter(item=>selected.has(item.id));
    this.library.transaction(()=>{
      if(removed.some(item=>item.builtin))this.library.putSetting('builtin-source-removed',true);
      this.library.putSetting('book-sources',entries.filter(item=>!item.builtin&&!selected.has(item.id)));
      const tests=this.library.getSetting('source-tests',{});
      for(const item of removed)delete tests[item.id];
      this.library.putSetting('source-tests',tests);
    });
    return {changed:removed.length,blocked:0,items:this.summary()};
  }

  restoreBuiltin() {
    this.library.transaction(()=>{
      this.library.putSetting('builtin-source-removed',false);
      this.library.putSetting('builtin-source-enabled',true);
    });
    return this.summary();
  }

  definition(id) {
    const entry=this.one(id);
    return {...entry.definition,enabled:entry.enabled};
  }

  async search(key,page,id=null,options={}) {
    const keyword=String(key??'').trim().slice(0,120);
    if(!keyword)throw new Error('请输入书名或作者。');
    const current=Math.max(1,Math.floor(Number(page)||1));
    let entries=id?[this.one(id,true)]:this.entries().filter(item=>item.enabled&&!compatibility(item.definition)&&!catalogOnly(item.definition));
    if(options.ids) {const wanted=new Set(options.ids);entries=entries.filter(entry=>wanted.has(entry.id));}
    if(!entries.length)throw new Error('请先启用至少一个可以搜索的书源。');
    if (id && catalogOnly(entries[0].definition)) throw new Error('这个书源只能通过目录链接使用。');
    const priorities=new Map(entries.map(entry=>[entry.id,healthPriority(this.library.getSetting('source-health:'+entry.id,null))]));
    entries.sort((a,b)=>priorities.get(b.id)-priorities.get(a.id));
    options.onStart?.(entries.map(entry=>({id:entry.id,name:entry.definition.bookSourceName,books:[],error:'',state:'queued'})));
    const result=new Array(entries.length);
    let cursor=0;
    await Promise.all(Array.from({length:Math.min(4,entries.length)},async()=>{
      for(let index=cursor++;index<entries.length;index=cursor++) {
        if(options.signal?.aborted)break;
        const entry=entries[index];
        const base={id:entry.id,name:entry.definition.bookSourceName};
        options.onResult?.({...base,books:[],error:'',state:'searching'});
        const started=Date.now();
        const deadline=AbortSignal.timeout(options.timeout??12000);
        const signal=options.signal?AbortSignal.any([options.signal,deadline]):deadline;
        const fetchPage=(url,spec={})=>{signal.throwIfAborted();return this.fetchPage(url,{...spec,signal});};
        try {
          const books=await new Promise((resolve,reject)=>{
            const aborted=()=>reject(signal.reason);
            signal.addEventListener('abort',aborted,{once:true});
            Promise.resolve().then(()=>{signal.throwIfAborted();return searchSource(entry,keyword,current,fetchPage);}).then(resolve,reject)
              .finally(()=>signal.removeEventListener('abort',aborted));
          });
          result[index]={...base,books,error:'',state:'done',elapsedMs:Date.now()-started};
        } catch(error) {
          if(options.signal?.aborted)break;
          result[index]={...base,books:[],error:message(error),state:'failed',elapsedMs:Date.now()-started};
        }
        if(!options.signal?.aborted) {
          const key='source-health:'+entry.id;
          const health=updatedHealth(this.library.getSetting(key,null),result[index].state==='done',result[index].elapsedMs);
          this.library.putSetting(key,health);
          result[index].health=health;
          options.onResult?.(result[index]);
        }
      }
    }));
    return result.filter(Boolean);
  }

  async test(id,key,options={}) {
    const entry=this.one(id);
    const keyword=String(key??'').trim().slice(0,120);
    const onlyCatalog = catalogOnly(entry.definition);
    if(!keyword&&!onlyCatalog)throw new Error('请输入该书源中已知的书名或作者。');
    const stages=[];
    let title='';
    let stage='规则兼容性';
    let inconclusive=false;
    const signal=AbortSignal.timeout(options.timeout??25000);
    const fetchPage=(url,spec={})=>{signal.throwIfAborted();return this.fetchPage(url,{...spec,signal});};
    try {
      const warning=compatibility(entry.definition);
      if(warning)throw new Error(warning);
      stage=onlyCatalog?'目录':'搜索';
      let candidate = { url: entry.definition.zhiyeGenerated?.sampleUrl };
      if (!onlyCatalog) {
        const results = await searchSource(entry, keyword, 1, fetchPage);
        if (!results.length) {inconclusive=true;throw new Error('没有匹配结果，请换一本该书源有收录的书。');}
        const normalized = comparable(keyword);
        candidate = results.find(item=>comparable(item.title)===normalized) ??
          results.find(item=>[item.title,item.author].some(value=>normalized&&comparable(value).includes(normalized)));
        if (!candidate) {inconclusive=true;throw new Error('站点返回 '+results.length+' 条结果，但书名和作者都没有匹配测试词。');}
        stages.push({stage,ok:true,detail:results.length+' 条结果'});
      } else if (inputUrl(candidate.url).origin !== inputUrl(entry.definition.bookSourceUrl).origin) {
        throw new Error('样例目录与书源网址需要使用同一站点。');
      }
      stage='目录';
      const manifest=await sourceCatalog(entry,candidate,fetchPage);
      title=manifest.title;
      stages.push({stage,ok:true,detail:manifest.chapters.length+' 章'});
      stage='正文';
      const item=await sourceChapter(entry,manifest.chapters[0].url,fetchPage,manifest.chapters[1]?.url);
      if(!item.paragraphs.length)throw new Error('没有可读正文。');
      stages.push({stage,ok:true,detail:item.paragraphs.length+' 段'+(item.generic?'（通用正文规则）':'')});
    } catch(error) {stages.push({stage,ok:false,detail:message(error)});}
    const report={when:Date.now(),title,stages,inconclusive,ok:stages.length===(onlyCatalog?2:3)&&stages.every(item=>item.ok)};
    const tests=this.library.getSetting('source-tests',{});
    const current=this.entries().find(item=>item.id===id);
    if(current&&JSON.stringify(current.definition)===JSON.stringify(entry.definition)) {
      this.library.putSetting('source-tests',{...tests,[id]:report});
    }
    return report;
  }

  async inspect(value,fetchPage=this.fetchPage) {
    const url = inputUrl(value);
    let existing;
    if (isDefault(url.href) && this.entries().some(entry=>entry.id===DEFAULT_ID&&entry.enabled)) return { manifest: await this.catalog({ sourceId: DEFAULT_ID, url: url.href },false,fetchPage) };
    for (const entry of this.matches(url).slice(0, 3)) {
      try {
        const manifest = await this.catalog({ sourceId: entry.id, url: url.href },false,fetchPage);
        existing = manifest;
        await this.chapter({ sourceId: entry.id, url: manifest.chapters[0].url, nextUrl: manifest.chapters[1]?.url },fetchPage);
        return { manifest };
      } catch { /* Try another adapter or recognize the page structure. */ }
    }
    try {
      const definition = await inspectWebsite(url.href, fetchPage);
      const entry = { id: 'candidate', definition };
      const sample = definition.zhiyeGenerated.sampleUrl;
      const manifest = await sourceCatalog(entry, { url: sample }, fetchPage);
      if (manifest.chapters.length < 2) throw new Error('生成的目录规则匹配不足两章。');
      const first = await sourceChapter(entry, manifest.chapters[0].url, fetchPage, manifest.chapters[1]?.url);
      if (first.paragraphs.join('').length < 100) throw new Error('生成的正文规则没有匹配到足够的正文。');
      if (!catalogOnly(definition)) {
        try {
          const results = await searchSource(entry, manifest.title, 1, fetchPage);
          if (!results.some(item => item.url === sample)) throw new Error('搜索结果中没有原作品。');
        } catch {
          delete definition.searchUrl;
          delete definition.ruleSearch;
          definition.zhiyeGenerated.mode = 'link';
        }
      }
      const { sourceId, ...book } = manifest;
      return { manifest: { ...book, sourceDefinition: definition }, definition, sample: first.paragraphs };
    } catch (error) {
      if (existing) return { manifest: existing };
      try { return { manifest: await getCatalog(url.href, fetchPage) }; }
      catch { throw error; }
    }
  }

  saveGenerated(definition) {
    const duplicate = this.entries().find(item => identity(item.definition.bookSourceUrl) === identity(definition.bookSourceUrl));
    if (duplicate) throw new Error('该站点已有书源。请在书源管理检查现有规则。');
    const report = this.import(definition);
    const entry = report.items.find(item => identity(item.url) === identity(definition.bookSourceUrl));
    if (!report.added || !entry) throw new Error(report.errors[0] || '书源未能保存。');
    return entry;
  }

  matches(url) {
    return this.entries().filter(item=>!item.builtin&&item.enabled&&!compatibility(item.definition)&&
      inputUrl(item.definition.bookSourceUrl).hostname===url.hostname&&
      url.pathname.startsWith(inputUrl(item.definition.bookSourceUrl).pathname));
  }

  catalog(result,metadataOnly=false,fetchPage=this.fetchPage) {return sourceCatalog(this.one(result.sourceId,true),result,fetchPage,metadataOnly);}

  catalogForBook(book,metadataOnly=false) {
    const source=this.library.getSetting('source-for-book:'+book.id,null);
    return this.catalogForSource(book,source,metadataOnly);
  }

  catalogForSource(book,id,metadataOnly=false,fetchPage=this.fetchPage) {
    if (id && typeof id === 'object') {
      if(id.request&&id.id)return this.catalog({sourceId:id.id,request:id.request,url:requestSpec(id.request,book.url).url,
        title:book.title,author:book.author,kind:book.categories},metadataOnly,fetchPage);
      return sourceCatalog({id:'website',definition:id},book,fetchPage,metadataOnly);
    }
    if(!id)return isDefault(book.url)?this.catalog({sourceId:DEFAULT_ID,url:book.url},metadataOnly,fetchPage):getCatalog(book.url,fetchPage,metadataOnly);
    return this.catalog({sourceId:id,url:book.url,title:book.title,author:book.author,kind:book.categories},metadataOnly,fetchPage);
  }

  catalogForUrl(value,fetchPage=this.fetchPage) {
    const url=inputUrl(value);
    if(isDefault(url.href)&&this.entries().some(entry=>entry.id===DEFAULT_ID&&entry.enabled))return this.catalog({sourceId:DEFAULT_ID,url:url.href},false,fetchPage);
    const matches=this.matches(url);
    if(matches.length===1)return this.catalog({sourceId:matches[0].id,url:url.href},false,fetchPage);
    return this.inspect(url.href,fetchPage).then(result => result.manifest);
  }

  chapter(item,fetchPage=this.fetchPage) {
    const id=item.sourceId??this.library.getSetting('source-for-book:'+item.book_id,null)??(isDefault(item.url)?DEFAULT_ID:null);
    if(!id)return fetchChapter(item.url,fetchPage);
    const next=item.nextUrl??(item.book_id?this.library.get('SELECT n.url FROM chapters n JOIN chapters c ON n.book_id=c.book_id WHERE c.id=? AND n.ordinal>c.ordinal ORDER BY n.ordinal LIMIT 1',item.id)?.url:undefined);
    const entry = typeof id === 'object' && !id.request ? { id: 'website', definition: id } : this.one(id.id??id, true);
    return sourceChapter(entry,item.url,fetchPage,next);
  }
}

module.exports={SourceRegistry,DEFAULT_SOURCE,DEFAULT_ID,compatibility,requestSpec,searchSource,sourceCatalog,sourceChapter};

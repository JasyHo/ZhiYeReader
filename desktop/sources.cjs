const { load } = require('cheerio');
const { lookup } = require('node:dns/promises');
const { isIP } = require('node:net');
const { extractParagraphs } = require('./content.cjs');
const { coverAddress,descriptionText,suduDescriptionPlaceholder } = require('./book-metadata.cjs');
const { wordCount,updateTime,chapterMetadata } = require('./chapter-metadata.cjs');

const MAX_HTML = 5 * 1024 * 1024;

function localAddress(address) {
  if (!isIP(address)) return true;
  if (address.includes(':')) {
    const text = address.toLowerCase();
    return !/^[23][0-9a-f]{3}:/u.test(text) || text.startsWith('2001:db8:');
  }
  const [a, b] = address.split('.').map(Number);
  return a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) || (a === 192 && (b === 168 || b === 0)) ||
    (a === 198 && (b === 18 || b === 19));
}

function inputUrl(value) {
  let url;
  try { url = new URL(value.trim()); } catch { throw new Error('请输入完整的 http 或 https 网页链接。'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('请输入不含账号信息的 http 或 https 网页链接。');
  }
  url.hash = '';
  return url;
}

function createFetcher({ localOrigin, request = fetch } = {}) {
  return async function fetchHtml(value, options = {}) {
    const signal=options.signal?AbortSignal.any([options.signal,AbortSignal.timeout(options.timeout??15000)]):AbortSignal.timeout(options.timeout??15000);
    let url = inputUrl(value);
    let method=options.method??'GET';
    let data=options.body;
    for (let attempt = 0; attempt < 5; attempt++) {
      signal.throwIfAborted();
      if (url.origin !== localOrigin) {
        const host = url.hostname.replace(/^\[|\]$/g, '');
        const addresses = await lookup(host, { all: true });
        signal.throwIfAborted();
        if (!addresses.length || addresses.some(({ address }) => localAddress(address))) {
          throw new Error('书源需要使用可公开访问的地址。');
        }
      }
      const response = await request(url, {
        redirect: 'manual', signal, method, body:data, credentials:'omit',
        headers: { 'User-Agent': 'ZhiYeReader/1.3 (desktop personal reader)', Accept: 'text/html,application/xhtml+xml,application/json', ...options.headers }
      });
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        await response.body?.cancel();
        if (!location) throw new Error('书源返回了无效的跳转。');
        const redirected=inputUrl(new URL(location,url).href);
        if(response.status===303||([301,302].includes(response.status)&&method==='POST')) {method='GET';data=undefined;}
        if(data!==undefined&&redirected.origin!==url.origin)throw new Error('书源将表单重定向到了其他站点。');
        url=redirected;
        continue;
      }
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error('书源返回 HTTP ' + response.status + '。');
      }
      const mime = response.headers.get('content-type') || '';
      const isPage=/html|xml|json|text\/plain|^$/iu.test(mime)||options.sourceFile&&/application\/(?:octet-stream|x-download)/iu.test(mime);
      const isImage=/^(?:image\/(?:png|jpeg|gif|webp)|application\/octet-stream)(?:\s*;|$)/iu.test(mime)||!mime;
      if (options.image ? !isImage : !isPage) {
        await response.body?.cancel();
        throw new Error(options.image?'该地址没有返回支持的封面格式。':
          options.sourceFile?'该链接没有返回书源文件。':'该地址没有返回网页，请粘贴小说目录链接。');
      }
      const reader = response.body.getReader();
      const chunks = [];
      let size = 0;
      try {
        for (;;) {
          const { value: data, done } = await reader.read();
          if (done) break;
          size += data.byteLength;
          if (size > (options.maxBytes ?? MAX_HTML)) throw new Error(options.image?'封面文件超过 2 MB。':
            options.sourceFile?'书源 JSON 超过 32 MB。':'网页超过 5 MB，请使用章节目录页。');
          chunks.push(Buffer.from(data));
        }
      } finally {
        await reader.cancel().catch(() => {});
      }
      const body = Buffer.concat(chunks);
      if(options.image)return {bytes:body,url:url.href,mime};
      const charset = (mime.match(/charset\s*=\s*["']?([\w-]+)/i) ||
        body.subarray(0, 4096).toString('latin1').match(/charset\s*=\s*["']?([\w-]+)/i))?.[1];
      let encoding = charset || options.encoding || 'utf-8';
      if (/^gb/i.test(encoding)) encoding = 'gb18030';
      let decoder;
      try { decoder = new TextDecoder(encoding); } catch { decoder = new TextDecoder(); }
      return { html: decoder.decode(body), url: url.href, mime };
    }
    throw new Error('书源跳转次数过多。');
  };
}

function sameOrigin(value, base) {
  try {
    const url = inputUrl(new URL(value, base).href);
    return url.origin === new URL(base).origin ? url.href : null;
  } catch { return null; }
}

function chapterLinks($, selector, base, accept = () => true) {
  const seen = new Set();
  return $(selector).toArray().flatMap(node => {
    const title = $(node).text().trim();
    const raw = $(node).attr('href');
    const href = raw && sameOrigin(raw, base);
    if (!href || href === base || !title || !accept(new URL(href)) || seen.has(href)) return [];
    seen.add(href);
    return [{ key: href, title, url: href,word_count:wordCount($(node).attr('data-word-count')),updated_at:updateTime($(node).attr('data-updated-at')) }];
  });
}

function isSudu(value) {
  const url=typeof value==='string'?URL.parse(value):value;
  return Boolean(url&&/^(?:www\.)?suduguu\.com$/iu.test(url.hostname));
}

async function suduChapters(first,base,fetchHtml) {
  const volume=new URL(base).pathname.match(/^\/(\d+)\//u)?.[1];
  if(!volume)return [];
  const chapterPath=new RegExp('^/'+volume+'/\\d+\\.html$','u');
  const pagePath=new RegExp('^/'+volume+'/p-[1-9]\\d*\\.html$','u');
  const chapters=new Map(),seen=new Set();
  let $=first;
  let current=base;
  while(current&&!seen.has(current)) {
    if(seen.size>=30)throw new Error('速读谷目录分页超过 30 页。');
    seen.add(current);
    for(const chapter of chapterLinks($,'#list a[href]',current,item=>chapterPath.test(item.pathname))) {
      if(!chapters.has(chapter.key))chapters.set(chapter.key,chapter);
    }
    const next=$('#pages a[href]').toArray().find(node=>/^(下一页|下页)$/u.test($(node).text().trim()));
    current=next?sameOrigin($(next).attr('href'),current):null;
    if(!current)break;
    if(!pagePath.test(new URL(current).pathname)||seen.has(current))throw new Error('速读谷目录分页链接异常。');
    const page=await fetchHtml(current);
    if(!sameOrigin(page.url,base)||!pagePath.test(new URL(page.url).pathname))throw new Error('速读谷没有返回预期的下一页目录。');
    $=load(page.html);
    if(!$('#list a[href]').length)throw new Error('速读谷下一页没有章节。');
  }
  return [...chapters.values()];
}

async function getCatalog(value, fetchHtml, metadataOnly=false) {
  let starting = inputUrl(value);
  if (isSudu(starting)) {
    const id = starting.pathname.match(/^\/(\d+)(?:\/|$)/u)?.[1] ||
      (starting.pathname === '/txt/' && starting.searchParams.get('id'));
    if (!id || !/^\d+$/u.test(id)) throw new Error('请打开一本小说的详情、TXT 下载页或章节页。');
    starting = new URL('/' + id + '/', starting);
  }
  const { html, url } = await fetchHtml(starting.href);
  const $ = load(html);
  const sudu = isSudu(new URL(url));
  const meta = name => $('meta[property="' + name + '"]').attr('content')?.trim();
  const title = meta('og:novel:book_name') || meta('og:title') ||
    $('.itemtxt h1 a').first().text().trim() || $('h1').first().text().trim() || $('title').text().trim();
  const author = meta('og:novel:author') || $('.itemtxt a, [rel=author], .author').toArray()
    .map(node => $(node).text().trim()).find(text => /^作者[:：]/u.test(text))?.replace(/^作者[:：]\s*/u, '') || '';
  const categories = meta('og:novel:category') || $('.itemtxt p span').last().text().trim();
  const snippets=sudu?
    [extractParagraphs($,$('.des').first()).join('\n'),$('.intro, #intro, .description').first().html(),meta('og:novel:description')]:
    [meta('og:novel:description'),meta('og:description'),$('meta[name=description]').attr('content'),$('.intro, #intro, .description').first().html()];
  const description=snippets.map(descriptionText).find(value=>value&&(!sudu||!suduDescriptionPlaceholder(value)))||'';
  const cover=$('#fmimg img, img.book-cover, .book-cover img, .item .img img, .item img').first();
  const coverUrl=coverAddress(meta('og:image')||$('meta[name="twitter:image"]').attr('content')||
    cover.attr('data-src')||cover.attr('src'),url);
  const details={title,author,categories,description,coverUrl};
  if(metadataOnly)return details;
  const chapters = sudu
    ? await suduChapters($,url,fetchHtml)
    : chapterLinks($, '#list a[href], #chapters a[href], .chapter-list a[href], .catalog a[href], [data-chapters] a[href]', url);
  if (!title || !chapters.length) throw new Error('没有识别到章节目录。请尝试小说的目录页。');
  return { ...details, source: 'web',
    url, key:'web:'+url, chapters,completeSuduCatalog:sudu };
}

async function fetchChapter(value, fetchHtml) {
  const paragraphs = [];
  const seen = new Set();
  const first = inputUrl(value);
  let current = first.href;
  let title = '';
  let metadata={updated_at:''};
  while (current) {
    if (seen.size >= 20 || seen.has(current)) throw new Error('本章分页出现循环或超过 20 页。');
    seen.add(current);
    const { html, url } = await fetchHtml(current);
    const $ = load(html);
    if(seen.size===1)metadata=chapterMetadata((selector,attribute)=>attribute?$(selector).first().attr(attribute):$(selector).text());
    const heading = $('h1').first().clone();
    heading.find('a').remove();
    if (!title) title = heading.text().replace(/^\s*>\s*/u, '').trim();
    const container = $('#content, #chaptercontent, #chapter-content, .read-content, .chapter-content, .txt, .readtext, #nr1, .con, article').toArray()
      .map(node => extractParagraphs($, $(node))).find(items => items.join('').length >= 8);
    if (!container?.length) throw new Error('没有识别到正文，书源可能调整了页面。');
    for (const text of container) {
      if (paragraphs.at(-1) !== text) paragraphs.push(text);
    }
    const next = $('a[href]').toArray().find(node => /^(下一页|下页)$/u.test($(node).text().trim()));
    current = next ? sameOrigin($(next).attr('href'), url) : null;
    if (current && isSudu(first)) {
      const base = first.pathname.replace(/(?:-\d+)?\.html$/u, '');
      if (!new URL(current).pathname.startsWith(base + '-')) current = null;
    }
  }
  if (paragraphs[0] === title) paragraphs.shift();
  if (!paragraphs.length) throw new Error('本章没有可读正文。');
  return { title, paragraphs,...metadata };
}

module.exports = { createFetcher, getCatalog, fetchChapter, inputUrl, localAddress,isSudu };

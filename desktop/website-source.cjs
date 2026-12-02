const { load } = require('cheerio');
const { extractParagraphs } = require('./content.cjs');
const { inputUrl } = require('./sources.cjs');

const CHAPTER_NAME = /^(?:正文\s*)?(?:第\s*[\d零〇一二三四五六七八九十百千万两廿卅壹贰叁肆伍陆柒捌玖拾佰]{1,12}\s*[章回节話话卷集部篇]|chapter\s+[\divxlcdm]+\b|序言|楔子|番外|尾声|尾聲|终章|終章|後記|后记|附录|附錄|校注|卷[一二三四五六七八九十0-9]|引子)/iu;
const CHAPTER_CONTENT = '#content, #chaptercontent, #chapter-content, .read-content, .reading-content, .chapter-content, .txt, .readtext, #nr1, article';
const SAFE_NAME = /^-?[_a-z][\w-]{1,50}$/iu;
const BODY_MINIMUM = 100;
const BODY_NAME = /(?:content|contson|readtext|#nr1|\.txt)(?:$|[-_.])/iu;

function sameSite(value, base) {
  try {
    const url = inputUrl(new URL(value, base).href);
    return url.origin === new URL(base).origin ? url.href : null;
  } catch { return null; }
}

function stableSelectors($, node, allowId = true) {
  const id = $(node).attr('id');
  const classes = ($(node).attr('class') ?? '').split(/\s+/u);
  return [
    ...(allowId && id && SAFE_NAME.test(id) && !/\d{3,}/u.test(id) ? ['#' + id] : []),
    ...classes.filter(name => SAFE_NAME.test(name) && !/\d{3,}/u.test(name)).map(name => node.name + '.' + name)
  ];
}

function chapterAnchor($, node, base, bookTitle) {
  const title = $(node).text().replace(/\s+/gu, ' ').trim();
  const href = sameSite($(node).attr('href'), base);
  const chapter = bookTitle && title.startsWith(bookTitle) ? title.slice(bookTitle.length).trim() : title;
  if (!href || href === base || title.length > 130 || !CHAPTER_NAME.test(chapter)) return null;
  return { url: href, title };
}

function catalogRules($, url) {
  const bookTitle = $('h1').first().text().trim().replace(/\s+作者[：:].*$/u, '');
  const selectors = new Set(['#list a[href]', '#chapters a[href]', '.chapter-list a[href]', '.catalog a[href]', '[data-chapters] a[href]']);
  for (const link of $('a[href]').toArray().filter(node => chapterAnchor($, node, url, bookTitle)).slice(0, 100)) {
    for (const parent of $(link).parents().slice(0, 6).toArray()) {
      if (['body', 'html', 'main'].includes(parent.name)) continue;
      for (const scope of stableSelectors($, parent)) {
        selectors.add(scope + ' a[href]');
        selectors.add(scope + ' ' + link.parent.name + ' > a[href]');
      }
    }
  }
  const site = new URL(url);
  const localLinks = ':is([href^="' + site.origin + '/"],[href^="//' + site.host +
    '/"],[href]:not([href*=":"]):not([href^="//"]):not([href^="#"]))';
  let best;
  for (let selector of selectors) {
    let matches = $(selector).toArray();
    if (matches.length < 2 || matches.length > 15000) continue;
    if (matches.some(node => !sameSite($(node).attr('href'), url))) {
      selector += localLinks;
      matches = $(selector).toArray();
    }
    const links = matches.map(node => chapterAnchor($, node, url, bookTitle));
    const matched = links.filter(Boolean);
    if (matched.length < 2 || matched.length / matches.length < 0.9) continue;
    const included = matches.map(node => sameSite($(node).attr('href'), url));
    if (included.some(href => !href || href === url)) continue;
    const matchedCount = new Set(matched.map(link => link.url)).size;
    const extra = new Set(included).size - matchedCount;
    if (!best || matchedCount > best.matchedCount || (matchedCount === best.matchedCount && extra < best.extra)) {
      best = { selector, matchedCount, extra, links: matched };
    }
  }
  return best;
}

function metadata($) {
  const options = ['meta[property="og:novel:book_name"]@content', 'h1@text', 'meta[property="og:title"]@content', 'title@text'];
  const name = options.find(rule => {
    const [selector, attr] = rule.split('@');
    const item = $(selector).first();
    return (attr === 'content' ? item.attr(attr) : item.text())?.trim();
  });
  const author = ['meta[property="og:novel:author"]@content', '[rel="author"]@text', '.author@text']
    .find(rule => $(rule.split('@')[0]).length);
  return {
    name: name ? name + (name === 'h1@text' ? '##\\s+作者[：:].*$##' : '') : '',
    author: author ? author + '##^作者[：:]\\s*##' : '',
    intro: 'meta[property="og:description"]@content||meta[name="description"]@content'
  };
}

function bodyRules($) {
  const selectors = new Set(['article']);
  for (const node of $(CHAPTER_CONTENT).toArray()) {
    for (const selector of stableSelectors($, node)) selectors.add(selector);
  }
  $('p, br').toArray().slice(0, 100).forEach(node => {
    for (const parent of $(node).parents().slice(0, 4).toArray()) {
      if (['body', 'html', 'main', 'header', 'footer', 'nav', 'aside'].includes(parent.name)) continue;
      for (const selector of stableSelectors($, parent)) selectors.add(selector);
    }
  });
  return [...selectors];
}

function bodyRule(first, second) {
  function text($, selector) {
    const node = $(selector);
    if (node.length !== 1 || node.closest('nav,header,footer,aside,[role="navigation"]').length) return '';
    return extractParagraphs($, node).join('');
  }
  const choices = bodyRules(first).flatMap(selector => {
    if (/nav|header|footer|comment|widget|related|recommend|sidebar|login|script/iu.test(selector)) return [];
    const one = text(first, selector);
    const two = text(second, selector);
    if (Math.min(one.length, two.length) < BODY_MINIMUM || one.slice(0, 90) === two.slice(0, 90)) return [];
    return [{ selector, explicit: Number(BODY_NAME.test(selector) || selector === 'article'), size: one.length + two.length }];
  });
  if (!choices.length) throw new Error('目录已识别，但两章没有匹配到相同的正文结构。');
  return choices.sort((a, b) => b.explicit - a.explicit || b.size - a.size)[0].selector;
}

function addSearchFields($, base) {
  const forms = [];
  for (const node of $('form').toArray()) {
    const form = $(node);
    const action = sameSite(form.attr('action') || base, base);
    const method = (form.attr('method') || 'get').toLowerCase();
    if (!action || !['get', 'post'].includes(method) || !/search|sou|搜索|搜书/iu.test(action + ' ' + (form.attr('role') ?? '') + ' ' + (form.attr('class') ?? ''))) continue;
    if (form.find('input[type=password], input[type=file], select').length) continue;
    const input = form.find('input[name]:not([disabled])').toArray().find(field => {
      const type = String($(field).attr('type') ?? 'text').toLowerCase();
      return type === 'search' || (type === 'text' && /^(?:q|query|s|wd|key|word|kw|keyboard|keywords?|search(?:key|word)?|value)$/iu.test($(field).attr('name')));
    });
    if (!input) continue;
    const parameters = new URLSearchParams();
    for (const field of form.find('input[type=hidden][name]:not([disabled])').toArray()) {
      parameters.append($(field).attr('name'), $(field).attr('value') ?? '');
    }
    parameters.append($(input).attr('name'), 'ZHIYESEARCHQUERY');
    const data = parameters.toString().replace('ZHIYESEARCHQUERY', '{{key}}');
    const target = new URL(action);
    const searchUrl = method === 'get' ? target.href + (target.search ? '&' : '?') + data :
      target.href + ',' + JSON.stringify({ method: 'POST', body: data });
    const body = method === 'post' ? parameters : undefined;
    forms.push({ searchUrl, action: target, method, parameters, inputName: $(input).attr('name'), body });
    if (forms.length === 2) break;
  }
  return forms;
}

function comparableTitle(value) {
  return value.normalize('NFKC').replace(/[\p{P}\p{Z}\s]/gu, '').toLowerCase();
}

async function findSearch($, base, title, fetchPage) {
  const normalized = comparableTitle(title);
  for (const form of addSearchFields($, base)) {
    try {
      form.parameters.set(form.inputName, title);
      if (form.method === 'get') for (const [name, value] of form.parameters) form.action.searchParams.set(name, value);
      const result = await fetchPage(form.action.href, { method: form.method.toUpperCase(), body: form.body,
        headers: form.body ? { 'Content-Type': 'application/x-www-form-urlencoded' } : undefined, timeout: 7000 });
      if (!sameSite(result.url, base)) continue;
      const page = load(result.html);
      const match = page('a[href]').toArray().find(node => {
        const href = sameSite(page(node).attr('href'), result.url);
        const text = comparableTitle(page(node).text().trim());
        return href === base && text && text.includes(normalized);
      });
      if (!match) continue;
      const selectors = stableSelectors(page, match, false);
      const cell = page(match).closest('td');
      if (cell.length) selectors.push(...stableSelectors(page, cell[0], false).map(scope => scope + ' a[href]'));
      for (const parent of page(match).parents().slice(0, 4).toArray()) {
        for (const scope of stableSelectors(page, parent, false)) selectors.push(scope + ' a[href]');
      }
      const bookList = selectors.find(selector => page(selector).toArray().includes(match));
      if (bookList) return { searchUrl: form.searchUrl, ruleSearch: { bookList, name: 'text', bookUrl: '@href' } };
    } catch { /* The readable catalog is useful even when site search cannot be identified. */ }
  }
  return null;
}

async function inspectWebsite(value, fetchPage) {
  let page = await fetchPage(inputUrl(value).href);
  let $ = load(page.html);
  let catalog = catalogRules($, page.url);
  if (!catalog) {
    const link = $('a[href]').toArray().find(node => /^(?:返回|查看|全部|本书|章节)?目录$|^全部章节$/u.test($(node).text().trim()) &&
      sameSite($(node).attr('href'), page.url) !== page.url && sameSite($(node).attr('href'), page.url));
    if (link) {
      const target = sameSite($(link).attr('href'), page.url);
      const next = await fetchPage(target);
      if (sameSite(next.url, page.url)) {
        page = next;
        $ = load(next.html);
        catalog = catalogRules($, next.url);
      }
    }
  }
  if (!catalog) throw new Error('没有识别到可用目录。试试同一本书的目录页。');
  const fetched = await Promise.all(catalog.links.slice(0, 2).map(link => fetchPage(link.url)));
  if (fetched.some(item => !sameSite(item.url, page.url))) throw new Error('样章跳转到了其他网站，无法生成本站规则。');
  const [first, second] = fetched.map(item => load(item.html));
  const content = bodyRule(first, second);
  const next = first('a[href]').toArray().find(node => /^(?:下一页|下页)$/u.test(first(node).text().trim()) &&
    sameSite(first(node).attr('href'), fetched[0].url) &&
    sameSite(first(node).attr('href'), fetched[0].url) !== fetched[1].url);
  const info = metadata($);
  if (!info.name) throw new Error('没有识别到书名。');
  const nameNode = $(info.name.split('@')[0]).first();
  const title = (info.name.endsWith('@content') ? nameNode.attr('content') : nameNode.text())
    ?.trim().replace(/\s+作者[：:].*$/u, '');
  const site = new URL(page.url);
  const search = title ? await findSearch($, page.url, title, fetchPage) : null;
  return {
    bookSourceName: site.hostname,
    bookSourceUrl: site.origin + '/',
    bookSourceGroup: '网页生成',
    bookSourceType: 0,
    enabled: true,
    bookUrlPattern: '^' + site.origin.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&') + '/',
    zhiyeGenerated: { sampleUrl: page.url, mode: search ? 'search' : 'link' },
    ...search,
    ruleBookInfo: info,
    ruleToc: { chapterList: catalog.selector, chapterName: 'text', chapterUrl: '@href' },
    ruleContent: { content: content + '@html', ...(next ? { nextContentUrl: 'text.下一页@href||text.下页@href' } : {}) }
  };
}

module.exports = { inspectWebsite };

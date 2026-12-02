const { load } = require('cheerio');
const { inputUrl } = require('./sources.cjs');

const providers = ['https://cn.bing.com/search?setlang=zh-cn', 'https://cn.bing.com/search', 'https://www.bing.com/search'];

function searchAddress(provider, keyword) {
  const url = new URL(provider);
  return url.href + (url.search ? '&' : '?') + 'format=rss&q=' + encodeURIComponent(keyword + (/\p{Script=Han}/u.test(keyword) ? ' 小说 章节目录' : ' book chapters'));
}

function resultsFromFeed(html, keyword) {
  const $ = load(html, { xml: true });
  if (!$('rss > channel').length) throw new Error('搜索服务没有返回有效结果。');
  const seen = new Set();
  return $('item').toArray().flatMap(item => {
    const title = $(item).children('title').text().trim();
    const snippet = $(item).children('description').text().replace(/<[^>]*>/gu, '').trim();
    let url;
    try { url = inputUrl($(item).children('link').text()); } catch { return []; }
    const href = url.href;
    if (!title || seen.has(href) || /\.(?:zip|rar|exe|apk|msi|pdf)$/iu.test(url.pathname)) return [];
    seen.add(href);
    const relevant = [title, snippet].join(' ');
    const terms = keyword.split(/[\s·]+/u).filter(Boolean);
    if (!terms.some(term => relevant.toLowerCase().includes(term.toLowerCase()))) return [];
    const rank = (title.includes(keyword) ? 4 : 0) + (/目录|全文|原文|在线阅读|章节|chapters|full text/iu.test(title) ? 3 : 0);
    return [{ title: title.slice(0, 200), snippet: snippet.slice(0, 260), url: href, host: url.hostname, rank }];
  });
}

async function searchWeb(value, fetchPage, endpoints = providers) {
  const keyword = String(value ?? '').trim().slice(0, 120);
  if (!keyword) throw new Error('请输入书名或作者。');
  const failures = [];
  for (const provider of endpoints) {
    try {
      const { html } = await fetchPage(searchAddress(provider, keyword), { timeout: 8000 });
      const results = resultsFromFeed(html, keyword);
      if (results.length || provider === endpoints.at(-1)) {
        return results.sort((a, b) => b.rank - a.rank).slice(0, 15).map(({ rank, ...item }) => item);
      }
    } catch (error) { failures.push(error.message); }
  }
  if (failures.length < endpoints.length) return [];
  throw new Error('暂时无法获取网页搜索结果，请稍后重试。');
}

module.exports = { searchWeb };

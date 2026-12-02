const { inputUrl } = require('./sources.cjs');

const MAX_SOURCE_JSON = 32 * 1024 * 1024;
const SOURCE_BATCH_LIMIT = 50;

function sourceLink(value) {
  const input = String(value ?? '').trim();
  if (input.length > 4096) throw new Error('书源链接过长。');
  let address = input;
  if (/^legado:\/\//iu.test(input)) {
    const link = new URL(input);
    if (link.hostname !== 'import' || link.pathname.replace(/\/$/u, '') !== '/bookSource') {
      throw new Error('请输入「阅读」的书源导入链接。');
    }
    address = link.searchParams.get('src') ?? '';
  }
  const url = inputUrl(address);
  if (url.hostname === 'github.com' && /^\/[^/]+\/[^/]+\/(?:blob|raw)\/[^/]+\/.+/u.test(url.pathname)) {
    url.hostname = 'raw.githubusercontent.com';
    url.pathname = url.pathname.replace(/^((?:\/[^/]+){2})\/(?:blob|raw)\//u, '$1/');
    url.search = '';
  }
  return url.href;
}

function decodeSources(data) {
  if (typeof data !== 'string') return data;
  if (Buffer.byteLength(data) > MAX_SOURCE_JSON) throw new Error('书源 JSON 超过 32 MB。');
  try { return JSON.parse(data.replace(/^\uFEFF/u, '')); }
  catch { throw new Error('书源内容不是有效的 JSON。请使用书源文件的分享直链。'); }
}

function sourceList(input) {
  return Array.isArray(input) ? input : input?.bookSources ?? input?.sources ?? [input];
}

async function readSourceLink(value, filter, fetchPage) {
  const term = String(filter ?? '').trim().toLowerCase().slice(0, 120);
  const { html } = await fetchPage(sourceLink(value), {
    maxBytes: MAX_SOURCE_JSON, timeout: 25000, sourceFile: true, headers: { Accept: 'application/json, text/plain, */*' }
  });
  const entries = sourceList(decodeSources(html));
  if (!Array.isArray(entries) || !entries.length) throw new Error('没有书源可导入。');
  const selected = term ? entries.filter(item =>
    [item?.bookSourceName, item?.bookSourceUrl, item?.bookSourceGroup].some(part => typeof part === 'string' && part.toLowerCase().includes(term))
  ) : entries;
  if (!selected.length) throw new Error('链接中的书源没有匹配这个名称或网址。');
  return selected;
}

module.exports = { MAX_SOURCE_JSON, SOURCE_BATCH_LIMIT, decodeSources, sourceList, readSourceLink };

const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { mkdir, mkdtemp, realpath, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { setTimeout: delay } = require('node:timers/promises');
const { basename, dirname, join, resolve } = require('node:path');
const { _electron } = require('playwright');
const { version } = require('../package.json');

const root = resolve(__dirname, '..');
const executablePath = join(root, 'release', version, 'ZhiYeReader-win32-x64', 'ZhiYeReader.exe');
const keyword = '红楼梦';
const collections = [
  { url: 'https://github.com/XIU2/Yuedu/blob/master/shuyuan', filter: '起点中文', name: '起点中文' },
  { url: 'https://raw.githubusercontent.com/luanmuc/legado-book-sources/main/books.json', filter: '古诗文网', name: '古诗文网' },
  { url: 'https://raw.githubusercontent.com/liufuyou/read/main/sources/yiove-novel.json', filter: '阅友小说', name: '阅友小说' },
  { url: 'https://legado.aoaostar.com/sources/b778fe6b.json', filter: '读书网（国学r3）', name: '读书网（国学r3）' },
  { url: 'https://raw.githubusercontent.com/luanmuc/legado-book-sources/main/books.json', filter: '五二书库3', name: '五二书库3', query: '三国演义' }
];
const hosts = [
  'www.diancang.xyz',
  'hongloumeng.5000yan.com',
  'www.gushiwen.cn',
  'www.guoxuemeng.com'
];
const hash = paragraphs => createHash('sha256').update(JSON.stringify(paragraphs)).digest('hex');

async function launch(profile, offline = false) {
  const env = { ...process.env };
  if (offline) {
    const unreachableProxy = 'http://127.0.0.1:9';
    Object.assign(env, { HTTP_PROXY: unreachableProxy, HTTPS_PROXY: unreachableProxy, ALL_PROXY: unreachableProxy,
      http_proxy: unreachableProxy, https_proxy: unreachableProxy, all_proxy: unreachableProxy, NO_PROXY: '', no_proxy: '' });
  }
  const app = await _electron.launch({ executablePath, env, args: ['--user-data-dir=' + profile], timeout: 30000 });
  const page = await app.firstWindow();
  await page.setViewportSize({ width: 1320, height: 850 });
  await page.getByRole('heading', { name: '我的书架', exact: true }).waitFor();
  return { app, page };
}

async function waitCached(page, bookId) {
  const deadline = Date.now() + 45000;
  let chapter;
  do {
    chapter = await page.evaluate(async id => {
      const api = window.readerApi;
      const item = (await api.detail(id)).chapters[0];
      if (item.state === 'failed') throw new Error(item.error);
      return api.chapter(item.id, false);
    }, bookId);
    if (chapter.paragraphs) return chapter;
    await delay(250);
  } while (Date.now() < deadline);
  throw new Error('等待首项离线保存超时');
}

async function community(page) {
  const results = [];
  for (const item of collections) {
    results.push(await page.evaluate(async ({ item, keyword }) => {
      const api = window.readerApi;
      try {
        const report = await api.importSourceLink(item.url, item.filter);
        const candidates = report.items.filter(row => row.name === item.name);
        if (!candidates.length) return { name: item.name, error: report.errors[0] || '合集没有匹配条目' };
        const entry = item.name === '阅友小说' ? candidates.find(row => row.url.includes('m.yueyouxs.com')) ?? candidates[0] : candidates[0];
        const test = await api.testSource(entry.id, keyword);
        const outcome = { name: entry.name, url: entry.url, imported: report.added, stages: test.stages, ok: test.ok };
        if (test.ok) {
          if (!entry.enabled) await api.sourceEnabled(entry.id, true);
          const [results] = await api.searchOnline(keyword, 1, entry.id);
          const match = results.books.find(row => row.title === keyword) ?? results.books[0];
          const preview = await api.previewSource(match);
          const book = await api.commit(preview.token, 1, 1, preview.title, preview.author);
          outcome.download = { id: book.id, total: preview.chapters.length };
        }
        return outcome;
      } catch (error) { return { name: item.name, error: error.message }; }
    }, { item, keyword: item.query ?? keyword }));
  }
  const cached = [];
  for (const row of results) {
    console.log('COMMUNITY', JSON.stringify(row));
    if (!row.download) continue;
    const chapter = await waitCached(page, row.download.id);
    assert.ok(chapter.paragraphs?.join('').length > 150, '社区书源首项应下载成功');
    console.log('COMMUNITY_CACHED', row.name, chapter.paragraphs.length);
    cached.push({ host: row.name, chapter: chapter.id, digest: hash(chapter.paragraphs) });
  }
  assert.ok(results.filter(row => row.imported > 0).length >= 3, '至少三个不同公开合集通过了实际链接导入');
  assert.ok(cached.length >= 1, '至少一条原始社区书源通过真实搜书与下载');
  await page.evaluate(async () => {
    const api = window.readerApi;
    for (const row of await api.sources()) if (row.enabled) await api.sourceEnabled(row.id, false);
    if ((await api.sources()).some(row => row.enabled && row.searchable)) throw new Error('验证需要零个可搜索书源');
  });
  return cached;
}

async function discovery(page, output) {
  await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '在线搜书', exact: true }).click();
  await page.getByRole('searchbox', { name: '书名或作者' }).fill(keyword);
  await page.getByRole('button', { name: '搜索网页', exact: true }).click();
  await page.getByRole('heading', { name: '「红楼梦」网页结果' }).waitFor({ timeout: 45000 });
  await page.screenshot({ path: join(output, 'web-search-live.png') });
  const found = [];
  for (const host of hosts) {
    const result = page.locator('.online-search-results button').filter({ has: page.getByText(host, { exact: true }) }).first();
    if (!await result.count()) {
      console.log('WEB_MISSING', host);
      continue;
    }
    await result.click();
    const dialog = page.getByRole('dialog', { name: '导入图书' });
    const canSave = dialog.getByRole('button', { name: '保存为书源', exact: true });
    const failure = page.getByRole('alert').first();
    await canSave.or(failure).waitFor({ timeout: 45000 });
    if (await failure.isVisible()) {
      console.log('WEB_FAILED', host, await failure.innerText());
      if (await dialog.isVisible()) await dialog.getByRole('button', { name: '关闭', exact: true }).click();
      continue;
    }
    const summary = await dialog.getByRole('heading', { name: /已识别 \d+ 章/u }).innerText();
    const title = await dialog.getByRole('textbox', { name: '书名' }).inputValue();
    assert.equal(title, keyword);
    if (host === hosts[0]) await page.screenshot({ path: join(output, 'web-source-preview-live.png') });
    await dialog.getByRole('button', { name: '保存为书源', exact: true }).click();
    await dialog.getByText(/保存到书源管理/u).waitFor();
    await dialog.getByRole('button', { name: '关闭', exact: true }).click();
    const entry = await page.evaluate(async ({ host, keyword }) => {
      const api = window.readerApi;
      const source = (await api.sources()).find(item => item.name === host);
      const definition = await api.sourceDefinition(source.id);
      const test = await api.testSource(source.id, source.searchable ? keyword : '');
      if (!test.ok) return { test };
      const preview = await api.previewWeb(definition.zhiyeGenerated.sampleUrl);
      if (!preview.sample.length) throw new Error(preview.warning || '没有匹配到在线正文');
      const book = await api.commit(preview.token, 1, 1, preview.title, preview.author);
      return { bookId: book.id, searchable: source.searchable, test, definition };
    }, { host, keyword });
    if (!entry.test.ok) {
      console.log('WEB_FAILED', host, JSON.stringify(entry.test.stages));
      continue;
    }
    const chapter = await waitCached(page, entry.bookId);
    const data = { ...entry, chapter: chapter.id, title: chapter.title, paragraphs: chapter.paragraphs };
    assert.ok(data.test.ok, host);
    assert.match(data.title, /第一回/u);
    assert.ok(data.paragraphs.join('').length >= 2000, host + ' 需要真实完整正文');
    if (host === hosts[0]) assert.equal(data.searchable, true);
    found.push({ host, summary, digest: hash(data.paragraphs), ...data });
    console.log('WEB_CACHED', JSON.stringify({ host, catalog: summary, searchable: data.searchable,
      stage: data.test.stages.map(item => item.stage), paragraphs: data.paragraphs.length }));

  }
  assert.ok(found.length >= 3, '至少三个不同真实网站必须能完成目录、下载和离线验收');
  assert.ok(found.some(item => item.host === hosts[0] && item.searchable), '必须验证实际生成可搜索的书源');
  await writeFile(join(output, 'verified-website-sources.json'), JSON.stringify(found.map(item => item.definition), null, 2));
  return found;
}

(async () => {
  const parent = await realpath(tmpdir());
  const profile = await mkdtemp(join(parent, 'zhiye-live-web-'));
  const output = join(root, 'test-results');
  await mkdir(output, { recursive: true });
  let app;
  try {
    const online = await launch(profile);
    app = online.app;
    const imported = await community(online.page);
    const books = [...imported, ...await discovery(online.page, output)];
    await app.close();
    app = null;
    const offline = await launch(profile, true);
    app = offline.app;
    await assert.rejects(offline.page.evaluate(() => window.readerApi.searchWeb('红楼梦')), /网页搜索/u);
    for (const item of books) {
      const restored = await offline.page.evaluate(id => window.readerApi.chapter(id, true), item.chapter);
      assert.equal(hash(restored.paragraphs), item.digest);
      console.log('OFFLINE_REOPEN', item.host, restored.paragraphs.length);
    }
  } finally {
    if (app) await app.close().catch(() => {});
    const actual = await realpath(profile);
    if (dirname(actual) === parent && basename(actual).startsWith('zhiye-live-web-')) {
      await rm(actual, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  }
})().catch(error => { console.error(error); process.exitCode = 1; });

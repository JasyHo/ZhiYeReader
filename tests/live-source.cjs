const assert = require('node:assert/strict');
const { getCatalog, fetchChapter, createFetcher } = require('../desktop/sources.cjs');
const { discover } = require('../desktop/discover.cjs');

(async () => {
  const fetchHtml = createFetcher();
  const input = 'https://www.suduguu.com/157/txt.html#dir';
  const catalog = await getCatalog(input,fetchHtml);
  assert.match(catalog.title,/文豪1879/u);
  assert.ok(catalog.chapters.length > 100);
  const target = catalog.chapters.find(chapter=>/第979章/u.test(chapter.title)) || catalog.chapters[1];
  let requests = 0;
  const body = await fetchChapter(target.url,async url=>{requests+=1;return fetchHtml(url);});
  assert.ok(body.paragraphs.join('').length>500);
  assert.ok(requests>1,'expected a chapter split into multiple pages');
  assert.ok(!body.paragraphs.some(line=>/^上一章$|^下一页$|^下一章$/u.test(line)));
  const [latest,complete]=await Promise.all([discover('latest',fetchHtml),discover('complete',fetchHtml)]);
  console.log(JSON.stringify({ title:catalog.title, total:catalog.chapters.length, chapter:target.title, pageRequests:requests,
    paragraphs:body.paragraphs.length, characters:body.paragraphs.join('').length, latest:latest.length, complete:complete.length }));
})().catch(error=>{console.error(error);process.exitCode=1;});

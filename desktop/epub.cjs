const { zipSync, unzipSync, strToU8, strFromU8 } = require('fflate');
const { load } = require('cheerio');
const { posix } = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const { htmlParagraphs } = require('./content.cjs');
const { coverData,descriptionText,MAX_COVER_BYTES } = require('./book-metadata.cjs');

function epubPath(base, href) {
  if (!href || /^(?:[a-z]+:|\/)/i.test(href)) return '';
  return posix.normalize(posix.join(posix.dirname(base), decodeURIComponent(href.split('#')[0])));
}

function parseEpub(data, fallback) {
  let expanded = 0;
  const entries = unzipSync(data, { filter(entry) {
    expanded += entry.originalSize;
    if (expanded > 96 * 1024 * 1024) throw new Error('EPUB 解压体积超过 96 MB。');
    return /\.(?:xml|opf|x?html?|htm)$/iu.test(entry.name)||
      entry.originalSize<=MAX_COVER_BYTES&&/\.(?:jpe?g|png|gif|webp)$/iu.test(entry.name);
  } });
  const get = name => entries[name] ? strFromU8(entries[name]) : '';
  const container = load(get('META-INF/container.xml'), { xml: true });
  const opf = container('rootfile').first().attr('full-path');
  if (!opf || !get(opf)) throw new Error('EPUB 缺少图书目录。');
  const $ = load(get(opf), { xml: true });
  const metadata = name => $('metadata').children().filter((_, el) => el.name.split(':').at(-1) === name).first().text().trim();
  const manifest = new Map();
  $('manifest item').each((_, el) => { manifest.set($(el).attr('id'), $(el).attr('href')); });
  const coverId=$('metadata meta[name="cover"]').first().attr('content');
  const coverHref=$('manifest item[properties~="cover-image"]').first().attr('href')||manifest.get(coverId);
  const cover=coverData(entries[epubPath(opf,coverHref)]);
  const chapters = $('spine itemref').toArray().flatMap((node, index) => {
    const path = epubPath(opf, manifest.get($(node).attr('idref')));
    const html = get(path);
    if (!html) return [];
    const page = load(html);
    const title = page('h1,h2,h3,title').first().text().trim() || '第 ' + (index + 1) + ' 节';
    const paragraphs = htmlParagraphs(html);
    if (paragraphs[0] === title) paragraphs.shift();
    return paragraphs.length ? [{ title, paragraphs, key: String(index) }] : [];
  });
  if (!chapters.length) throw new Error('EPUB 没有可读章节。');
  return { title: metadata('title') || fallback, author: metadata('creator'), categories: metadata('subject'),
    description:descriptionText(metadata('description')),cover,source:'epub',url:'',
    key: 'epub:' + createHash('sha256').update(data).digest('hex'), chapters };
}

const esc = value => String(value ?? '').replace(/&/gu,'&amp;').replace(/</gu,'&lt;')
  .replace(/>/gu,'&gt;').replace(/"/gu,'&quot;').replace(/'/gu,'&apos;')
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/gu,'');

function makeEpub(book, chapters) {
  const id = 'urn:uuid:' + randomUUID();
  const title = esc(book.title);
  const date = new Date().toISOString().replace(/\.\d+Z$/u, 'Z');
  const xml = '<?xml version="1.0" encoding="UTF-8"?>';
  const xhtml = (label, body) => xml + '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="zh-CN"><head><title>' + label + '</title></head><body>' + body + '</body></html>';
  const files = {
    mimetype: [strToU8('application/epub+zip'), { level: 0 }],
    'META-INF/container.xml': strToU8(xml + '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="EPUB/book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>')
  };
  const manifest = [];
  const spine = [];
  const toc = [];
  chapters.forEach((chapter, index) => {
    const key = 'chapter-' + (index + 1);
    const path = key + '.xhtml';
    const label = esc(chapter.title);
    const body = '<h1>' + label + '</h1>' + chapter.paragraphs.map(line => '<p>' + esc(line) + '</p>').join('');
    files['EPUB/' + path] = strToU8(xhtml(label, body));
    manifest.push('<item id="' + key + '" href="' + path + '" media-type="application/xhtml+xml"/>');
    spine.push('<itemref idref="' + key + '"/>');
    toc.push('<li><a href="' + path + '">' + label + '</a></li>');
  });
  files['EPUB/nav.xhtml'] = strToU8(xhtml('目录', '<nav epub:type="toc"><h1>目录</h1><ol>' + toc.join('') + '</ol></nav>'));
  files['EPUB/book.opf'] = strToU8(xml + '<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="book-id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="book-id">' + id + '</dc:identifier><dc:title>' + title + '</dc:title><dc:language>zh-CN</dc:language>' +
    (book.author ? '<dc:creator>' + esc(book.author) + '</dc:creator>' : '') + '<meta property="dcterms:modified">' + date + '</meta></metadata><manifest><item id="toc" href="nav.xhtml" properties="nav" media-type="application/xhtml+xml"/>' + manifest.join('') + '</manifest><spine>' + spine.join('') + '</spine></package>');
  return zipSync(files);
}

module.exports = { parseEpub, makeEpub };

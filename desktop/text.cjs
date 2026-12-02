const { createHash } = require('node:crypto');

const heading = /^(?:第[〇零一二三四五六七八九十百千万两壹贰叁肆伍陆柒捌玖拾\d]{1,14}[章回节卷部集](?:\s*[:：、.]?\s*.*)?|[卷部][〇零一二三四五六七八九十百千万两\d]{1,10}(?:\s*[:：、.]?\s*.*)?|(?:楔子|序章|前言|后记|尾声|终章|番外)(?:$|[\s：:、].*|[〇零一二三四五六七八九十百\d].*))$/u;

function decodeText(data) {
  if (data[0] === 255 && data[1] === 254) return new TextDecoder('utf-16le').decode(data);
  if (data[0] === 254 && data[1] === 255) return new TextDecoder('utf-16be').decode(data);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(data);
  } catch {
    return new TextDecoder('gb18030').decode(data);
  }
}

function splitText(text) {
  const chapters = [];
  let current = { title: '正文', paragraphs: [] };
  for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const isHeading = line.length <= 85 && heading.test(line) && !/[。！？；]$/.test(line);
    if (isHeading) {
      if (current.paragraphs.length || current.title !== '正文') chapters.push(current);
      current = { title: line, paragraphs: [] };
    } else {
      current.paragraphs.push(line);
    }
  }
  if (current.paragraphs.length) chapters.push(current);
  return chapters.filter(chapter => chapter.paragraphs.length);
}

function parseTxt(data, title) {
  const chapters = splitText(decodeText(data));
  if (!chapters.length) throw new Error('文本里没有可读内容。');
  return { title, author: '', categories: '', description: '', source: 'txt', url: '',
    key: 'txt:' + createHash('sha256').update(data).digest('hex'),
    chapters: chapters.map((chapter, index) => ({ ...chapter, key: String(index) })) };
}

function normalize(value) {
  return value.normalize('NFKC').toLocaleLowerCase().replace(/[\p{P}\s]/gu, '');
}

module.exports = { decodeText, splitText, parseTxt, normalize };

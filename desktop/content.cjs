const { load } = require('cheerio');

const ignored = 'script, style, noscript, nav, button, iframe, form, .ads, .advert, .ad, .read-nav, .prenext, .pagination';
const stripLine = /^(?:本章未完[，,].{0,30}|请点击下一页.{0,24}|记住本站网址.{0,40}|最新网址[：:].{0,100}|手机用户请.{0,35})$/iu;

function extractParagraphs($, root) {
  const clean = root.clone();
  clean.find(ignored).remove();
  clean.find('br').replaceWith('\n');
  const blocks = 'p,div,section,article,li,blockquote,h1,h2,h3,h4,h5,h6,pre';
  clean.find(blocks).each((_, node) => {
    $(node).before('\n');
    $(node).after('\n');
  });
  return clean.text().split(/\r?\n/u).map(line => line.trim())
    .filter(line => line && !stripLine.test(line));
}

function htmlParagraphs(html, selector = 'body') {
  const $ = load(html);
  return extractParagraphs($, $(selector).first());
}

module.exports = { extractParagraphs, htmlParagraphs };

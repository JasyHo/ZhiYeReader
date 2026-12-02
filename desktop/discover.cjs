const { load } = require('cheerio');

const paths={latest:'/zuixin/',complete:'/wanjie/'};

async function discover(kind, fetchHtml, origin='https://www.suduguu.com') {
  if (!Object.hasOwn(paths,kind)) throw new Error('未知的发现栏目。');
  const { html,url }=await fetchHtml(new URL(paths[kind],origin).href);
  const $=load(html);
  const seen=new Set();
  const items=$('.itemtxt').toArray().flatMap(node=>{
    const box=$(node);
    const link=box.find('a[href]').toArray().map(el=>({title:$(el).text().trim(),href:$(el).attr('href')}))
      .find(item=>item.title&&!/^(?:作者|最新|章节)[:：]/u.test(item.title)&&/^\/\d+\/(?:#dir)?$/u.test(item.href));
    if(!link) return [];
    const target=new URL(link.href,url);
    target.hash='';
    if(seen.has(target.href)) return [];
    seen.add(target.href);
    const author=box.find('p,a,span').toArray().map(el=>$(el).text().trim())
      .find(value=>/^作者[:：]/u.test(value))?.replace(/^作者[:：]\s*/u,'') || '';
    const category=box.find('p span').last().text().trim();
    return [{title:link.title,url:target.href,author:author.slice(0,60),category:category.slice(0,30)}];
  });
  if(!items.length) throw new Error('没有取得该栏目，请尝试通过小说链接导入。');
  return items.slice(0,25);
}

module.exports={discover};

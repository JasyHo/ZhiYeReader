import {displayChinese} from './chinese.mjs';

export function searchText(value) {
  return displayChinese(String(value??'').normalize('NFKC'),'simplified').toLowerCase().replace(/[\p{P}\p{Z}\s]/gu,'');
}

function knownAuthor(value) {
  const name=searchText(value);
  return ['未知','未知作者','佚名','作者不详'].includes(name)?'':name;
}

export function sameWork(book,candidate) {
  const title=searchText(book.title);
  const author=knownAuthor(book.author),otherAuthor=knownAuthor(candidate.author);
  return Boolean(title&&title===searchText(candidate.title)&&(!author||!otherAuthor||author===otherAuthor));
}

export function relevance(book,keyword) {
  const query=searchText(keyword),title=searchText(book.title),author=searchText(book.author);
  if(!query)return 0;
  if(title===query)return 1e9+(author?1:0);
  if(author===query)return 9e8;
  if(title.startsWith(query))return 8e8+1e5/(1+title.length-query.length);
  if(title.includes(query))return 7e8+1e5/(1+title.length-query.length)-title.indexOf(query);
  if(author.includes(query))return 6e8+1e5/(1+author.length-query.length);
  const letters=Array.from(query),text=Array.from(title),available=new Map();
  for(const letter of text)available.set(letter,(available.get(letter)??0)+1);
  let overlap=0,ordered=0,run=0,bestRun=0;
  for(const letter of letters)if(available.get(letter)>0){++overlap;available.set(letter,available.get(letter)-1);}
  for(const letter of text)if(letter===letters[ordered])++ordered;
  // Longest shared contiguous fragment breaks ties between fuzzy character matches.
  let previous=new Uint16Array(letters.length+1);
  for(const letter of text) {
    const next=new Uint16Array(letters.length+1);
    for(let i=0;i<letters.length;i++)if(letter===letters[i]){run=previous[i]+1;next[i+1]=run;bestRun=Math.max(bestRun,run);}
    previous=next;
  }
  return (ordered===letters.length?5e8:overlap?1e8:0)+overlap/letters.length*1e6+bestRun/letters.length*1e5+ordered/letters.length*1e4;
}

export function rankBooks(books,keyword) {
  return books.map((book,index)=>({book,index,score:relevance(book,keyword)}))
    .sort((a,b)=>b.score-a.score||a.index-b.index).map(item=>item.book);
}

export function matchLabel(book,keyword) {
  const score=relevance(book,keyword);
  if(score>=1e9)return '书名完全匹配';
  if(score>=9e8)return '作者完全匹配';
  if(score>=8e8)return '书名开头匹配';
  if(score>=7e8)return '书名包含关键词';
  if(score>=6e8)return '作者匹配';
  if(score>0)return '模糊匹配';
  return '';
}

export function groupBooks(books,keyword) {
  const groups=new Map();
  for(const book of rankBooks(books,keyword)) {
    const author=knownAuthor(book.author),title=searchText(book.title);
    const identity=book.sourceId+'\0'+(book.request??book.url);
    const key=author?title+'\0'+author:identity;
    if(!groups.has(key))groups.set(key,{key,book,editions:[]});
    const group=groups.get(key);
    if(!group.editions.some(item=>item.sourceId+'\0'+(item.request??item.url)===identity))group.editions.push(book);
  }
  return [...groups.values()];
}

const {createServer}=require('node:http');

function sourceFixture() {
  const requests=[];
  const state={count:2};
  const server=createServer(async(request,response)=>{
    const url=new URL(request.url,'http://localhost');
    let body='';
    for await(const data of request)body+=data;
    requests.push({path:url.pathname,key:url.searchParams.get('q'),page:url.searchParams.get('p'),method:request.method,body});
    response.setHeader('Content-Type','text/html; charset=utf-8');
    const json=data=>{response.setHeader('Content-Type','application/json; charset=utf-8');response.end(JSON.stringify(data));};
    const paragraphs='<p>段落甲，支持离线阅读。</p><script>throw new Error("脚本不应运行")</script><p>段落乙，原文内容。</p>';
    if(url.pathname==='/css/search'&&url.searchParams.get('q')==='海边') {
      response.end('<ul class="matches"><li><h2>海边的纸船</h2><span>作者：验收作者</span><a href="/css/book">阅读</a></li></ul>');
    } else if(url.pathname==='/css/search') {
      response.end('<ul class="matches"></ul>');
    } else if(url.pathname==='/css/book') {
      response.end('<h1>海边的纸船</h1><a class="contents" href="/css/toc">目录</a>');
    } else if(url.pathname==='/css/toc') {
      response.end('<ol class="toc"><li><a href="/css/1">第一章 海边</a></li></ol><a class="next-toc" href="/css/toc2">更多</a>');
    } else if(url.pathname==='/css/toc2') {
      const items=Array.from({length:state.count-1},(_,index)=>'<li><a href="/css/'+(index+2)+'">第'+(index+2)+'章 纸船</a></li>');
      response.end('<ol class="toc">'+items.join('')+'</ol>');
    } else if(url.pathname==='/css/1') {
      response.end('<article>'+paragraphs+'</article><a class="page" href="/css/1-extra">下一页</a>');
    } else if(url.pathname==='/css/1-extra') {
      response.end('<article><p>第二页的完整内容。</p></article><a class="page" href="/css/2">下一章</a>');
    } else if(/^\/css\/\d+$/u.test(url.pathname)) {
      response.end('<article><p>其他章节。</p></article>');
    } else if(url.pathname==='/json/search'&&request.method==='POST') {
      const parameters=JSON.parse(body);
      json({data:{books:parameters.query==='海边'?[{title:'海边的索引',writer:'JSON 作者',target:'/json/book/'+parameters.page}]:[]}});
    } else if(/^\/json\/book\//u.test(url.pathname)) {
      json({book:{title:'海边的索引',writer:'JSON 作者',toc:'/json/toc'}});
    } else if(url.pathname==='/json/toc') {
      json({items:[{title:'第一章 索引',link:'/json/body'}]});
    } else if(url.pathname==='/json/body') {
      json({chapter:{content:'<p>使用 JSON 取得的正文。</p><p>第二段文本。</p>'}});
    } else {
      response.statusCode=503;
      response.end('sample unavailable');
    }
  });
  return {state,requests,start:()=>new Promise(resolve=>server.listen(0,'127.0.0.1',()=>resolve('http://127.0.0.1:'+server.address().port))),
    close:()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();})};
}

function sourceDefinitions(origin) {
  const css={
    bookSourceUrl:origin+'/css/',bookSourceName:'海湾 CSS',bookSourceGroup:'本地验收',bookSourceType:0,enabled:true,
    searchUrl:'search?q={{key}}&p={{page}}',
    ruleSearch:{bookList:'class.matches@tag.li.0',name:'@css:h2 @text',author:'tag.span@text##^作者：##',bookUrl:'a@href'},
    ruleBookInfo:{name:'//h1/text()',tocUrl:'//a[@class="contents"]/@href'},
    ruleToc:{chapterList:'//ol[@class="toc"]/li/a',chapterName:'./text()',chapterUrl:'./@href',nextTocUrl:'a.next-toc@href'},
    ruleContent:{content:'article@html',nextContentUrl:'a.page@href'}
  };
  const json={
    bookSourceUrl:origin+'/json/',bookSourceName:'海湾 JSON',bookSourceType:0,enabled:true,otherLegacyField:{keep:'原样往返'},
    searchUrl:'search,{"method":"POST","body":{"query":"{{key}}","page":"{{page}}"}}',
    ruleSearch:{bookList:'@json:$.data.books[*]',name:'@json:$.title',author:'writer',bookUrl:'target'},
    ruleBookInfo:{name:'$.book.title',author:'$.book.writer',tocUrl:'$.book.toc'},
    ruleToc:{chapterList:'$.items[*]',chapterName:'title',chapterUrl:'link'},ruleContent:{content:'$.chapter.content'}
  };
  return {css,json};
}

module.exports={sourceFixture,sourceDefinitions};

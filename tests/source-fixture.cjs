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
    if (url.pathname === '/share-js') {
      json([scriptDefinition('http://'+request.headers.host)]);
    } else if (url.pathname === '/js/search') {
      json({data:{books:url.searchParams.get('q')==='雾港'?[{id:42,title:'  雾港的回信  '}]:[]}});
    } else if (url.pathname === '/js/book/42') {
      json({title:'雾港的回信'});
    } else if (url.pathname === '/js/toc'&&url.searchParams.get('id')==='42') {
      json({items:[{id:1,title:'第一章 码头••'},{id:2,title:'第二章 来信••'}]});
    } else if (/^\/js\/read\/42_[12]$/u.test(url.pathname)) {
      json({content:['这段正文经 Legado 脚本读取。','下一段也保存在离线缓存。']});
    } else if (url.pathname === '/share') {
      const {css,json: api}=sourceDefinitions('http://' + request.headers.host);
      response.setHeader('Content-Type','application/octet-stream');
      response.end('\ufeff' + JSON.stringify({bookSources:[css,api,css]}));
    } else if (url.pathname === '/share-many') {
      const {css}=sourceDefinitions('http://' + request.headers.host);
      json(Array.from({length:51},(_,index)=>({...css,bookSourceName:'套装 '+index,bookSourceUrl:css.bookSourceUrl+index+'/'})));
    } else if (url.pathname === '/web-results') {
      const origin='http://' + request.headers.host;
      response.setHeader('Content-Type','application/rss+xml');
      response.end('<rss><channel><item><title>纸上航线 · 小说目录</title><link>'+origin+'/fresh/book</link></item>'+
        '<item><title>纸上航线 · 分站目录</title><link>'+origin+'/fresh/direct</link></item>'+
        '<item><title>纸上航线 · 样例坏结果</title><link>'+origin+'/unavailable</link></item>'+
        '<item><title>无关广告</title><link>'+origin+'/fresh/chapter-2</link></item></channel></rss>');
    } else if (url.pathname === '/fresh/book' || url.pathname === '/fresh/direct') {
      const form=url.pathname.endsWith('/book')?'<form action="/fresh/search" method="get"><input name="q" type="search"></form>':'';
      response.end(form+'<h1>纸上航线</h1><ul class="numbered-catalog"><li><a href="/fresh/chapter-1">第一章 海图</a></li>'+
        '<li><a href="/fresh/chapter-2">第二章 航灯</a></li></ul>');
    } else if (url.pathname === '/fresh/search') {
      response.end(url.searchParams.get('q') === '纸上航线'?'<ol class="result-books"><li><a class="result-link" href="/fresh/book">纸上航线</a></li></ol>':'');
    } else if (/^\/fresh\/chapter-[12]$/u.test(url.pathname)) {
      response.end('<article class="reading-content"><p>'+(url.pathname.endsWith('1')?'船长核对航线并记录当天风向，舷窗照进清晨的太阳。':'值班的水手登上甲板，收起风雨过后泛潮的帆布。').repeat(8)+
        '</p><p>'+url.pathname+' 的离线验收正文。</p></article>');
    } else if(url.pathname==='/css/search'&&url.searchParams.get('q')==='海边') {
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
      response.end('<meta property="article:modified_time" content="2026-10-10T09:00:00+08:00"><article>'+paragraphs+'</article><a class="page" href="/css/1-extra">下一页</a>');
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
      json({items:[{title:'第一章 索引',link:'/json/body',words:'2,133字',updated:'2026-10-10 09:00'}]});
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
    ruleToc:{chapterList:'$.items[*]',chapterName:'title',chapterUrl:'link',wordCount:'words',updateTime:'updated'},ruleContent:{content:'$.chapter.content'}
  };
  return {css,json};
}

function scriptDefinition(origin) {
  return {bookSourceName:'雾港脚本书源',bookSourceUrl:origin+'/js/',enabled:true,bookSourceType:0,
    jsLib:'function clean(value){return String(value).trim().replace("••","")}',
    searchUrl:'@js: "/js/search?q="+java.encodeURI(key)+"&p="+(page-1)',
    ruleSearch:{bookList:'<js>JSON.parse(result).data.books</js>',name:'title@js:clean(result)',
      bookUrl:'@js:"/js/book/"+java.getString("id",result)'},
    ruleBookInfo:{name:'title',tocUrl:'/js/toc?id={{java.put("bid", baseUrl.split("/").pop())}}'},
    ruleToc:{chapterList:'$.items[*]',chapterName:'$.title@js:java.toNumChapter(clean(result))',
      chapterUrl:'@js:"/js/read/{{java.get(\'bid\')}}_{{$.id}}"'},
    ruleContent:{content:'<js>return JSON.parse(result).content.map(line=>"<p>"+line+"</p>").join("")</js>'}};
}

module.exports={sourceFixture,sourceDefinitions,scriptDefinition};

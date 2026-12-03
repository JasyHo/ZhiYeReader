const {createServer}=require('node:http');

function searchStreamFixture() {
  const state={hold:new Set(),fail:new Set(),requests:[],aborted:[],books:new Map(),catalogs:new Map(),chapters:new Map()};
  const pending=[];
  const server=createServer((request,response)=>{
    const url=new URL(request.url,'http://localhost');
    const name=url.pathname.split('/')[2];
    const keyword=url.searchParams.get('q')||'';
    if(url.pathname.startsWith('/book/')) {
      const catalog='catalog-'+name;
      state.requests.push({name:catalog});
      response.once('close',()=>{if(!response.writableEnded)state.aborted.push({name:catalog});});
      const send=()=>{
        if(response.destroyed)return;
        response.setHeader('Content-Type','application/json');
        response.end(JSON.stringify(state.catalogs.get(name)??{title:'可打开的 '+name,chapters:[{title:'第一章 渐进验收',url:'/read/'+name}]}));
      };
      if(state.hold.has(catalog))pending.push({name:catalog,send});else send();
      return;
    }
    if(url.pathname.startsWith('/read/')) {
      response.setHeader('Content-Type','application/json');
      response.end(JSON.stringify({content:state.chapters.get(name)??'提前出现的结果可以直接预览，不必等待其他书源。'}));return;
    }
    state.requests.push({name,keyword,page:url.searchParams.get('page')});
    response.once('close',()=>{if(!response.writableEnded)state.aborted.push({name,keyword});});
    const send=()=>{
      if(response.destroyed)return;
      response.setHeader('Content-Type','application/json');
      if(state.fail.has(name)) {response.statusCode=503;response.end('{}');return;}
      response.end(JSON.stringify({books:state.books.get(name+':'+keyword)??[{title:keyword+' · '+name,url:'/book/'+name}]}));
    };
    if(state.hold.has(name))pending.push({name,keyword,send});else send();
  });
  return {state,
    start:()=>new Promise(resolve=>server.listen(0,'127.0.0.1',()=>resolve('http://127.0.0.1:'+server.address().port))),
    release:(name,keyword)=>{
      if(keyword===undefined)state.hold.delete(name);
      for(let i=pending.length-1;i>=0;i--)if(pending[i].name===name&&(keyword===undefined||pending[i].keyword===keyword))pending.splice(i,1)[0].send();
    },
    close:()=>new Promise(resolve=>{pending.length=0;server.close(resolve);server.closeAllConnections();})
  };
}

function streamSource(origin,name) {
  return {bookSourceName:name,bookSourceUrl:origin+'/'+name+'/',bookSourceType:0,enabled:true,
    searchUrl:'/search/'+name+'?q={{key}}&page={{page}}',
    ruleSearch:{bookList:'$.books[*]',name:'title',author:'author',lastChapter:'lastChapter',bookUrl:'url'},
    ruleBookInfo:{name:'title'},ruleToc:{chapterList:'$.chapters[*]',chapterName:'title',chapterUrl:'url'},ruleContent:{content:'content'}};
}

module.exports={searchStreamFixture,streamSource};

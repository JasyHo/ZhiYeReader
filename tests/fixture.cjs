const { createServer } = require('node:http');
const coverPng=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lWQAAAAASUVORK5CYII=','base64');

function novelFixture() {
  const state = { count: 3, metadata:false, fail: new Set(), requests: new Map(), stopped: false };
  state.notices = new Map();
  state.repeats = new Map();
  state.alternateTitles = new Map();
  const server = createServer((request,response)=>{
    const path = new URL(request.url,'http://localhost').pathname;
    state.requests.set(path,(state.requests.get(path)||0)+1);
    response.setHeader('Content-Type','text/html; charset=utf-8');
    const match=path.match(/^\/(novel|other)\/(\d+)(-2)?$/u);
    if (path==='/cover.png') {
      response.setHeader('Content-Type','image/png');
      response.end(coverPng);
    } else if (path==='/zuixin/' || path==='/wanjie/') {
      response.end('<div class="itemtxt"><h1><a href="/157/">线上发现示例</a></h1><p><a href="/157/">作者：测试作者</a></p></div>');
    } else if (/^\/(novel|other)\/?$/u.test(path)) {
      const prefix=path.replace(/\/$/u,'');
      const links=Array.from({length:state.count},(_,i)=>{
        const number=i+1,title=(prefix==='/other'&&state.alternateTitles.get(number))||'第'+number+'章 雾中的来信';
        return '<a href="'+prefix+'/'+number+'">'+title+'</a>';
      }).join('');
      const info=state.metadata?'<meta property="og:image" content="/cover.png"><div class="intro"><p>这是原站简介。</p><p>第二段简介。</p></div>':'';
      response.end('<meta property="og:title" content="离线演示小说"><meta property="og:novel:author" content="测试作者">'+info+'<h1>离线演示小说</h1><div id="chapters">'+links+'</div>');
    } else if (match && !state.fail.has(Number(match[2]))) {
      const n=match[2];
      const part=match[3]?2:1;
      const notice=state.notices.get(Number(n));
      const body=notice?'<p>'+notice+'</p>':Array.from({length:25},(_,i)=>'<p>线索'+(state.repeats.get(Number(n))??n)+'：第'+part+'页，第'+(i+1)+'段的内容已经整理。这是验收时使用的原创正文。</p>').join('');
      response.end('<h1>第'+n+'章 雾中的来信</h1><div class="chapter-info">更新时间：2026-10-10 09:00</div><div id="content">'+body+'<script>alert(1)</script><div class="ads">悬浮广告</div></div>' +
        (part===1?'<a href="/'+match[1]+'/'+n+'-2">下一页</a>':'<a href="/'+match[1]+'/'+(Number(n)+1)+'">下一章</a>'));
    } else {
      response.statusCode=match?503:404;
      response.end('unavailable');
    }
  });
  return {
    state,
    start:()=>new Promise(resolve=>server.listen(0,'127.0.0.1',()=>resolve('http://127.0.0.1:'+server.address().port))),
    stop:()=>new Promise(resolve=>{if(state.stopped){resolve();return;}state.stopped=true;server.close(resolve);server.closeAllConnections();})
  };
}
module.exports={novelFixture,coverPng};

const {getQuickJS}=require('quickjs-emscripten');

const javascript=/<\/?js>|@js\s*:|(?:^|@)javascript:/iu;
const bindingExpression=/\b(?:java|source|book|chapter|result|baseUrl|key|searchKey|page)\s*(?:[.(\[]|[+*/%-])/u;

function templateUsesScript(rule) {
  return Array.from(String(rule??'').matchAll(/\{\{([\s\S]*?)\}\}/gu),item=>item[1])
    .some(expression=>bindingExpression.test(expression));
}

function scriptRules(source) {
  return [source.searchUrl,...['ruleSearch','ruleBookInfo','ruleToc','ruleContent'].flatMap(name=>Object.values(source[name]??{}))]
    .filter(rule=>typeof rule==='string');
}

function scriptNeeded(source) {
  return scriptRules(source).some(rule=>javascript.test(rule)||templateUsesScript(rule)||/@(?:put|get):\{/u.test(rule));
}

function scriptRestriction(source) {
  if(source.ruleContent?.webJs)return '正文规则需要 Android WebView。';
  if(!scriptNeeded(source))return '';
  if(typeof source.jsLib==='string'&&/^https?:\/\//iu.test(source.jsLib.trim()))return '脚本依赖在线 JavaScript 库。';
  for(const rule of [...scriptRules(source),source.jsLib]) {
    if(typeof rule!=='string')continue;
    const method=rule.match(/\bjava\s*\.\s*(?:ajax(?:All)?|connect|webView(?:GetSource)?|getCookie|putCookie|readFile|writeFile|startBrowser(?:Await)?|importScript)\s*\(/u);
    if(method)return 'JavaScript 需要「阅读」专用功能 '+method[0].replace(/\s|\(/gu,'')+'。';
  }
  return '';
}

// Each search, catalog, and chapter request gets separate guest state.
const guest=String.raw`
  const variables = new Map();
  const digits = '零一二三四五六七八九';
  function chapterNumber(value) {
    return String(value ?? '').replace(/第([零〇一二两三四五六七八九十百千]+)章/g, (original, text) => {
      const units = {十:10,百:100,千:1000};
      if (![...text].some(char=>units[char])) return '第'+[...text].map(char=>digits.indexOf(char==='两'?'二':char==='〇'?'零':char)).join('')+'章';
      let total=0,current=0;
      for (const char of text) {
        if (units[char]) { total+=(current||1)*units[char]; current=0; }
        else current=char==='两'?2:Math.max(0,digits.indexOf(char));
      }
      return '第'+(total+current)+'章';
    });
  }
  function jsonField(rule,value) {
    if (typeof value==='string') {
      try { value=JSON.parse(value); } catch { return ''; }
    }
    if (!/^(?:\$\.?)?[\w.-]+(?:\[\d+\][\w.-]*)*$/.test(String(rule))) return '';
    return String(rule).replace(/^\$\.?/,'').replace(/\[(\d+)\]/g,'.$1').split('.').filter(Boolean)
      .reduce((node,key)=>node!=null&&Object.prototype.hasOwnProperty.call(node,key)?node[key]:undefined,value) ?? '';
  }
  globalThis.java = Object.freeze({
    get: key=>variables.get(String(key)) ?? '',
    put: (key,value)=>{
      key=String(key);
      value=String(value??'');
      if (key.length>128||value.length>16384||!variables.has(key)&&variables.size>=256) throw new Error('书源变量超过限制');
      variables.set(key,value);
      return value;
    },
    encodeURI: value=>encodeURIComponent(String(value)),
    decodeURI: value=>decodeURIComponent(String(value)),
    encodeURIComponent, decodeURIComponent, toNumChapter:chapterNumber,
    getString: (rule,input=globalThis.result)=>String(jsonField(rule,input)),
    getStringList: (rule,input=globalThis.result)=>[].concat(jsonField(rule,input)).map(String)
  });
  globalThis.__zhiyeRun = function(input, code) {
    try {
      const snapshot=JSON.parse(input);
      Object.assign(globalThis,snapshot);
      let {result,source,book,chapter,baseUrl,key,searchKey,page}=snapshot;
      let output;
      try { output=eval(code); }
      catch (error) {
        if (!(error instanceof SyntaxError)||!/return/.test(error.message)) throw error;
        output=Function('result','source','book','chapter','baseUrl','key','searchKey','page',code)
          (result,source,book,chapter,baseUrl,key,searchKey,page);
      }
      if (output && typeof output.then==='function') throw new Error('书源脚本需同步返回数据');
      return JSON.stringify({value:output});
    } catch(error) {
      return JSON.stringify({error:String(error?.message??error).slice(0,250)});
    }
  };
`;

async function withScript(source,action) {
  if(!scriptNeeded(source))return action(null);
  const restriction=scriptRestriction(source);
  if(restriction)throw new Error(restriction);
  const engine=await getQuickJS();
  const runtime=engine.newRuntime();
  runtime.setMemoryLimit(48*1024*1024);
  runtime.setMaxStackSize(512*1024);
  let deadline=0,budget=3500;
  runtime.setInterruptHandler(()=>performance.now()>deadline);
  const vm=runtime.newContext();
  const publicSource={bookSourceUrl:source.bookSourceUrl,bookSourceName:source.bookSourceName};
  const bindings={source:publicSource,book:{},chapter:{},baseUrl:source.bookSourceUrl,key:'',searchKey:'',page:1};
  function evaluate(code,text=false,allowance=120) {
    if(budget<=0)throw new Error('本次书源 JavaScript 执行超时。');
    const started=performance.now();
    deadline=started+Math.min(budget,allowance);
    const result=vm.evalCode(code,'book-source.js',{type:'global'});
    budget-=performance.now()-started;
    if(result.error) {
      result.error.dispose();
      throw new Error('书源 JavaScript 无法执行或超过运行限制。');
    }
    try {
      if(!text)return;
      if(vm.typeof(result.value)!=='string')throw new Error('书源 JavaScript 返回格式无效。');
      const output=vm.getString(result.value);
      if(output.length>5*1024*1024)throw new Error('书源 JavaScript 返回内容过大。');
      return JSON.parse(output);
    } finally {result.value.dispose();}
  }
  try {
    evaluate(guest+'globalThis.source='+JSON.stringify(publicSource)+';');
    if(typeof source.jsLib==='string'&&source.jsLib.trim()) {
      if(source.jsLib.length>131072)throw new Error('书源 JavaScript 库过长。');
      evaluate(source.jsLib,false,250);
    }
    return await action({
      bindings,
      run(code,result) {
        if(code.length>16384)throw new Error('书源 JavaScript 规则过长。');
        const input=JSON.stringify({...bindings,result});
        const outcome=evaluate('__zhiyeRun('+JSON.stringify(input)+','+JSON.stringify(code)+')',true);
        if(outcome.error)throw new Error('书源 JavaScript：'+outcome.error);
        return outcome.value;
      }
    });
  } finally {vm.dispose();runtime.dispose();}
}

module.exports={javascript,bindingExpression,templateUsesScript,scriptNeeded,scriptRestriction,withScript};

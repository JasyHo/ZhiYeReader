const { JSDOM }=require('jsdom');
const { JSONPath }=require('jsonpath-plus');
const { RE2 }=require('re2-wasm');
const { htmlParagraphs }=require('./content.cjs');
const { javascript,bindingExpression }=require('./legado-script.cjs');

const isNode=value=>typeof value?.nodeType==='number';
const rawPage=new WeakMap();
const simple=/^(?:class|id|tag|text)\.|^children(?:[.!]|$)/u;
const attr=/^(?:text|textNodes|ownText|html|all|[a-zA-Z][a-zA-Z0-9_:-]*)$/u;

function replacementRegex(pattern) {
  return new RE2(pattern.replace(/\\([!<>=:"'\/！？，。；：、“”‘’（）《》【】])/gu,'$1'),'gu');
}

function replaceRuleText(text,regex,replacement) {
  // RE2 reports code-point offsets. Native replacement uses UTF-16 offsets and
  // advances past empty matches, which RE2's global replacement does not do.
  let offsets;
  if(/[\u{10000}-\u{10FFFF}]/u.test(text)) {
    offsets=[0];
    for(const character of text)offsets.push(offsets.at(-1)+character.length);
  }
  let point=0;
  return RegExp.prototype[Symbol.replace].call({
    flags:'gu',global:true,unicode:true,lastIndex:0,
    exec(input) {
      if(this.lastIndex>input.length)return null;
      if(offsets)while(offsets[point]<this.lastIndex)point++;
      regex.lastIndex=offsets?point:this.lastIndex;
      const match=regex.exec(input);
      if(!match)return null;
      point=match.index;
      if(offsets)match.index=offsets[point];
      this.lastIndex=match.index+match[0].length;
      return match;
    }
  },text,replacement);
}

function asText(value) {
  if (isNode(value)) return value.textContent ?? '';
  if (['string','number','boolean'].includes(typeof value)) return String(value);
  return '';
}

function pageContext(body,mime='') {
  if (/json/i.test(mime)||/^\s*[\[{]/u.test(body)) {
    try {
      const root=JSON.parse(body);
      if(root&&typeof root==='object')rawPage.set(root,body);
      return {root,close(){}};
    }
    catch {if(/json/i.test(mime)) throw new Error('书源返回了无效的 JSON。');}
  }
  const {window}=new JSDOM(body);
  rawPage.set(window.document,body);
  return {root:window.document,close:()=>window.close()};
}

function xpath(root,rule) {
  const doc=root.nodeType===9?root:root.ownerDocument;
  const result=doc.evaluate(rule,root,null,0,null);
  if (result.resultType===1) return [result.numberValue];
  if (result.resultType===2) return [result.stringValue];
  if (result.resultType===3) return [result.booleanValue];
  const rows=[];
  for(let item=result.iterateNext();item;item=result.iterateNext())rows.push(item);
  return rows;
}

function legacySelect(root,rule) {
  const [, name, operation, dotIndex, bracketIndex] = rule.match(/^(.*?)(?:([.!])(-?\d+(?::-?\d+)?)|\[(-?\d+(?::-?\d+)?|!\d+)\])?$/u);
  const position = dotIndex ?? bracketIndex;
  let items=[];
  if(name==='children') items=Array.from(root.children??[]);
  else {
    const [kind,...rest]=name.split('.');
    const value=rest.join('.');
    if(kind==='text') items=Array.from(root.querySelectorAll('*')).filter(item=>item.textContent?.trim()===value);
    else if(['class','id','tag'].includes(kind)) {
      const escapeName=name=>name.replace(/[^\p{L}\p{N}_-]/gu,letter=>'\\'+letter.codePointAt(0).toString(16)+' ');
      const selector=kind==='class'?value.trim().split(/\s+/u).filter(Boolean).map(name=>'.'+escapeName(name)).join(''):
        (kind==='id'?'#':'')+escapeName(value.trim());
      if (selector && selector!=='#') {
        items=Array.from(root.querySelectorAll(selector));
        if (root.matches?.(selector)) items.unshift(root);
      }
    } else items=Array.from(root.querySelectorAll(name));
  }
  if(position===undefined)return items;
  const [from,to]=position.split(':').map(Number);
  const index=n=>n<0?items.length+n:n;
  if (operation === '!' || position.startsWith('!')) return items.filter((_, i) => i !== index(Number(position.replace(/^!/u, ''))));
  if(to===undefined) return items.at(from)?[items.at(from)]:[];
  return items.slice(Math.max(0,index(from)),Math.max(0,index(to)+1));
}

function ownText(node) {
  return Array.from(node.childNodes??[]).filter(item=>item.nodeType===3).map(asText).join('\n');
}

function property(node,name,preserve) {
  if(name==='outerHtml'||name==='all')return node.outerHTML??asText(node);
  if(name==='html')return node.innerHTML??asText(node);
  if(name==='ownText'||name==='textNodes') return ownText(node);
  if(name==='text') return preserve&&node.innerHTML?node.innerHTML:asText(node);
  return node.getAttribute?.(name)??'';
}

function css(root,rule,mode) {
  let selector=rule.replace(/^(?:@css:\s*|@@\s*)/iu,'');
  let field='';
  const terminal=selector.match(/^(.*?)\s*@([a-zA-Z][\w:-]*)$/u);
  if(terminal&&attr.test(terminal[2])&&(mode!=='rows'||/^(?:text|textNodes|ownText|html|all|href|src|content|value|data-[\w-]+)$/u.test(terminal[2]))) [,selector,field]=terminal;
  if(mode!=='rows'&&!field&&/^(?:text|textNodes|ownText|html|outerHtml|all|href|src|content|value|data-[\w-]+)$/u.test(selector)) {
    field=selector;selector='';
  }
  let nodes=[root];
  if(selector) {
    const steps=selector.split(/@(?![^\[]*\])/u).map(item=>item.trim()).filter(Boolean);
    for(const step of steps) nodes=nodes.flatMap(node => {
      if (simple.test(step) || /(?:[.!]-?\d+|\[-?\d+(?::-?\d+)?\])$/u.test(step)) return legacySelect(node, step);
      const indexed = step.match(/^(.*):(eq|lt|gt)\((-?\d+)\)$/u);
      if (!indexed) return Array.from(node.querySelectorAll(step));
      const options = Array.from(node.querySelectorAll(indexed[1]));
      const index = Number(indexed[3]);
      const at = index < 0 ? options.length + index : index;
      if (indexed[2] === 'eq') return options.at(index) ? [options.at(index)] : [];
      return indexed[2] === 'lt' ? options.slice(0, Math.max(0, at)) : options.slice(Math.max(0, at + 1));
    });
  }
  return field?nodes.map(node=>property(node,field,mode==='content')):nodes;
}

function select(root,rule,mode) {
  if(!rule||root===null||root===undefined)return [];
  if(javascript.test(rule))throw new Error('规则包含 JavaScript，当前只执行声明式规则。');
  if(!isNode(root)) {
    const field=rule.replace(/^@json:\s*/iu,'');
    const path=field.startsWith('$')?field:'$.'+field.replace(/^\./u,'');
    const filter=path.match(/^(.+)\[\?\(@\.([a-z_][\w-]*)\s*={2,3}\s*(?:"([^"\\]*)"|'([^'\\]*)'|(-?\d+(?:\.\d+)?|true|false|null))\)\]$/iu);
    if (filter) {
      const [,list,property,double,single,literal]=filter;
      const expected=literal===undefined?double??single:JSON.parse(literal);
      return JSONPath({path:list,json:root,eval:false,wrap:true}).flatMap(value=>Array.isArray(value)?
        value.filter(item=>item&&Object.hasOwn(item,property)&&item[property]===expected):[]);
    }
    return JSONPath({path,json:root,eval:false,wrap:true});
  }
  if(/^@xpath:|^(?:\.?\/|\.\/)/iu.test(rule))return xpath(root,rule.replace(/^@xpath:\s*/iu,''));
  return css(root,rule,mode);
}

function outputText(value,mode) {
  if(mode==='content'&&isNode(value)&&value.innerHTML!==undefined)return value.innerHTML;
  return asText(value);
}

function scriptInput(value,raw=false) {
  if(raw&&rawPage.has(value))return rawPage.get(value);
  if(!isNode(value))return value;
  return value.outerHTML??value.documentElement?.outerHTML??asText(value);
}

function templateValues(value,root,script,mode='text',escape) {
  return value.replace(/\{\{([\s\S]*?)\}\}/gu,(_,expression)=>{
    const code=expression.trim();
    const result=bindingExpression.test(code)&&script?
      script.run(code,scriptInput(root,true)):field(root,code,mode,script);
    const text=typeof result==='object'&&result!==null?JSON.stringify(result):String(result??'');
    return escape?escape(text):text;
  });
}

function scriptValues(root,rule,mode,script) {
  if(!script)throw new Error('这条规则需要 JavaScript 解析上下文。');
  const match=/<js>([\s\S]*?)<\/js>|(?:@js\s*:|^javascript:)([\s\S]*)/iu.exec(rule);
  if(!match)throw new Error('无法识别书源 JavaScript 规则。');
  const prefix=rule.slice(0,match.index).trim();
  let code=match[1]??match[2];
  let suffix=rule.slice(match.index+match[0].length).trim();
  if(match[2]&&!suffix) {
    const replacement=code.match(/\r?\n\s*(##[^\r\n]*)$/u);
    if(replacement) {suffix=replacement[1];code=code.slice(0,replacement.index);}
  }
  const input=prefix?(mode==='rows'?rows(root,prefix,script).map(scriptInput):field(root,prefix,mode,script)):scriptInput(root,true);
  const escaped=value=>JSON.stringify(value).slice(1,-1).replace(/['$\x60]/gu,character=>'\\x'+character.charCodeAt(0).toString(16));
  if(code.includes('{{'))code=templateValues(code,root,script,mode,escaped);
  const result=script.run(code,input);
  if(suffix&&!suffix.startsWith('##')) {
    if(typeof result==='string'&&/^\s*[<{\[]/u.test(result)) {
      const page=pageContext(result);
      try {return ruleValues(page.root,suffix,mode,script);}
      finally {page.close();}
    }
    return ruleValues(result,suffix,mode,script);
  }
  const values=result===null||result===undefined?[]:Array.isArray(result)?result:[result];
  if(mode==='rows')return values;
  const [,pattern,replacement='']=suffix.split('##');
  const regex=pattern?replacementRegex(pattern):null;
  return values.map(value=>{
    const text=outputText(value,mode);
    return regex?replaceRuleText(text,regex,replacement):text;
  }).filter(text=>text.trim());
}

function ruleValues(root,value,mode,script) {
  const rule=String(value??'').trim();
  if(!rule)return [];
  if(rule.length>16384)throw new Error('单条解析规则过长。');
  if(javascript.test(rule))return scriptValues(root,rule,mode,script);
  if(/\{\{[\s\S]*?\}\}/u.test(rule)) {
    if(rule.includes('##')&&!rule.slice(0,rule.indexOf('##')).includes('{{')) {
      const [selection,...replacement]=rule.split('##');
      const expanded=templateValues(replacement.join('##'),root,script,mode);
      return ruleValues(root,selection+'##'+expanded,mode,script);
    }
    const expanded=templateValues(rule,root,script,mode);
    if(mode!=='rows')return [expanded];
    if(expanded.includes('{{'))throw new Error('解析规则中仍有未计算的变量。');
    return ruleValues(root,expanded,mode,script);
  }
  const [selection,pattern,replacement='']=rule.split('##');
  const fallback=selection.split(/\s*\|\|\s*/u);
  for(const part of fallback) {
    const values=part.split(/\s*&&\s*/u).flatMap(expression=>select(root,expression.trim(),mode));
    const usable=mode==='rows'?values.filter(item=>item!==null&&item!==undefined):
      values.map(value=>outputText(value,mode)).filter(text=>text.trim());
    if(!usable.length)continue;
    if(!pattern||mode==='rows')return usable;
    const regex=replacementRegex(pattern);
    return usable.map(text=>replaceRuleText(text,regex,replacement));
  }
  return [];
}

function rows(root,rule,script) {
  const list=ruleValues(root,String(rule??'').replace(/^[+-](?=\S)/u,''),'rows',script);
  return list.length===1&&Array.isArray(list[0])?list[0]:list;
}

function field(root,rule,mode='text',script) {
  const assignment=String(rule??'').match(/@put:\{([^{}]+)\}$/u);
  if(assignment) {
    if(!script)throw new Error('书源变量需要解析上下文。');
    for(const entry of assignment[1].split(',')) {
      const separator=entry.indexOf(':');
      if(separator<1)throw new Error('书源变量赋值格式无效。');
      const key=entry.slice(0,separator).trim(),expression=entry.slice(separator+1).trim();
      const value=field(root,expression,mode,script);
      script.run('java.put('+JSON.stringify(key)+','+JSON.stringify(value)+')','');
    }
    rule=String(rule).slice(0,assignment.index);
  }
  return ruleValues(root,rule,mode,script).join('\n').trim();
}

function paragraphs(root,rule,replaceRule,script) {
  let content=field(root,rule,'content',script);
  if(replaceRule) {
    const [pattern,replacement='']=String(replaceRule).replace(/^##/u,'').split('##');
    if(pattern)content=replaceRuleText(content,replacementRegex(pattern),replacement);
  }
  return /<(?:[a-z][\w:-]*)(?:\s|\/?>)/i.test(content)?htmlParagraphs(content):
    content.split(/\r?\n/u).map(line=>line.trim()).filter(Boolean);
}

module.exports={pageContext,rows,field,paragraphs,javascript,templateValues};

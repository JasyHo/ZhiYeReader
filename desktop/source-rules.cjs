const { JSDOM }=require('jsdom');
const { JSONPath }=require('jsonpath-plus');
const { RE2 }=require('re2-wasm');
const { htmlParagraphs }=require('./content.cjs');

const isNode=value=>typeof value?.nodeType==='number';
const simple=/^(?:class|id|tag|text)\.|^children(?:[.!]|$)/u;
const attr=/^(?:text|textNodes|ownText|html|all|[a-zA-Z][a-zA-Z0-9_:-]*)$/u;
const javascript=/<\/?js>|@js\s*:|(?:^|@)javascript:/iu;

function replacementRegex(pattern) {
  return new RE2(pattern.replace(/\\([!<>=:"'\/！？，。；：、“”‘’（）《》【】])/gu,'$1'),'gu');
}

function asText(value) {
  if (isNode(value)) return value.textContent ?? '';
  if (['string','number','boolean'].includes(typeof value)) return String(value);
  return '';
}

function pageContext(body,mime='') {
  if (/json/i.test(mime)||/^\s*[\[{]/u.test(body)) {
    try {return {root:JSON.parse(body),close(){}};}
    catch {if(/json/i.test(mime)) throw new Error('书源返回了无效的 JSON。');}
  }
  const {window}=new JSDOM(body);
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
  if(terminal&&attr.test(terminal[2])) [,selector,field]=terminal;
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

function ruleValues(root,value,mode) {
  const rule=String(value??'').trim();
  if(!rule)return [];
  if(rule.length>4096)throw new Error('单条解析规则过长。');
  if(javascript.test(rule))throw new Error('规则包含 JavaScript。');
  if(mode!=='rows'&&/\{\{.*?\}\}/u.test(rule)) {
    return [rule.replace(/\{\{(.*?)\}\}/gu,(_,sub)=>field(root,sub,mode))];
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
    return usable.map(text=>text.replace(regex,replacement));
  }
  return [];
}

function rows(root,rule) {
  const list=ruleValues(root,String(rule??'').replace(/^[+-](?=\S)/u,''),'rows');
  return list.length===1&&Array.isArray(list[0])?list[0]:list;
}

function field(root,rule,mode='text') {
  return ruleValues(root,rule,mode).join('\n').trim();
}

function paragraphs(root,rule,replaceRule) {
  let content=field(root,rule,'content');
  if(replaceRule) {
    const [pattern,replacement='']=String(replaceRule).replace(/^##/u,'').split('##');
    if(pattern)content=content.replace(replacementRegex(pattern),replacement);
  }
  return /<(?:[a-z][\w:-]*)(?:\s|\/?>)/i.test(content)?htmlParagraphs(content):
    content.split(/\r?\n/u).map(line=>line.trim()).filter(Boolean);
}

module.exports={pageContext,rows,field,paragraphs,javascript};

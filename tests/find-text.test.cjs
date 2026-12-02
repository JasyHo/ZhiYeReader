const {test}=require('node:test');
const assert=require('node:assert/strict');
const {findOccurrences}=require('../shared/find-text.mjs');
test('正文高亮：简繁、大小写、重复匹配与 UTF-16 位置对应原文',()=>{
  const text='𠀀 鑰匙，钥匙 ABC abc';
  const matches=findOccurrences(text,'钥匙');
  assert.deepEqual(matches.map(hit=>text.slice(hit.start,hit.end)),['鑰匙','钥匙']);
  assert.deepEqual(findOccurrences(text,'abc').map(hit=>text.slice(hit.start,hit.end)),['ABC','abc']);
  assert.deepEqual(findOccurrences(text,''),[]);
  assert.deepEqual(findOccurrences('哈哈哈','哈哈'),[{start:0,end:2}]);
});

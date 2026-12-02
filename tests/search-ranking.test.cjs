const {test}=require('node:test');
const assert=require('node:assert/strict');
const {rankBooks,groupBooks,searchText}=require('../shared/search.mjs');
const book=(title,author='',sourceId='one',url=title)=>({title,author,sourceId,url});

test('相关性：完整书名、作者、开头、连续片段、逐字模糊和无关结果分层排序',()=>{
  const rows=[book('山间夜话'),book('边海'),book('海阔天边'),book('小说海边故事'),book('海边故事'),book('别的作品','海边'),book('海边')];
  assert.deepEqual(rankBooks(rows,'海边').map(item=>item.title),['海边','别的作品','海边故事','小说海边故事','海阔天边','边海','山间夜话']);
  assert.equal(rankBooks(rows,'海边').length,rows.length);
  assert.equal(searchText('《繁體　Ａ》'),'繁体a');
  assert.equal(rankBooks([book('简体书'),book('繁體書')],'繁体书')[0].title,'繁體書');
});

test('相关性：更匹配的迟到结果置前，相同相关性保留原有顺序，重复字计数正确',()=>{
  const first=book('海边甲'),second=book('海边乙');
  assert.deepEqual(rankBooks([first,second,book('海边')],'海边').map(item=>item.title),['海边','海边甲','海边乙']);
  assert.equal(rankBooks([book('哈'),book('哈啊哈')],'哈哈')[0].title,'哈啊哈');
});

test('多书源：只合并明确同书同作者，未知作者和不同作者不误合并，保留原请求',()=>{
  const rows=[book('海边','甲','one','1'),{...book('《海边》','甲','two','2'),request:'POST request'},book('海边','乙','three','3'),book('海边','','four','4'),book('海边','','five','5')];
  const grouped=groupBooks(rows,'海边');
  assert.equal(grouped.length,4);
  assert.equal(grouped[0].editions.length,2);
  assert.equal(grouped[0].editions[1].request,'POST request');
  assert.equal(groupBooks([rows[0],rows[0]],'海边')[0].editions.length,1);
});

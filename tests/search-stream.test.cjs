const {test}=require('node:test');
const assert=require('node:assert/strict');
const {Library}=require('../desktop/store.cjs');
const {SourceRegistry,DEFAULT_ID}=require('../desktop/book-sources.cjs');
const {createFetcher}=require('../desktop/sources.cjs');
const {searchStreamFixture,streamSource}=require('./search-stream-fixture.cjs');

async function setup(t,names) {
  const fixture=searchStreamFixture(),origin=await fixture.start(),library=new Library(':memory:');
  const registry=new SourceRegistry(library,createFetcher({localOrigin:origin}));
  registry.toggle(DEFAULT_ID,false);
  registry.import(names.map(name=>streamSource(origin,name)));
  t.after(async()=>{await fixture.close();library.close();});
  return {fixture,registry};
}

test('渐进搜书：快源和失败源先返回，慢源不阻挡可用结果，最终兼容旧接口顺序',async t=>{
  const {fixture,registry}=await setup(t,['slow','fast','failed']);
  fixture.state.hold.add('slow');fixture.state.fail.add('failed');
  let fastReady,failedReady;
  const fast=new Promise(resolve=>{fastReady=resolve;}),failed=new Promise(resolve=>{failedReady=resolve;});
  const updates=[];let ended=false,initial;
  const work=registry.search('海边',1,null,{onStart:items=>{initial=items;},onResult:item=>{
    updates.push(item);
    if(item.name==='fast'&&item.state==='done')fastReady(item);
    if(item.name==='failed'&&item.state==='failed')failedReady(item);
  }}).then(rows=>{ended=true;return rows;});
  assert.equal(initial.length,3);
  assert.equal((await fast).books[0].title,'海边 · fast');
  assert.match((await failed).error,/HTTP 503/u);
  assert.equal(ended,false);
  assert.ok(!updates.some(item=>item.name==='slow'&&item.state==='done'));
  fixture.release('slow');
  const rows=await work;
  assert.deepEqual(rows.map(row=>row.name),['slow','fast','failed']);
  assert.equal(updates.filter(item=>['done','failed'].includes(item.state)).length,3);
});

test('渐进搜书：每源超时释放并发位置，后面的快源能够完成',async t=>{
  const {fixture,registry}=await setup(t,['slow1','slow2','slow3','slow4','fast']);
  for(const name of ['slow1','slow2','slow3','slow4'])fixture.state.hold.add(name);
  const rows=await registry.search('超时',1,null,{timeout:300});
  assert.equal(rows.filter(row=>row.state==='failed').length,4);
  assert.ok(rows.filter(row=>row.state==='failed').every(row=>/超时/u.test(row.error)));
  assert.equal(rows.find(row=>row.name==='fast').books[0].title,'超时 · fast');
});

test('渐进搜书：取消会中止请求和未启动书源，迟到结果不再发布',async t=>{
  const {fixture,registry}=await setup(t,['slow1','slow2','slow3','slow4','never']);
  for(const name of ['slow1','slow2','slow3','slow4'])fixture.state.hold.add(name);
  const controller=new AbortController(),updates=[];
  const work=registry.search('旧词',1,null,{signal:controller.signal,onResult:item=>updates.push(item)});
  controller.abort();
  assert.deepEqual(await work,[]);
  assert.ok(!updates.some(item=>item.name==='never'));
  for(const name of ['slow1','slow2','slow3','slow4'])fixture.release(name);
  assert.equal(updates.filter(item=>item.state==='done').length,0);
});

test('渐进搜书：只重试失败书源，成功书源不重复请求',async t=>{
  const {fixture,registry}=await setup(t,['fast','failed']);
  fixture.state.fail.add('failed');
  const rows=await registry.search('重试',1);
  fixture.state.fail.clear();
  const count=fixture.state.requests.filter(item=>item.name==='fast').length;
  const retried=await registry.search('重试',1,null,{ids:rows.filter(item=>item.error).map(item=>item.id)});
  assert.equal(retried.length,1);
  assert.equal(retried[0].name,'failed');
  assert.equal(retried[0].state,'done');
  assert.equal(fixture.state.requests.filter(item=>item.name==='fast').length,count);
});

const {test}=require('node:test');
const assert=require('node:assert/strict');
const {updatedHealth,healthPriority}=require('../desktop/source-health.cjs');
const {Library}=require('../desktop/store.cjs');
const {SourceRegistry,DEFAULT_ID}=require('../desktop/book-sources.cjs');
const {streamSource}=require('./search-stream-fixture.cjs');

test('书源健康：成功率、平均耗时、连续失败恢复和过期记录',()=>{
  let health=updatedHealth(null,true,100,1000);
  health=updatedHealth(health,false,900,2000);
  assert.equal(health.averageMs,500);assert.equal(health.consecutiveFailures,1);assert.equal(health.lastSuccess,1000);
  health=updatedHealth(health,true,200,3000);
  assert.equal(health.successes,2);assert.equal(health.attempts,3);assert.equal(health.consecutiveFailures,0);
  assert.ok(healthPriority(updatedHealth(null,true,100),Date.now())>healthPriority(updatedHealth(null,true,8000),Date.now()));
  assert.equal(healthPriority(health,3000+8*86400000),0);
});

test('书源调度：好用的优先，反复失败提示而不停用，取消不计失败，记录随备份恢复',async t=>{
  const db=new Library(':memory:');t.after(()=>db.close());
  const registry=new SourceRegistry(db,async url=>{
    if(url.includes('/search/bad'))throw new Error('测试失败');
    return {url,mime:'application/json',html:JSON.stringify({books:[{title:'海边',url:'/book'}]})};
  });
  registry.toggle(DEFAULT_ID,false);
  const imported=registry.import(['bad','unknown','slow','fast'].map(name=>streamSource('https://example.com',name))).items;
  const ids=Object.fromEntries(imported.map(item=>[item.name,item.id]));
  db.putSetting('source-health:'+ids.fast,updatedHealth(null,true,100));
  db.putSetting('source-health:'+ids.slow,updatedHealth(null,true,9000));
  db.putSetting('source-health:'+ids.bad,updatedHealth(updatedHealth(null,false,12000),false,12000));
  let order;
  await registry.search('海边',1,null,{onStart:items=>{order=items.map(item=>item.name);}});
  assert.deepEqual(order,['fast','slow','unknown','bad']);
  const bad=registry.summary().find(item=>item.id===ids.bad);
  assert.equal(bad.health.consecutiveFailures,3);assert.equal(bad.enabled,true);
  const before=bad.health.attempts,controller=new AbortController();controller.abort();
  await registry.search('取消',1,null,{signal:controller.signal});
  assert.equal(registry.summary().find(item=>item.id===ids.bad).health.attempts,before);
  const snapshot=db.backup();db.putSetting('source-health:'+ids.bad,null);db.restore(snapshot);
  assert.equal(registry.summary().find(item=>item.id===ids.bad).health.consecutiveFailures,3);
});

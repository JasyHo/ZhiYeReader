function updatedHealth(previous,success,elapsedMs,now=Date.now()) {
  const old=previous&&Number.isFinite(previous.attempts)&&previous.attempts>0?previous:null;
  const attempts=(old?.attempts??0)+1;
  return {attempts,successes:(old?.successes??0)+(success?1:0),consecutiveFailures:success?0:(old?.consecutiveFailures??0)+1,
    averageMs:Math.round(((old?.averageMs??0)*(attempts-1)+Math.max(0,elapsedMs))/attempts),
    lastAttempt:now,lastSuccess:success?now:old?.lastSuccess??null};
}
function healthPriority(health,now=Date.now()) {
  if(!health?.attempts||now-health.lastAttempt>7*86400000)return 0;
  return health.successes/health.attempts*10+(health.successes?Math.min(5,4000/(health.averageMs+1)):0)-health.consecutiveFailures*5;
}
function unusableReason(warning,checked,health,now=Date.now()) {
  if(warning)return warning;
  const recent=time=>Number.isFinite(time)&&now-time>=0&&now-time<=7*86400000;
  const failure=checked?.stages?.find(stage=>!stage.ok);
  const inconclusive=checked?.inconclusive||/没有匹配结果|没有匹配测试词|都没有匹配测试词/u.test(failure?.detail??'');
  if(checked&&!checked.ok&&!inconclusive&&failure&&recent(checked.when)&&
    !(health?.lastSuccess>checked.when&&failure.stage==='搜索'))return failure.stage+'测试失败：'+failure.detail;
  if(health?.consecutiveFailures>=3&&recent(health.lastAttempt)&&!(checked?.ok&&checked.when>=health.lastAttempt))return '近期连续 '+health.consecutiveFailures+' 次搜索失败';
  return '';
}
module.exports={updatedHealth,healthPriority,unusableReason};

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
module.exports={updatedHealth,healthPriority};

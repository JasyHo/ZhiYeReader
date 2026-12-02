const { execFileSync } = require('node:child_process');
const { resolve } = require('node:path');
process.chdir(resolve(__dirname, '..'));
for (const args of [
  ['config', '--local', 'core.hooksPath', '.githooks'],
  ['config', '--local', 'pull.ff', 'only'],
  ['config', '--local', 'push.default', 'simple'],
]) execFileSync('git', args, { stdio: 'inherit' });
console.log('已启用本仓库 pre-push 检查；pull 仅允许快进，push 只推当前分支。');

const fs = require('node:fs');
const { execFileSync, spawnSync } = require('node:child_process');
const { resolve } = require('node:path');
process.chdir(resolve(__dirname, '..'));
const zero = /^0+$/u;
try {
  const lines = fs.readFileSync(0, 'utf8').trim().split('\n').filter(Boolean);
  for (const line of lines) {
    const [, localSha, ref, remoteSha] = line.trim().split(/\s+/u);
    if (ref.startsWith('refs/tags/')) {
      if (zero.test(localSha) || !zero.test(remoteSha)) throw new Error('禁止删除或覆盖远端标签：' + ref);
      if (execFileSync('git', ['cat-file', '-t', localSha], { encoding: 'utf8' }).trim() !== 'tag') {
        throw new Error('发布标签必须是带说明的 annotated tag');
      }
    }
    if (ref === 'refs/heads/main') {
      if (zero.test(localSha)) throw new Error('禁止删除 main');
      if (!zero.test(remoteSha)) execFileSync('git', ['merge-base', '--is-ancestor', remoteSha, localSha]);
    }
  }
  const result = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'check'], {
    stdio: 'inherit', shell: process.platform === 'win32',
  });
  if (result.status !== 0) throw new Error('推送前检查未通过');
} catch (error) {
  console.error('已阻止推送：' + error.message);
  process.exitCode = 1;
}

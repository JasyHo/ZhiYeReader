const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const { resolve } = require('node:path');
process.chdir(resolve(__dirname, '..'));
const pkg = require('../package.json');
const lock = require('../package-lock.json');
if (pkg.version !== lock.version || pkg.version !== lock.packages[''].version) {
  throw new Error('package.json 与 package-lock.json 版本号不一致');
}
const files = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean);
for (const name of files) {
  if (/(^|\/)(node_modules|dist|release|test-results|\.local-tools)\//u.test(name)
    || /(^|\/)\.env(?:\.|$)/u.test(name) && !name.endsWith('.env.example')
    || /\.(?:sqlite(?:[.-].*)?|db|zip|7z|exe|pfx|pem|key)$/iu.test(name)
    || /(^|\/)(?:id_rsa|id_ed25519)$/u.test(name)) throw new Error('不应纳入 Git 的文件：' + name);
  if (!fs.existsSync(name)) continue;
  if (fs.statSync(name).size > 50 * 1024 * 1024) throw new Error('源码文件超过 50 MiB：' + name);
  const content = fs.readFileSync(name, 'utf8');
  if (/(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|-----BEGIN (?:RSA |OPENSSH |EC )?PRIVATE KEY-----)/u.test(content)) {
    throw new Error('疑似凭据，不可推送：' + name);
  }
}
console.log('PASS 仓库文件范围、常见凭据格式及版本号一致性');
